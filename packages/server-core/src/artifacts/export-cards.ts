/**
 * The artifact cards of a chat, for its Markdown and HTML export (ART-21, #254): the version each
 * card shows, read from the store, keyed by `artifactExportKey(id, version)`.
 */

import { readArtifactConfig, readArtifactVersion, ArtifactStoreError } from '@nexgile/shared/artifacts/store'
import { artifactExportKey, type MarkdownExportArtifact } from '@nexgile/shared/sessions'

interface MessageWithArtifact {
  artifact?: { id: string; version: number; action: string }
}

export async function loadExportArtifacts(
  workspaceRootPath: string,
  messages: readonly MessageWithArtifact[],
): Promise<Record<string, MarkdownExportArtifact>> {
  const out: Record<string, MarkdownExportArtifact> = {}
  for (const message of messages) {
    const ref = message.artifact
    if (!ref || ref.action === 'deleted' || ref.version < 1) continue
    const key = artifactExportKey(ref.id, ref.version)
    if (key in out) continue
    try {
      const { config, content } = await readArtifactVersion(workspaceRootPath, ref.id, ref.version)
      out[key] = { name: config.name, type: config.type, ...(config.language ? { language: config.language } : {}), content }
    } catch (error) {
      if (error instanceof ArtifactStoreError && (error.problem === 'version_unreadable' || error.problem === 'no_such_version')) {
        try {
          const config = await readArtifactConfig(workspaceRootPath, ref.id)
          out[key] = { name: config.name, type: config.type, unreadable: true }
          continue
        } catch {
          // fall through: the artifact is gone
        }
      }
      out[key] = { deleted: true }
    }
  }
  return out
}
