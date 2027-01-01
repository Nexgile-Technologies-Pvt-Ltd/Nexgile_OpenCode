/**
 * The page of a creation as it goes out with an address (SHW-3, docs/cloud/published-creations.md): one HTML document that needs nothing of the workspace,
 * with the kit inlined, so that it looks the same after an update of the kit. Every type has one: those that publish to Claude as they are drawn there
 * (`publish-claude.ts`), a design by its frames, a whiteboard by its picture, a sheet by its tables, and code as text.
 *
 * What the creation keeps (`nexgile.db`) goes along beside the page and not inside it: the platform keeps it, and visitors may write there. The bridge
 * (`window.nexgile`) is added by whoever shows the page.
 *
 * What is found in it: keys, for which it can not go out (`secret-check.ts`), and personal data, of which the person hears before they decide
 * (`@nexgile/shared/personal-data`). Both are looked for in what the author wrote, in what is kept and in the numbers of a live page, never in the kit.
 */
import type { ArtifactConfig } from '@nexgile/core/types'
import { cellKey, computeSheetContent, formatCellValue, parseSheetContent, sheetExtent } from '@nexgile/shared/artifact-types/sheet'
import { isClaudePublishableType } from '@nexgile/shared/artifacts/bundle'
import { declaredCapabilities, stripCapabilityShim, type ArtifactCapability } from '@nexgile/shared/artifacts/capabilities'
import { ArtifactPageNotBuiltError, isPageType } from '@nexgile/shared/artifacts/page-types'
import type { ArtifactRow } from '@nexgile/shared/artifacts/rows'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { escapeHtml } from '@nexgile/shared/export'
import { findPersonalData, type PersonalDataKind } from '@nexgile/shared/personal-data'
import { readArtifactPageContent } from '@nexgile/shared/artifacts/store'
import { ArtifactExportError, buildArtifactExportFiles, dataStore, type ArtifactExportBuilders, type ExportArtifactDeps } from './export'
import { asImage, artifactStandaloneHtml, asText, standalonePage, tableHtml } from './publish-claude'

/** What a creation does while it runs that a page outside its workspace can not. */
export type PublishedPageNeed = 'model' | 'files' | 'sources' | 'saves_itself'

export interface PublishedPage {
  id: string
  name: string
  type: string
  version: number
  html: string
  collections: Array<{ name: string; rows: ArtifactRow[] }>
  declares: ArtifactCapability[]
  needs: PublishedPageNeed[]
  /** What looks like a key and where, never the value. `line`: of the creation's text; null: in what it keeps, or in a picture. */
  keys: Array<{ label: string; line: number | null }>
  personal: Array<{ kind: PersonalDataKind; count: number; lines: number[] }>
}

export interface PublishedPageDeps extends Pick<ExportArtifactDeps, 'workspace' | 'kit'> {
  service: ExportArtifactDeps['service'] & { readRows: (typeof import('./service'))['ArtifactService']['prototype']['readRows'] }
  builders?: ArtifactExportBuilders
}

/** Pictures and fonts inside the text: they hold no words, and there can be megabytes of them. The lines stay as they are. */
const withoutEmbedded = (text: string): string => text.replace(/data:[a-z0-9.+-]*\/?[a-z0-9.+-]*(?:;[a-z0-9.=_+-]+)*;base64,[A-Za-z0-9+/=]+/gi, 'data:')

/** What the pictures of slides and frames may have together: as text in the page they are a third larger, and a page has 20 MB at most. */
const PICTURE_BYTES = 14 * 1024 * 1024

const LINES_NAMED = 5

/** Every string in it, one on a line. */
function stringsIn(value: unknown): string {
  const found: string[] = []
  const look = (one: unknown, depth: number): void => {
    if (depth > 40) return
    if (typeof one === 'string') found.push(one.replace(/\s+/g, ' '))
    else if (Array.isArray(one)) one.forEach((item) => look(item, depth + 1))
    else if (one && typeof one === 'object') for (const [key, item] of Object.entries(one)) { found.push(key); look(item, depth + 1) }
  }
  look(value, 0)
  return found.join('\n')
}

function findingsIn(content: string, beside: string): Pick<PublishedPage, 'keys' | 'personal'> {
  const keys = [...findSecretsInContent(content), ...findSecretsInContent(beside).map((finding) => ({ ...finding, line: undefined }))].map(({ label, line }) => ({ label, line: line ?? null }))
  const personal = new Map<PersonalDataKind, { kind: PersonalDataKind; count: number; lines: number[] }>()
  for (const [text, hasLines] of [[withoutEmbedded(content), true], [beside, false]] as const) {
    for (const { kind, count, lines } of findPersonalData(text, { wrapped: hasLines })) {
      const before = personal.get(kind) ?? { kind, count: 0, lines: [] }
      personal.set(kind, { kind, count: before.count + count, lines: hasLines ? lines.slice(0, LINES_NAMED) : before.lines })
    }
  }
  return { keys, personal: [...personal.values()] }
}

/** A page of the author's own HTML, or an app's built page: whole, with its kit and the numbers it has now. */
async function ownPage(deps: PublishedPageDeps, config: ArtifactConfig, page: string): Promise<{ html: string; beside: unknown; hasSources: boolean }> {
  const { bundledArtifactKitStore, inlineArtifactKit, kitReaderOf } = await import('@nexgile/shared/artifacts/kit')
  const { buildPageExportHtml } = await import('@nexgile/shared/export')
  const { loadPageConfig, readPageDataSnapshot } = await import('@nexgile/shared/pages')
  const record = loadPageConfig(deps.workspace.rootPath, config.id)
  const snapshot = record && record.kind !== 'static' ? readPageDataSnapshot(deps.workspace.rootPath, config.id) : null
  const content = await inlineArtifactKit(stripCapabilityShim(page), deps.kit ?? kitReaderOf(bundledArtifactKitStore()))
  const { html } = buildPageExportHtml({ slug: config.id, title: config.name, kind: record?.kind ?? 'interactive', content, snapshot })
  return { html, beside: snapshot, hasSources: (record?.grants?.length ?? 0) > 0 || record?.kind === 'live' || record?.refresh !== undefined }
}

/** The types that nothing else draws as one page. */
async function drawnPage(config: ArtifactConfig, content: string, builders: ArtifactExportBuilders): Promise<string> {
  const source = { type: config.type, name: config.name, language: config.language, content }
  switch (config.type) {
    case 'design': {
      const frames = await buildArtifactExportFiles(source, 'png', builders)
      const names = frames.map((file) => file.name.replace(/\.png$/i, ''))
      return standalonePage(config.name, frames.map((file, i) => `<figure>${asImage(file, file.words || names[i]!)}<figcaption>${escapeHtml(names[i]!)}</figcaption></figure>`).join('\n'), config.description)
    }
    case 'whiteboard': {
      const [file] = await buildArtifactExportFiles(source, 'svg', builders)
      return standalonePage(config.name, `<figure>${asText(file!)}</figure>`, config.description)
    }
    case 'sheet': {
      const parsed = parseSheetContent(content)
      if (!parsed.ok) throw new ArtifactExportError('invalid', `The sheet cannot be read: ${parsed.error}`)
      const computed = computeSheetContent(parsed.content)
      const tables = parsed.content.sheets.map((sheet) => {
        const { rows, cols } = sheetExtent(sheet)
        const values = computed.get(sheet.name)
        const row = (r: number) => Array.from({ length: cols }, (_, c) => formatCellValue(values?.get(cellKey(r, c)), sheet.cells[cellKey(r, c)]?.fmt))
        return tableHtml({ columns: rows > 0 ? row(0) : [], rows: Array.from({ length: Math.max(0, rows - 1) }, (_, r) => row(r + 1)) }, parsed.content.sheets.length > 1 ? sheet.name : undefined)
      })
      return standalonePage(config.name, tables.join('\n'), config.description)
    }
    default:
      return standalonePage(config.name, `<pre style="overflow-x:auto;font:14px/1.5 ui-monospace,Menlo,Consolas,monospace"><code>${escapeHtml(content)}</code></pre>`, config.description)
  }
}

/** The page of the creation's newest version, or of the version `of`. Throws `ArtifactPageNotBuiltError` for an app that was never built, and `ArtifactExportError`. */
export async function publishedPage(deps: PublishedPageDeps, id: string, of?: number): Promise<PublishedPage> {
  const { workspace, service } = deps
  const read = await service.getVersion(workspace, id, of)
  if ('error' in read) throw new ArtifactExportError('unreadable', `Version ${read.version} of "${read.config.name}" cannot be read.`)
  const { config, content } = read
  const { n } = read.version
  const base = { id: config.id, name: config.name, type: config.type, version: n }
  if (!isPageType(config.type)) {
    const builders: ArtifactExportBuilders = { pictureBytes: PICTURE_BYTES, store: () => dataStore(workspace.rootPath, config.id), ...(deps.kit && { kit: deps.kit }), ...deps.builders }
    const html = isClaudePublishableType(config.type) ? await artifactStandaloneHtml({ ...deps, builders: { ...deps.builders, pictureBytes: PICTURE_BYTES } }, config, n, content) : await drawnPage(config, content, builders)
    const numbers = config.type === 'data' ? await dataStore(workspace.rootPath, config.id) : null
    return { ...base, html, collections: [], declares: [], needs: [], ...findingsIn(content, stringsIn([config.name, config.description, numbers])) }
  }
  const page = await readArtifactPageContent(workspace.rootPath, config, { n, content })
  const declares = declaredCapabilities(config, page)
  const { collections } = declares.includes('db') ? await service.readRows(workspace, config.id) : { collections: [] }
  const { html, beside, hasSources } = await ownPage(deps, config, page)
  const needs: PublishedPageNeed[] = [
    ...(declares.includes('ai') ? ['model' as const] : []), ...(declares.includes('files') ? ['files' as const] : []), ...(hasSources ? ['sources' as const] : []),
    ...(declares.includes('artifact') ? ['saves_itself' as const] : []),
  ]
  return { ...base, html, collections, declares, needs, ...findingsIn(content, stringsIn([config.name, config.description, beside, collections.map(({ name, rows }) => [name, rows.map((row) => row.data)])])) }
}

export { ArtifactExportError, ArtifactPageNotBuiltError }
