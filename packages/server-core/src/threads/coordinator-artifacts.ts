/**
 * The artifacts a coordinator turn made or changed, for the cards under its reply in the project
 * chat. A chat shows a card for each artifact its turn wrote; the project chat shows only the
 * coordinator's words, so without these the person had to find what it made in the Artifacts panel.
 */

import { listArtifactConfigs, listArtifactVersions } from '@nexgile/shared/artifacts/store'

export interface CoordinatorTurnArtifact {
  id: string
  version: number
  name: string
  type: string
}

/**
 * Each artifact with a version that session `sessionId` wrote at or after `since` (ISO time), at
 * the last such version, newest change first. Never throws: a store it cannot read gives none.
 */
export async function coordinatorTurnArtifacts(workspaceRootPath: string, sessionId: string, since: string): Promise<CoordinatorTurnArtifact[]> {
  const configs = await listArtifactConfigs(workspaceRootPath).catch(() => [])
  const found: Array<CoordinatorTurnArtifact & { at: string }> = []
  for (const config of configs) {
    if (config.updatedAt < since) continue
    const versions = await listArtifactVersions(workspaceRootPath, config.id).catch(() => [])
    const written = versions.filter(version => version.sessionId === sessionId && version.createdAt >= since).at(-1)
    if (written) found.push({ id: config.id, version: written.n, name: config.name, type: config.type, at: written.createdAt })
  }
  return found
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 50)
    .map(({ at: _at, ...artifact }) => artifact)
}
