/**
 * Archive and delete rules for projects in the renderer (PRJ-04). Pure, so the
 * Projects page, the sidebar and the project page agree and tests can cover them.
 */

import type { LoadedProject } from '@nexgile/shared/projects/types'

/** The Projects page shows either the projects in use or the archived ones. */
export type ProjectListView = 'active' | 'archived'

export function isProjectArchived(project: Pick<LoadedProject, 'config'>): boolean {
  return !!project.config.archivedAt
}

/** Projects for one view of the Projects page. */
export function projectsForView<T extends Pick<LoadedProject, 'config'>>(projects: readonly T[], view: ProjectListView): T[] {
  return projects.filter(p => isProjectArchived(p) === (view === 'archived'))
}

/** Delete is offered only for a project that is not archived. */
export function canDeleteProject(project: Pick<LoadedProject, 'config'>): boolean {
  return !isProjectArchived(project)
}

/** What the delete confirmation lists: counts of what goes with the project and what stays. */
export interface ProjectDeleteSummary {
  /** Files in the project's folder (`null` while they are being counted). */
  files: number | null
  links: number
  scheduledTasks: number
  /** Environment secrets removed from the credential store (PRJ-07). */
  secrets: number
  /** Sessions that stay and are unlinked from the project. */
  sessions: number
}

export function summarizeProjectDelete(
  project: Pick<LoadedProject, 'config'>,
  input: {
    fileCount: number | null
    automations: readonly { projectId?: string }[]
    sessions: Iterable<{ projectId?: string }>
  },
): ProjectDeleteSummary {
  const id = project.config.id
  let sessions = 0
  for (const s of input.sessions) if (s.projectId === id) sessions++
  return {
    files: input.fileCount,
    links: project.config.contextUrls?.length ?? 0,
    scheduledTasks: input.automations.filter(a => a.projectId === id).length,
    secrets: project.config.environment?.secretNames?.length ?? 0,
    sessions,
  }
}
