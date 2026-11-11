/** THR-01 (#142): the Threads commands open the project on screen, else the focused session's. */

import { describe, expect, it } from 'bun:test'
import { THREADS_PROJECT_TABS, projectForThreadsCommand } from '../project-page'

const projects = [
  { config: { id: 'proj_a', slug: 'shop' } },
  { config: { id: 'proj_b', slug: 'docs' } },
]

describe('projectForThreadsCommand', () => {
  it('prefers the project page on screen', () => {
    expect(projectForThreadsCommand({ projectPageSlug: 'docs', sessionProjectId: 'proj_a', projects })).toBe('docs')
  })
  it("falls back to the focused session's project", () => {
    expect(projectForThreadsCommand({ projectPageSlug: null, sessionProjectId: 'proj_a', projects })).toBe('shop')
  })
  it('gives none without either', () => {
    expect(projectForThreadsCommand({ projectPageSlug: null, sessionProjectId: undefined, projects })).toBeNull()
    expect(projectForThreadsCommand({ projectPageSlug: null, sessionProjectId: 'proj_gone', projects })).toBeNull()
  })
  it('Chat, Threads and Overview are the Threads tabs', () => {
    expect(THREADS_PROJECT_TABS).toEqual(['chat', 'threads', 'overview'])
  })
})
