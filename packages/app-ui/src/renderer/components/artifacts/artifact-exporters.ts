/**
 * The Export menus of the viewer, the chat card and the gallery (ART-16 #249, filled by ART-36 #269).
 *
 * Every type's formats come from one map (`ARTIFACT_EXPORTS`) and are registered here as
 * exporters (`<type>-<format>`, e.g. `sheet-xlsx`), so the organisation's export formats
 * (ART-37) filter every menu the same way. Each one runs the workspace server's export
 * (`artifacts:export`): the format, the policy and the secret check (ART-23) are decided there,
 * then the file is saved where the person picks (Save as…; a folder when it is several files),
 * added to the project's Library, or saved into a folder the person picks.
 *
 * Another format can still register itself:
 *
 * ```ts
 * registerArtifactExporter({
 *   id: 'pdf', labelKey: 'artifacts.export.pdf', types: ['doc', 'html'],
 *   run: async ({ workspaceId, artifact, version, content, destination }) => { ... },
 * })
 * ```
 */

import i18n from 'i18next'
import { toast } from 'sonner'
import { peekAppHost } from '@/host'
import { artifactDownloadExtension } from '@nexgile/ui/artifacts/registry'
import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types'
import { isExportFormatAllowed, type ArtifactsPolicyState } from '@nexgile/shared/artifacts/policy'
import { dataExportHasParts } from '@nexgile/shared/artifacts/data'
import {
  ARTIFACT_EXPORTS,
  artifactExportExtension,
  artifactFileLanguage,
  artifactExportPart,
  type ArtifactExportDestination,
  type ArtifactExportFormat,
  type ArtifactExportResult,
} from '@nexgile/shared/artifacts/export-formats'

export interface ArtifactExportContext {
  workspaceId: string
  artifact: ArtifactConfig
  version: ArtifactVersion
  content: string
  /** Where it goes; Save as… when left out. */
  destination?: ArtifactExportDestination
}

export interface ArtifactExporter {
  id: string
  /** The file format (`pdf`, `png`, `xlsx`) the organisation's `artifacts.export.formats` names; the id's last part when left out. */
  format?: string
  /** i18n key of the menu label. */
  labelKey: string
  /** Values for the label (`{{extension}}`). */
  labelValues?: (artifact: Pick<ArtifactConfig, 'language'>) => Record<string, string>
  /** The types this format applies to; '*' for every type. */
  types: readonly string[] | '*'
  /** The destinations it offers besides Save as… (the app's own formats offer the Library and a folder). */
  destinations?: readonly ArtifactExportDestination[]
  run(context: ArtifactExportContext): Promise<void>
}

const exporters = new Map<string, ArtifactExporter>()

/** Register an export format; a later one with the same id replaces it. Returns an unregister. */
export function registerArtifactExporter(exporter: ArtifactExporter): () => void {
  exporters.set(exporter.id, exporter)
  return () => {
    if (exporters.get(exporter.id) === exporter) exporters.delete(exporter.id)
  }
}

/** The export formats for an artifact of `type`, in registration order. */
export function artifactExportersFor(type: string): ArtifactExporter[] {
  return [...exporters.values()].filter(e => e.types === '*' || e.types.includes(type))
}

/** The file format an export writes (ART-37): `format`, else the id's last part (`sheet-xlsx` → `xlsx`). */
export function artifactExporterFormat(exporter: Pick<ArtifactExporter, 'id' | 'format'>): string {
  return (exporter.format ?? exporter.id.split('-').pop() ?? exporter.id).toLowerCase()
}

/**
 * The export formats for `type` the policy offers (ART-37: `artifacts.export.enabled` and `.formats`).
 * With the version's `content`, a format with nothing to write is left out too: a dashboard with no
 * chart offers no PNG or SVG, one with no table no CSV (`dataExportHasParts`).
 */
export function allowedArtifactExportersFor(type: string, policy: ArtifactsPolicyState, language?: string, content?: string | null): ArtifactExporter[] {
  return artifactExportersFor(type).filter((exporter) => {
    // A code artifact's own file is named by its extension, as Download is
    const format = exporter.format === 'file' ? artifactExportExtension('file', artifactFileLanguage(type, language)) : artifactExporterFormat(exporter)
    if (!isExportFormatAllowed(policy, format)) return false
    return type !== 'data' || content == null || dataExportHasParts(content, format)
  })
}

// ─── The app's own formats (ART-36) ──────────────────────────────────────────

/** The menu label of a type's format: a per-part one where it writes a file per slide, sheet, chart… */
export function artifactExportLabelKey(type: string, format: ArtifactExportFormat): string {
  const part = artifactExportPart(type, format)
  if (part) return `artifacts.export.${format}Per${part[0]!.toUpperCase()}${part.slice(1)}`
  return `artifacts.export.${format}`
}

function failed(err: unknown): void {
  toast.error(i18n.t('toast.exportFailed'), { description: err instanceof Error ? err.message : String(err) })
}

function filtersFor(name: string): Array<{ name: string; extensions: string[] }> {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
  return ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : []
}

function announce(result: ArtifactExportResult): void {
  const first = result.files[0]
  if (!first) return
  if (result.destination === 'library') {
    toast.success(i18n.t('artifacts.export.addedToLibrary', { count: result.files.length, name: first.name }))
  } else {
    toast.success(i18n.t('artifacts.export.saved', { count: result.files.length }), { description: first.path ?? first.name })
  }
}

/**
 * Runs one of the app's exports: the server checks and builds it; Save as… saves one file
 * where the person picks (several files: into a folder they pick), the Library gets a copy,
 * a folder gets the files. Errors (the secret check's names where it found one) are toasts.
 */
export async function runArtifactExport(input: {
  workspaceId: string
  artifact: Pick<ArtifactConfig, 'id' | 'type'>
  version: number
  format: ArtifactExportFormat
  destination: ArtifactExportDestination
}): Promise<ArtifactExportResult | null> {
  const api = window.electronAPI
  try {
    let destination = input.destination
    let folder: string | undefined
    // Several files (a PNG per slide, a CSV per sheet) go into one folder rather than a dialog each.
    // A host with no folders of the person's own (the web app, WEB-09) downloads each one instead.
    const parts = destination === 'download' && !!artifactExportPart(input.artifact.type, input.format)
    const downloadEach = parts && peekAppHost()?.capabilities.localFolders === false
    if (parts && !downloadEach) destination = 'folder'
    if (destination === 'folder') {
      folder = (await api.openFolderDialog()) ?? undefined
      if (!folder) return null
    }
    const result = await api.exportArtifact(input.workspaceId, {
      id: input.artifact.id,
      version: input.version,
      format: input.format,
      destination,
      ...(folder ? { folder } : {}),
    })
    if (destination === 'download') {
      const saved: ArtifactExportResult['files'] = []
      for (const file of downloadEach ? result.files : result.files.slice(0, 1)) {
        const answer = await api.saveTextFile({
          defaultFileName: file.name,
          content: file.base64!,
          encoding: 'base64',
          title: i18n.t('artifacts.viewer.export'),
          filters: filtersFor(file.name),
        })
        if (!answer) return null
        saved.push({ ...file, path: answer.filePath, base64: undefined })
      }
      toast.success(i18n.t('artifacts.viewer.downloaded'), { description: saved.map(file => file.path).join(', ') })
      return { ...result, files: saved }
    }
    announce(result)
    return result
  } catch (err) {
    failed(err)
    return null
  }
}

/**
 * The export Download runs instead of saving the stored text, by type. An html artifact's source
 * names its styles, fonts and libraries as `kit:` files that only the app can serve, so the saved
 * source opened in a browser was plain unstyled text. Its Download is the offline page (Export →
 * HTML page): every kit file inlined, as the viewer shows it. An app's Download stays its TSX file.
 * Slides, sheets and the like are stored as JSON that no other program opens: theirs is the file a
 * person expects, with all of the creation in it. A dashboard's JSON holds its data; which exports it
 * has depends on its tiles.
 */
const DOWNLOAD_AS: Partial<Record<string, ArtifactExportFormat>> = {
  html: 'html',
  slides: 'pptx',
  design: 'pdf',
  sheet: 'xlsx',
  whiteboard: 'png',
}

export function downloadExportFormat(type: string): ArtifactExportFormat | null {
  return DOWNLOAD_AS[type] ?? null
}

/** The extension of the file that Download gives, which the organisation's export policy names too. */
export function downloadedExtension(type: string, language?: string): string {
  return downloadExportFormat(type) ?? artifactDownloadExtension(type, language)
}

/** Registers every type's formats (ART-36's table). Returns an unregister. */
export function registerAppArtifactExporters(): () => void {
  const offs: Array<() => void> = []
  for (const [type, formats] of Object.entries(ARTIFACT_EXPORTS)) {
    for (const format of formats) {
      offs.push(registerArtifactExporter({
        id: `${type}-${format}`,
        format,
        labelKey: artifactExportLabelKey(type, format),
        ...(format === 'file' ? { labelValues: (artifact) => ({ extension: artifactExportExtension('file', artifactFileLanguage(type, artifact.language)) }) } : {}),
        types: [type],
        destinations: ['download', 'library', 'folder'],
        run: async ({ workspaceId, artifact, version, destination }) => {
          await runArtifactExport({ workspaceId, artifact, version: version.n, format, destination: destination ?? 'download' })
        },
      }))
    }
  }
  return () => offs.forEach(off => off())
}

/**
 * The check before an artifact's own toolbar (a deck's Export, a sheet's CSV, a board's PDF)
 * saves a file: the version must hold no secret (ART-23). Throws the refusal, naming where.
 */
export async function checkArtifactMayLeave(workspaceId: string, id: string, version: number): Promise<void> {
  await window.electronAPI.copyArtifact(workspaceId, id, version, 'source')
}
