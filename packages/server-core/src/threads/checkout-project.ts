/** The project (workstream) of a folder, however the folder is written. */
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadWorkspaceProjects, type LoadedProject } from '@nexgile/shared/projects'
import { expandPath } from '@nexgile/shared/utils/paths'

export function realFolder(raw: string): string {
  const abs = resolve(expandPath(raw))
  try {
    return realpathSync(abs)
  } catch {
    return abs
  }
}

/** The project whose folder this is, an open one before an archived one. */
export function projectOfFolder(root: string, folder: string): LoadedProject | undefined {
  const wanted = realFolder(folder)
  const there = loadWorkspaceProjects(root).filter(project => project.config.workingDirectory?.trim() && realFolder(project.config.workingDirectory) === wanted)
  return there.find(project => !project.config.archivedAt) ?? there[0]
}
