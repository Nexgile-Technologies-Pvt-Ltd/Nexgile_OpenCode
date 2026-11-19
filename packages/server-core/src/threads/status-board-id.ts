/**
 * ART-47 (issue #280): which artifact is a project's status board, read from the files alone (no
 * service), so the artifacts service and its tools can ask without importing the keeper.
 */

import type { ArtifactConfig } from '@nexgile/core/types'
import { ARTIFACT_CONFIG_FILENAME, getWorkspaceArtifactsPath } from '@nexgile/shared/artifacts/store'
import { loadProjectById } from '@nexgile/shared/projects'
import type { ProjectConfig } from '@nexgile/shared/projects/types'
import { readThreadsIndex } from '@nexgile/shared/threads'
import { projectThreadSettings } from '@nexgile/shared/threads/project-settings'
import { englishBoardWords } from '@nexgile/shared/threads/status-board'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The project's status board as the coordinator's wake names it: made, still there, and the
 * project's Status board setting on. Null otherwise.
 */
export function shownStatusBoard(root: string, config: Pick<ProjectConfig, 'slug' | 'threadSettings'>): { id: string; name: string } | null {
  if (!projectThreadSettings(config).statusBoard) return null
  try {
    const id = readThreadsIndex(root, config.slug).statusBoardId
    if (!id) return null
    const stored = JSON.parse(readFileSync(join(getWorkspaceArtifactsPath(root), id, ARTIFACT_CONFIG_FILENAME), 'utf-8')) as { name?: unknown }
    return { id, name: typeof stored.name === 'string' ? stored.name : englishBoardWords('threads.statusBoard.name') }
  } catch {
    return null
  }
}

/** The id of the project's status board while its setting is off (left out of the project), else null. */
export function hiddenStatusBoardId(root: string, config: Pick<ProjectConfig, 'slug' | 'threadSettings'>): string | null {
  if (projectThreadSettings(config).statusBoard) return null
  try {
    return readThreadsIndex(root, config.slug).statusBoardId ?? null
  } catch {
    return null
  }
}

/**
 * Whether `config` is the status board of the project it was made in: its page stays as the app
 * made it, and only the coordinator writes its rows.
 */
export function isProjectStatusBoard(root: string, config: Pick<ArtifactConfig, 'id' | 'provenance'>): boolean {
  const projectId = config.provenance?.projectId
  if (!projectId) return false
  try {
    const project = loadProjectById(root, projectId)
    return !!project && readThreadsIndex(root, project.config.slug).statusBoardId === config.id
  } catch {
    return false
  }
}
