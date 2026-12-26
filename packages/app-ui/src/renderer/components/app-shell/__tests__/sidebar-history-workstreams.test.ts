import { describe, expect, it, mock } from 'bun:test'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import type { SessionMeta } from '@/atoms/sessions'

// The theme context reads bundled themes with Vite's import.meta.glob, which bun test lacks
// mock-module-hygiene: so the real module cannot load here, and there is nothing to spread
mock.module('@/context/ThemeContext', () => ({ ThemeProvider: () => null, useTheme: () => ({}) }))
const { buildHistory, historyProjectGroupId, HISTORY_RECENTS_GROUP, subSessionsState } = await import('../SidebarHistory')

// The sidebar's Recents with Threads on: a workstream's sessions live in it, archived or not
// (PRJ-04); with Threads off, a workstream is a plain project and its sessions are grouped under it.

const project = (id: string, archivedAt?: number) => ({
  config: { id, slug: id, name: `Workstream ${id}`, createdAt: 1, ...(archivedAt ? { archivedAt } : {}) },
}) as unknown as LoadedProject

const session = (id: string, over: Partial<SessionMeta> = {}) => ({ id, createdAt: 1, lastMessageAt: 1, ...over }) as SessionMeta

const opts = (sessionsInProjects: boolean) => ({
  view: { groupBy: 'project', sortBy: 'updated', show: 'all' } as Parameters<typeof buildHistory>[2]['view'],
  recentsTitle: 'Recents',
  noFolderTitle: 'No folder',
  statuses: [],
  statusTitle: () => '',
  sessionsInProjects,
})

const rowsOf = (result: ReturnType<typeof buildHistory>) =>
  Object.fromEntries(result.groups.map(g => [g.id, g.rows.map(r => r.id).sort()]))

describe('sidebar Recents and workstreams', () => {
  const projects = [project('active'), project('archived', 5)]
  const sessions = [
    session('thread', { projectId: 'active' }),
    session('helper', { parentSessionId: 'thread' }),
    session('archived-thread', { projectId: 'archived' }),
    session('gone', { projectId: 'deleted-workstream' }),
    session('loose'),
  ]

  it('with Threads on lists only sessions bound to no workstream (or one that no longer exists)', () => {
    const result = buildHistory(sessions, projects, opts(true))
    expect(rowsOf(result)).toEqual({ [HISTORY_RECENTS_GROUP]: ['gone', 'loose'] })
    // The helper hangs off its thread, which is not listed
    expect(result.children.get('thread')?.map(s => s.id)).toEqual(['helper'])
  })

  it('with Threads off groups an active workstream\'s sessions under it and an archived one\'s in Recents', () => {
    const result = buildHistory(sessions, projects, opts(false))
    expect(rowsOf(result)).toEqual({
      [historyProjectGroupId('active')]: ['thread'],
      [HISTORY_RECENTS_GROUP]: ['archived-thread', 'gone', 'loose'],
    })
  })

  it('keeps a pinned session in Pinned whatever its workstream', () => {
    const result = buildHistory([session('pinned-thread', { projectId: 'active', isFlagged: true })], projects, opts(true))
    expect(result.pinnedSessions.map(s => s.id)).toEqual(['pinned-thread'])
    expect(result.groups).toEqual([])
  })
})

describe('a session whose sub-sessions are folded away', () => {
  const run = [
    session('run'),
    session('task-1', { parentSessionId: 'run' }),
    session('task-2', { parentSessionId: 'run', isProcessing: true }),
    session('helper', { parentSessionId: 'task-1', isProcessing: true }),
    session('quiet'),
    session('done', { parentSessionId: 'quiet' }),
  ]
  const { children } = buildHistory(run, [], opts(true))

  it('says that one of them waits for the person, at any depth, before that others work', () => {
    expect(subSessionsState('run', children, id => id === 'task-2').waiting).toBe(true)
    expect(subSessionsState('run', children, id => id === 'helper').waiting).toBe(true)
  })

  it('says that they work, and nothing when all are done or there are none', () => {
    expect(subSessionsState('run', children, () => false)).toEqual({ waiting: false, working: true })
    expect(subSessionsState('quiet', children, () => false)).toEqual({ waiting: false, working: false })
    expect(subSessionsState('done', children, () => true)).toEqual({ waiting: false, working: false })
  })
})
