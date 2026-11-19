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
import { isExportFormatAllowed, type ArtifactsPolicyState } from '@nexgile/shared/artifacts/policy'

export interface ArtifactExportContext {
  workspaceId: string
  artifact: ArtifactConfig
  version: ArtifactVersion
  content: string
}

export interface ArtifactExporter {
  id: string
  /** The file format (`pdf`, `png`, `xlsx`) the organisation's `artifacts.export.formats` names; the id's last part when left out. */
  format?: string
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

/** The file format an export writes (ART-37): `format`, else the id's last part (`sheet-xlsx` → `xlsx`). */
export function artifactExporterFormat(exporter: Pick<ArtifactExporter, 'id' | 'format'>): string {
  return (exporter.format ?? exporter.id.split('-').pop() ?? exporter.id).toLowerCase()
}

/** The export formats for `type` the policy offers (ART-37: `artifacts.export.enabled` and `.formats`). */
export function allowedArtifactExportersFor(type: string, policy: ArtifactsPolicyState): ArtifactExporter[] {
  return artifactExportersFor(type).filter(exporter => isExportFormatAllowed(policy, artifactExporterFormat(exporter)))
}
