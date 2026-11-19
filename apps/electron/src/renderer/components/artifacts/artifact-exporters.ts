/**
 * The viewer's Export menu (ART-16 #249; filled by ART-36 #269 and the type issues).
 *
 * Download (the content as its own file) is always the first entry. Each export format
 * registers itself here for the types it handles:
 *
 * ```ts
 * registerArtifactExporter({
 *   id: 'pdf', labelKey: 'artifacts.export.pdf', types: ['doc', 'html'],
 *   run: async ({ workspaceId, artifact, version, content }) => { ... },
 * })
 * ```
 */

import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types'

export interface ArtifactExportContext {
  workspaceId: string
  artifact: ArtifactConfig
  version: ArtifactVersion
  content: string
}

export interface ArtifactExporter {
  id: string
  /** i18n key of the menu label. */
  labelKey: string
  /** The types this format applies to; '*' for every type. */
  types: readonly string[] | '*'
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
