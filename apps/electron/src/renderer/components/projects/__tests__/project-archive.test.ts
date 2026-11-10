import { describe, expect, it } from 'bun:test'
import { canDeleteProject, isProjectArchived, projectsForView, summarizeProjectDelete } from '../project-archive'

const project = (id: string, extra: Record<string, unknown> = {}) => ({
  config: { id, slug: id, name: id, createdAt: 1, updatedAt: 1, ...extra },
})

describe('project archive rules (PRJ-04)', () => {
  const active = project('a')
  const archived = project('b', { archivedAt: 123 })

  it('splits the Projects page into active and archived', () => {
    expect(projectsForView([active, archived], 'active')).toEqual([active])
    expect(projectsForView([active, archived], 'archived')).toEqual([archived])
    expect(isProjectArchived(archived)).toBe(true)
    expect(isProjectArchived(active)).toBe(false)
  })

  it('offers delete only for projects that are not archived', () => {
    expect(canDeleteProject(active)).toBe(true)
    expect(canDeleteProject(archived)).toBe(false)
  })

  it('counts what a delete removes and which sessions are unlinked', () => {
    const p = project('p', { contextUrls: [{ id: 'u1', url: 'https://a', addedAt: 1 }, { id: 'u2', url: 'https://b', addedAt: 1 }] })
    const summary = summarizeProjectDelete(p, {
      fileCount: 3,
      automations: [{ projectId: 'p' }, { projectId: 'other' }, {}],
      sessions: [{ projectId: 'p' }, { projectId: 'p' }, { projectId: 'x' }, {}],
    })
    expect(summary).toEqual({ files: 3, links: 2, scheduledTasks: 1, secrets: 0, sessions: 2 })
  })

  it('counts the environment secrets a delete removes (PRJ-07)', () => {
    const p = project('p', { environment: { secretNames: ['API_TOKEN', 'DB_PASSWORD'] } })
    expect(summarizeProjectDelete(p, { fileCount: 0, automations: [], sessions: [] }).secrets).toBe(2)
  })

  it('keeps the file count unknown while it loads', () => {
    expect(summarizeProjectDelete(project('p'), { fileCount: null, automations: [], sessions: [] }).files).toBeNull()
  })
})
