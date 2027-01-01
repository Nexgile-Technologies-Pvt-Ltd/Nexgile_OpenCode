/**
 * Artifact exports (ART-36, #269): one pipeline for the person's Export menu and the agent's
 * `export_artifact` tool.
 *
 * 1. The version is read and its type's format checked (`ARTIFACT_EXPORTS`).
 * 2. The organisation's policy (ART-37 `artifacts.export`) must offer the format.
 * 3. The version must hold no secret (ART-23 `checkArtifactVersionSecrets`): a blocked export
 *    names where the secret is, never what it is. An older or restored version may hold one.
 * 4. The file(s) are built: text formats, DOCX (the bundled docx tool) and XLSX (the bundled
 *    xlsx tool) here; PDF, PNG, drawn SVG and PPTX by the desktop app's host
 *    (`setArtifactVisualExporter`), which draws them as the viewer shows them.
 * 5. They go where asked: handed back (`download`, the caller saves them where the person picks),
 *    into the project's Library (a copy naming its artifact and version), or into a folder.
 *
 * A folder export never overwrites: a name already there gets " (2)", " (3)"….
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm, stat, writeFile, open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, parse } from 'node:path'
import type { ArtifactConfig, ArtifactType } from '@nexgile/core/types'
import { resolveScriptRuntime } from '@nexgile/session-tools-core'
import {
  artifactExportExtension,
  artifactFileLanguage,
  artifactExportFileName,
  artifactExportFormats,
  artifactExportMime,
  artifactExportPolicyFormat,
  isArtifactExportFormat,
  isServerBuiltExport,
  type ArtifactExportDestination,
  type ArtifactExportFileInfo,
  type ArtifactExportFormat,
  type ArtifactExportRequest,
  type ArtifactExportResult,
  type ArtifactCopyResult,
  artifactCopyKind,
} from '@nexgile/shared/artifacts/export-formats'
import { isExportFormatAllowed, type ArtifactsPolicyState } from '@nexgile/shared/artifacts/policy'
import { isPageType } from '@nexgile/shared/artifacts/page-types'
import { textDirection } from '@nexgile/shared/artifacts/text-direction'
import type { KitReader } from '@nexgile/shared/artifacts/kit'
import { CodedError, formatAttachmentBytes } from '@nexgile/shared/protocol'
import { checkArtifactVersionSecrets } from '@nexgile/shared/artifacts/secret-check'
import { artifactProjectId } from '@nexgile/shared/artifacts/retention'
import { sanitizeSvg } from '@nexgile/shared/artifacts/svg'
import { compileDataArtifact, dataExportHasParts } from '@nexgile/shared/artifacts/data'
import { csvFileText, toCsv } from '@nexgile/shared/artifacts/chart-spec'
import { csvFileName, parseSheetContent, sheetToCsv } from '@nexgile/shared/artifact-types/sheet'
import { exportSheetXlsx } from './sheet-xlsx'
import type { ArtifactService, ArtifactWorkspace } from './service'

/** One file an export writes. */
export interface ArtifactExportFile {
  name: string
  bytes: Uint8Array
  mime: string
  /** A slide's or a frame's text, when `pictureBytes` was asked for. */
  words?: string
}

export type ArtifactVisualFormat = 'pdf' | 'png' | 'svg' | 'pptx'

/** What the desktop app's host draws. */
export interface ArtifactVisualExportRequest {
  type: ArtifactType
  /** The artifact's name (file names and titles). */
  name: string
  content: string
  format: ArtifactVisualFormat
  /** doc and html PDFs: the offline document the server built, printed as it is. */
  document?: string
  /** data: the data store's series, laid over the content's as the viewer does. */
  store?: { series: Record<string, unknown> }
  /** PNGs of slides and frames for one page: the bytes that they may have together (`VisualExportRequest` of `@nexgile/ui`). */
  pictureBytes?: number
  /** Hears after each picture how many bytes all of them have; throws when that is too much. */
  onBytes?: (total: number) => void
}

export type ArtifactVisualExporter = (request: ArtifactVisualExportRequest) => Promise<ArtifactExportFile[]>

let visualExporter: ArtifactVisualExporter | null = null

/** Installs the host that draws PDF, PNG, SVG and PPTX (Electron main). Without one those formats are refused. */
export function setArtifactVisualExporter(fn: ArtifactVisualExporter | null): void {
  visualExporter = fn
}

export function hasArtifactVisualExporter(): boolean {
  return visualExporter !== null
}

export type ArtifactExportErrorCode =
  | 'not_found'
  | 'unreadable'
  | 'format'
  | 'not_allowed'
  | 'secret'
  | 'unavailable'
  | 'invalid'
  | 'destination'
  | 'failed'

export class ArtifactExportError extends Error {
  constructor(
    readonly code: ArtifactExportErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'ArtifactExportError'
  }
}

const FORMAT_LABEL: Record<ArtifactExportFormat, string> = {
  md: 'Markdown',
  pdf: 'PDF',
  docx: 'Word (DOCX)',
  html: 'HTML',
  file: 'its own file',
  svg: 'SVG',
  png: 'PNG',
  mmd: 'Mermaid (.mmd)',
  pptx: 'PowerPoint (PPTX)',
  xlsx: 'Excel (XLSX)',
  csv: 'CSV',
}

export function artifactExportFormatLabel(format: ArtifactExportFormat): string {
  return FORMAT_LABEL[format]
}

// ─── Building ────────────────────────────────────────────────────────────────

const encoder = new TextEncoder()
const textFile = (name: string, text: string, mime: string): ArtifactExportFile => ({ name, bytes: encoder.encode(text), mime })

const DOCX_TIMEOUT_MS = 120_000

/** Where the bundled scripts are: the app sets NEXGILE_SCRIPTS at start. */
function docxToolPath(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.NEXGILE_SCRIPTS ? join(env.NEXGILE_SCRIPTS, 'docx_tool.py') : null
}

function run(command: string, args: string[], timeoutMs: number): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let output = ''
    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-4000)
    }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ code: null, output: String(error) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, output })
    })
  })
}

/**
 * A doc as a Word file, by the bundled docx tool (`create --from-file`): headings become Word's
 * Heading styles, lists, quotes, tables and code blocks come across.
 */
export async function exportDocDocx(markdown: string, options: { script?: string | null; timeoutMs?: number } = {}): Promise<Uint8Array> {
  const script = options.script === undefined ? docxToolPath() : options.script
  if (!script) throw new ArtifactExportError('unavailable', 'The Word tool is not available (NEXGILE_SCRIPTS is not set).')
  let runtime: { command: string; argsPrefix: string[] }
  try {
    runtime = resolveScriptRuntime('python3')
  } catch (error) {
    throw new ArtifactExportError('unavailable', error instanceof Error ? error.message : String(error))
  }
  const dir = await mkdtemp(join(tmpdir(), 'nexgile-doc-docx-'))
  try {
    const source = join(dir, 'doc.md')
    const out = join(dir, 'doc.docx')
    await writeFile(source, markdown, 'utf8')
    const rtl = textDirection(markdown) === 'rtl' ? ['--rtl'] : []
    const result = await run(runtime.command, [...runtime.argsPrefix, script, 'create', '--from-file', source, '--wrapped', ...rtl, '-o', out], options.timeoutMs ?? DOCX_TIMEOUT_MS)
    if (result.code !== 0) throw new ArtifactExportError('failed', result.output.trim() || `docx_tool exited with ${result.code}`)
    return new Uint8Array(await readFile(out))
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/** Builders the tests replace; the defaults run the bundled tools. */
export interface ArtifactExportBuilders {
  docx?: (markdown: string) => Promise<Uint8Array>
  xlsx?: (content: string) => Promise<Uint8Array>
  /** An html artifact's offline document (shim, read-only rows, kit inlined, no-network CSP). */
  offlineHtml?: () => Promise<string>
  /** A doc's offline document (default `docExportHtml`). */
  docHtml?: () => Promise<string>
  /** Where a doc's download reads the kit's faces; the bundled kit by default. */
  kit?: KitReader
  /** data: the store's series. */
  store?: () => Promise<{ series: Record<string, unknown> } | undefined>
  visual?: ArtifactVisualExporter | null
  /** For slides and frames that go into one page: the bytes that their pictures may have together. */
  pictureBytes?: number
  /** Hears after each picture of a deck or design how many bytes all of them have; throws when that is too much. */
  onBytes?: (total: number) => void
}

export interface ArtifactExportSource {
  type: ArtifactType
  name: string
  language?: string
  content: string
  /** The version exported: a doc's download writes its date, author and number under the title, as the viewer does. */
  version?: { n: number; createdAt: string; author?: string }
}

/** "19 November 2026", as the doc viewer writes a version's date (English: an export has no app language). */
function docExportDate(createdAt: string): { date: string; dateTime: string } | undefined {
  const when = new Date(createdAt)
  if (Number.isNaN(when.getTime())) return undefined
  return { date: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(when), dateTime: when.toISOString() }
}

/**
 * A doc's offline HTML document: the viewer's look (ART-17) from `markdownToArtifactDocument`, with
 * the kit's faces inlined as `data:` fonts (ART-09). Without a kit the faces fall back to the system
 * ones, and no `kit:` link is left behind.
 */
export async function docExportHtml(source: ArtifactExportSource, kit?: KitReader): Promise<string> {
  const { markdownToArtifactDocument } = await import('@nexgile/shared/export')
  const { bundledArtifactKitStore, inlineArtifactKit, kitReaderOf } = await import('@nexgile/shared/artifacts/kit')
  const version = source.version
  const when = version ? docExportDate(version.createdAt) : undefined
  const html = markdownToArtifactDocument(source.content, {
    title: source.name,
    ...(version && {
      byline: {
        ...when,
        ...(version.author && { author: version.author === 'user' ? 'By you' : 'By Nexgile Code' }),
        version: version.n,
      },
    }),
  })
  const inlined = await inlineArtifactKit(html, kit ?? kitReaderOf(bundledArtifactKitStore()))
  return inlined.replace(/<link\b[^>]*\bhref="kit:[^"]*"[^>]*>\n?/gi, '')
}

function parsedJson(content: string, what: string): unknown {
  try {
    return JSON.parse(content) as unknown
  } catch (error) {
    throw new ArtifactExportError('invalid', `The ${what} cannot be read: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** The CSV of each table of a data artifact (its named tables; else each table tile's). */
function dataTableCsvs(source: ArtifactExportSource): ArtifactExportFile[] {
  let compiled
  try {
    compiled = compileDataArtifact(parsedJson(source.content, 'dashboard'), source.name)
  } catch (error) {
    if (error instanceof ArtifactExportError) throw error
    throw new ArtifactExportError('invalid', `The dashboard cannot be read: ${error instanceof Error ? error.message : String(error)}`)
  }
  const named = Object.entries(compiled.tables)
  const tables = named.length > 0
    ? named
    : compiled.tiles.flatMap((tile, i) => (tile.kind === 'table' ? [[tile.title ?? `table ${i + 1}`, tile.table] as const] : []))
  if (tables.length === 0) throw new ArtifactExportError('invalid', `"${source.name}" has no table to export as CSV.`)
  return tables.map(([name, table]) => textFile(artifactExportFileName(source.name, 'csv', name), csvFileText(toCsv(table)), 'text/csv'))
}

/**
 * The files of one export. Text formats, DOCX and XLSX are built here; the visual ones by the
 * host (`builders.visual`, else the installed one).
 */
export async function buildArtifactExportFiles(
  source: ArtifactExportSource,
  format: ArtifactExportFormat,
  builders: ArtifactExportBuilders = {},
): Promise<ArtifactExportFile[]> {
  const { type, name, content } = source
  if (!isArtifactExportFormat(type, format)) {
    throw new ArtifactExportError('format', `A ${type} artifact exports to ${artifactExportFormats(type).join(', ') || 'nothing'}, not ${format}.`)
  }
  const ext = artifactExportExtension(format, artifactFileLanguage(type, source.language))
  const fileName = artifactExportFileName(name, ext)
  // A page's offline document: an html version's content, an app's built page (ART-65), which only
  // the caller's builder can read; without one an app has no page to give.
  const pageHtml = builders.offlineHtml ?? (async () => {
    if (type === 'app') throw new ArtifactExportError('unavailable', `"${name}" has no built page to export yet.`)
    return content
  })

  if (isServerBuiltExport(type, format)) {
    switch (format) {
      case 'md':
      case 'mmd':
      case 'file':
        return [textFile(fileName, content, artifactExportMime(ext))]
      case 'html': {
        const html = type === 'doc'
          ? await (builders.docHtml ?? (() => docExportHtml(source, builders.kit)))()
          : await pageHtml()
        return [textFile(fileName, html, 'text/html')]
      }
      case 'docx':
        return [{ name: fileName, bytes: await (builders.docx ?? exportDocDocx)(content), mime: artifactExportMime('docx') }]
      case 'xlsx':
        return [{ name: fileName, bytes: await (builders.xlsx ?? exportSheetXlsx)(content), mime: artifactExportMime('xlsx') }]
      case 'csv': {
        if (type === 'data') return dataTableCsvs(source)
        const parsed = parseSheetContent(content)
        if (!parsed.ok) throw new ArtifactExportError('invalid', `The sheet cannot be read: ${parsed.error}`)
        return parsed.content.sheets.map((sheet, i) => textFile(csvFileName(name, sheet.name), csvFileText(sheetToCsv(parsed.content, i)), 'text/csv'))
      }
      case 'svg': {
        const clean = sanitizeSvg(content)
        if (!clean.ok) throw new ArtifactExportError('invalid', `The SVG cannot be read: ${clean.message}`)
        return [textFile(fileName, clean.svg, 'image/svg+xml')]
      }
    }
  }

  const visual = builders.visual === undefined ? visualExporter : builders.visual
  if (!visual) {
    throw new ArtifactExportError('unavailable', `${artifactExportFormatLabel(format)} of a ${type} artifact cannot be drawn where this agent runs.`)
  }
  const request: ArtifactVisualExportRequest = { type, name, content, format: format as ArtifactVisualFormat }
  if (format === 'pdf' && type === 'doc') {
    request.document = await (builders.docHtml ?? (() => docExportHtml(source, builders.kit)))()
  }
  if (format === 'pdf' && isPageType(type)) request.document = await pageHtml()
  if (type === 'data' && builders.store) {
    const store = await builders.store()
    if (store) request.store = store
  }
  if (format === 'png' && builders.pictureBytes) request.pictureBytes = builders.pictureBytes
  if (format === 'png' && builders.onBytes) request.onBytes = builders.onBytes
  const files = await visual(request)
  if (files.length === 0) throw new ArtifactExportError('failed', `Nothing was drawn for the ${artifactExportFormatLabel(format)} export of "${name}".`)
  return files
}

// ─── The pipeline ────────────────────────────────────────────────────────────

export interface ExportArtifactRequest extends ArtifactExportRequest {
  /** The agent's session, recorded on a Library copy. */
  session?: { id: string; name: string }
  /**
   * WEB-09: the most a `download` may hand back, for a caller that gets it through one RPC answer
   * (a browser tab: base64 inside JSON, `maxAttachmentBytes` of the message limit). Over it the
   * export is refused with `TRANSFER_TOO_LARGE` and its size and the limit as the error's data.
   */
  maxDownloadBytes?: number
}

export interface ExportArtifactDeps {
  workspace: ArtifactWorkspace
  service: Pick<ArtifactService, 'getVersion' | 'readRows'>
  policy: ArtifactsPolicyState
  builders?: ArtifactExportBuilders
  /** Where the kit files an offline page inlines are read (tests: the kit built from source); the bundled kit by default. */
  kit?: KitReader
}

/** The project a Library export goes to, by id or slug: its slug. */
async function projectSlugFor(rootPath: string, project: string): Promise<string | null> {
  const { loadProjectById, projectExists } = await import('@nexgile/shared/projects')
  if (projectExists(rootPath, project)) return project
  return loadProjectById(rootPath, project)?.config.slug ?? null
}

/** A folder an export may be written to: absolute, existing, a folder (links followed). */
export async function exportFolder(folder: string | undefined): Promise<string> {
  if (!folder || !isAbsolute(folder)) throw new ArtifactExportError('destination', 'Name the folder to export into as an absolute path.')
  let real: string
  try {
    real = await realpath(folder)
  } catch {
    throw new ArtifactExportError('destination', `There is no folder ${folder}.`)
  }
  if (!(await stat(real)).isDirectory()) throw new ArtifactExportError('destination', `${folder} is not a folder.`)
  return real
}

/** Writes `bytes` under `name` in `dir`, or "name (2).ext"… when taken; never overwrites. Returns the path. */
async function writeNew(dir: string, name: string, bytes: Uint8Array): Promise<string> {
  const { name: stem, ext } = parse(name)
  for (let n = 1; n < 10_000; n++) {
    const path = join(dir, n === 1 ? name : `${stem} (${n})${ext}`)
    let handle
    try {
      // 'wx' (create, fail when it exists), not numeric flags: Bun 1.3.10 on Windows opened without creating (ENOENT)
      handle = await open(path, 'wx', 0o644)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw error
    }
    try {
      await handle.writeFile(bytes)
    } finally {
      await handle.close()
    }
    return path
  }
  throw new ArtifactExportError('destination', `No free name for ${name} in ${dir}.`)
}

/** The offline document of a page artifact (html, or an app's built page): its page with read-only rows (ART-46), the kit inlined (ART-09). */
export async function offlineHtmlDocument(deps: Pick<ExportArtifactDeps, 'workspace' | 'service' | 'kit'>, config: ArtifactConfig, version: number): Promise<string> {
  const { pageHtmlForExport } = await import('./capabilities')
  const html = await pageHtmlForExport(deps.workspace, config.id, version, deps.service)
  const { bundledArtifactKitStore, inlineArtifactKit, kitReaderOf } = await import('@nexgile/shared/artifacts/kit')
  const withKit = await inlineArtifactKit(html, deps.kit ?? kitReaderOf(bundledArtifactKitStore()))
  const { buildPageExportHtml } = await import('@nexgile/shared/export')
  const { loadPageConfig, readPageDataSnapshot } = await import('@nexgile/shared/pages')
  const page = loadPageConfig(deps.workspace.rootPath, config.id)
  return buildPageExportHtml({
    slug: config.id,
    title: config.name,
    kind: page?.kind ?? 'interactive',
    content: withKit,
    snapshot: page && page.kind !== 'static' ? readPageDataSnapshot(deps.workspace.rootPath, config.id) : null,
  }).html
}

export async function dataStore(rootPath: string, id: string): Promise<{ series: Record<string, unknown> } | undefined> {
  const { artifactPaths } = await import('@nexgile/shared/artifacts/store')
  try {
    const snapshot = JSON.parse(await readFile(join(artifactPaths(rootPath, id).data, 'snapshot.json'), 'utf8')) as { series?: unknown }
    return snapshot?.series && typeof snapshot.series === 'object' ? { series: snapshot.series as Record<string, unknown> } : undefined
  } catch {
    return undefined
  }
}

/** Why the policy refuses this export, or null. */
export function exportPolicyRefusal(policy: ArtifactsPolicyState, format: ArtifactExportFormat, language?: string): string | null {
  if (!policy.exportEnabled) return 'Exports are turned off by your organisation.'
  const name = artifactExportPolicyFormat(format, language)
  if (!isExportFormatAllowed(policy, name)) {
    return `Your organisation does not allow exporting to ${name}; the formats allowed are ${(policy.exportFormats ?? []).join(', ') || 'none'}.`
  }
  return null
}

/**
 * Checks, builds and delivers one export. Throws `ArtifactExportError` (the secret check's
 * refusal is code `secret`, with the place it found one) and writes nothing when refused.
 */
export async function exportArtifact(request: ExportArtifactRequest, deps: ExportArtifactDeps): Promise<ArtifactExportResult> {
  const read = await deps.service.getVersion(deps.workspace, request.id, request.version)
  if ('error' in read) throw new ArtifactExportError('unreadable', `Version ${read.version} of "${read.config.name}" cannot be read.`)
  const { config, content } = read
  const n = read.version.n
  if (!isArtifactExportFormat(config.type, request.format)) {
    throw new ArtifactExportError('format', `A ${config.type} artifact exports to ${artifactExportFormats(config.type).join(', ')}, not ${request.format}.`)
  }
  const refusal = exportPolicyRefusal(deps.policy, request.format, artifactFileLanguage(config.type, config.language))
  if (refusal) throw new ArtifactExportError('not_allowed', refusal)

  // Nothing leaves with a secret in it: this version may be older than the check (ART-23)
  const secrets = await checkArtifactVersionSecrets(deps.workspace.rootPath, config.id, n)
  if (secrets.message) throw new ArtifactExportError('secret', secrets.message)

  // Where it goes is checked before anything is built
  let projectSlug: string | null = null
  let folder: string | null = null
  if (request.destination === 'library') {
    const project = request.project ?? artifactProjectId(config)
    if (!project) throw new ArtifactExportError('destination', `"${config.name}" belongs to no project, so it has no Library to go into.`)
    projectSlug = await projectSlugFor(deps.workspace.rootPath, project)
    if (!projectSlug) throw new ArtifactExportError('destination', `There is no project "${project}".`)
  } else if (request.destination === 'folder') {
    folder = await exportFolder(request.folder)
  }

  const limit = request.destination === 'download' ? request.maxDownloadBytes : undefined
  const files = await buildArtifactExportFiles(
    { type: config.type, name: config.name, language: config.language, content, version: { n, createdAt: read.version.createdAt, author: read.version.author } },
    request.format,
    {
      offlineHtml: () => offlineHtmlDocument(deps, config, n),
      store: () => dataStore(deps.workspace.rootPath, config.id),
      // A deck of many photos: said as soon as it is known, not after the memory went for the rest of them
      ...(limit !== undefined && { onBytes: (size: number) => {
        // (without the size: nobody knows yet how large all of it would be)
        if (size > limit) throw new CodedError('TRANSFER_TOO_LARGE', `This export is larger than one download from here can carry (${formatAttachmentBytes(limit)}).`, { limit })
      } }),
      ...(deps.kit && { kit: deps.kit }),
      ...deps.builders,
    },
  )

  const base = { id: config.id, name: config.name, version: n, format: request.format, destination: request.destination }
  const info = (file: ArtifactExportFile, extra: Partial<ArtifactExportFileInfo>): ArtifactExportFileInfo => ({
    name: file.name,
    mime: file.mime,
    sizeBytes: file.bytes.byteLength,
    ...extra,
  })

  if (request.destination === 'download') {
    const size = files.reduce((sum, file) => sum + file.bytes.byteLength, 0)
    if (request.maxDownloadBytes !== undefined && size > request.maxDownloadBytes) {
      throw new CodedError(
        'TRANSFER_TOO_LARGE',
        `This export is ${formatAttachmentBytes(size)}, more than one download from here can carry (${formatAttachmentBytes(request.maxDownloadBytes)}).`,
        { size, limit: request.maxDownloadBytes },
      )
    }
    return { ...base, files: files.map((file) => info(file, { base64: Buffer.from(file.bytes).toString('base64') })) }
  }
  if (projectSlug) {
    const { saveArtifactExportToLibrary } = await import('@nexgile/shared/projects')
    const saved = files.map((file) => saveArtifactExportToLibrary(deps.workspace.rootPath, projectSlug!, {
      fileName: file.name,
      bytes: file.bytes,
      artifact: { id: config.id, name: config.name, version: n, format: request.format },
      ...(request.session ? { sessionId: request.session.id, sessionName: request.session.name } : {}),
    }))
    return {
      ...base,
      files: files.map((file, i) => info(file, { name: saved[i]!.entry.name, path: saved[i]!.entry.absolutePath })),
      libraryIds: saved.map((s) => s.entry.id),
    }
  }
  const written: ArtifactExportFileInfo[] = []
  for (const file of files) written.push(info(file, { path: await writeNew(folder!, file.name, file.bytes) }))
  return { ...base, files: written.map((file) => ({ ...file, name: file.path!.split(/[\\/]/).pop()! })) }
}

/**
 * What Copy puts on the clipboard (ART-36): a doc's Markdown, code's (or a page's, a sheet's)
 * source, a visual type's PNG (its first slide, frame or chart). The secret check runs first, as
 * for every export; the organisation's format list does not apply to Copy.
 */
export async function copyArtifact(
  id: string,
  version: number | undefined,
  deps: ExportArtifactDeps,
  /** `source`: the text as stored whatever the type (Download's own file), after the same check. */
  mode: 'clipboard' | 'source' = 'clipboard',
): Promise<ArtifactCopyResult> {
  const read = await deps.service.getVersion(deps.workspace, id, version)
  if ('error' in read) throw new ArtifactExportError('unreadable', `Version ${read.version} of "${read.config.name}" cannot be read.`)
  const { config, content } = read
  const secrets = await checkArtifactVersionSecrets(deps.workspace.rootPath, config.id, read.version.n)
  if (secrets.message) throw new ArtifactExportError('secret', mode === 'source' ? secrets.message : secrets.message.replace('cannot leave the app. Remove it in a new version, then export again.', 'cannot be copied. Remove it in a new version, then copy again.'))
  // A dashboard is copied as a picture of its chart; one with no chart has no picture, so its text is copied
  const noChart = config.type === 'data' && mode !== 'source' && !dataExportHasParts(content, 'png', (await dataStore(deps.workspace.rootPath, config.id)) as never)
  const kind = mode === 'source' || noChart ? 'source' : artifactCopyKind(config.type)
  if (kind !== 'png') return { kind, text: content }
  const files = await buildArtifactExportFiles(
    { type: config.type, name: config.name, language: config.language, content },
    'png',
    { store: () => dataStore(deps.workspace.rootPath, config.id), ...deps.builders },
  )
  const png = files[0]!.bytes
  const view = Buffer.from(png.buffer, png.byteOffset, png.byteLength)
  const isPng = view.length > 24 && view.readUInt32BE(0) === 0x89504e47
  return {
    kind: 'png',
    base64: view.toString('base64'),
    ...(isPng ? { width: view.readUInt32BE(16), height: view.readUInt32BE(20) } : {}),
  }
}
