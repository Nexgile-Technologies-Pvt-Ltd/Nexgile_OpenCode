/**
 * WEB-04 step 7 and "Failure modes": the tab's cache of an organisation's workspaces. One request per interval however
 * many readers, 2 s while a row passes between states and 30 s otherwise, 2 s after a failure and 30 s with `retrying`
 * after 3 in a row, nothing while the tab is hidden, every page read, and deleted workspaces left out.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type Workspace, type WorkspaceState } from '@nexgile/platform-client'
import { createWebPlatformClient } from '../../../shell/platform'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { isLeaving, listAllWorkspaces, POLL_FAST_MS, POLL_SLOW_MS, WorkspacesStore, type AgentsClient, type Visibility } from '../workspaces-store'
import { inLine, workspace } from './fixtures'

/** A clock the test moves by hand: timers fire only when `advance` passes them. */
function fakeTimers() {
  let now = 0
  let seq = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  return {
    setTimer: (fn: () => void, ms: number) => {
      seq += 1
      timers.set(seq, { at: now + ms, fn })
      return seq
    },
    clearTimer: (handle: unknown) => void timers.delete(handle as number),
    /** The delays of the timers now planned. */
    planned: () => [...timers.values()].map(t => t.at - now),
    async advance(ms: number) {
      const until = now + ms
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        now = due[1].at
        due[1].fn()
        await settle()
      }
      now = until
    },
  }
}

function fakeVisibility() {
  let hidden = false
  const listeners = new Set<() => void>()
  const visibility: Visibility = {
    hidden: () => hidden,
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return {
    visibility,
    listeners,
    set(value: boolean) {
      hidden = value
      for (const l of listeners) l()
    },
  }
}

async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
}

/** A client whose `workspaces.list` answers from the test's queue (the last answer repeats). */
function listClient(answers: Array<Workspace[] | Error | { items: Workspace[]; nextCursor: string | null }>) {
  const calls: Array<{ id: string; input: Record<string, unknown> }> = []
  const client: AgentsClient = {
    call: (async (id: string, input: Record<string, unknown>) => {
      calls.push({ id, input })
      const answer = answers[Math.min(calls.length - 1, answers.length - 1)]
      if (answer instanceof Error) throw answer
      return Array.isArray(answer) ? { items: answer, nextCursor: null } : answer
    }) as AgentsClient['call'],
  }
  return { client, calls }
}

const unavailable = () => new PlatformApiError({ status: 503, code: 'unavailable', message: 'unavailable (test)', routeId: 'workspaces.list' })

function store(answers: Parameters<typeof listClient>[0]) {
  const timers = fakeTimers()
  const vis = fakeVisibility()
  const { client, calls } = listClient(answers)
  const s = new WorkspacesStore({ client, orgId: IDS.acme, setTimer: timers.setTimer, clearTimer: timers.clearTimer, visibility: vis.visibility })
  return { s, timers, vis, calls }
}

function inState(state: WorkspaceState): Workspace {
  return workspace({ state })
}

describe('reading', () => {
  test('the first reader starts it: one request, then ready with the items', async () => {
    const a = workspace({ name: 'a' })
    const { s, calls } = store([[a]])
    expect(s.getSnapshot()).toEqual({ status: 'loading', items: [], retrying: false, error: null })
    const off = s.subscribe(() => {})
    await settle()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({ id: 'workspaces.list', input: { params: { orgId: IDS.acme }, query: { kind: 'interactive', limit: 100 } } })
    expect(s.getSnapshot().status).toBe('ready')
    expect(s.getSnapshot().items).toEqual([a])
    expect(s.find(a.id)).toEqual(a)
    expect(s.find('nope')).toBeUndefined()
    off()
  })

  test('several readers share one request and one timer; the last one to leave stops the polling', async () => {
    const { s, timers, calls } = store([[workspace()]])
    const offs = [s.subscribe(() => {}), s.subscribe(() => {}), s.subscribe(() => {})]
    await settle()
    expect(calls).toHaveLength(1)
    expect(timers.planned()).toEqual([POLL_SLOW_MS])
    offs[0]!()
    offs[1]!()
    expect(timers.planned()).toHaveLength(1)
    offs[2]!()
    expect(timers.planned()).toEqual([])
    await timers.advance(10 * 60_000)
    expect(calls).toHaveLength(1)
  })

  test('a menu mounted just after Cowork read the list waits for the next poll', async () => {
    const { s, calls, timers } = store([[workspace()], [workspace()]])
    await s.refresh()
    const off = s.subscribe(() => {})
    expect(calls).toHaveLength(1)
    await timers.advance(POLL_SLOW_MS)
    expect(calls).toHaveLength(2)
    off()
  })

  test('refresh while a request is in flight returns the same request', async () => {
    const { s, calls } = store([[workspace()]])
    const one = s.refresh()
    const two = s.refresh()
    expect(two).toBe(one)
    await one
    expect(calls).toHaveLength(1)
  })

  test('a workspace that was deleted or made while the list was on its way stays deleted, and stays there (#2493)', async () => {
    const [gone, made, other] = [workspace(), workspace({ id: '00000000-0000-4000-8000-0000000000e2', name: 'Made' }), workspace({ id: '00000000-0000-4000-8000-0000000000e3' })]
    const { s } = store([[gone, other]])
    await s.refresh()
    const again = s.refresh()
    s.remove(gone.id)
    s.upsert(made)
    s.upsert({ ...other, name: 'Renamed' })
    await again
    expect(s.getSnapshot().items.map(w => w.name)).toEqual(['Made', 'Renamed'])
    // the next list is asked for after all of it
    await s.refresh()
    expect(s.getSnapshot().items.map(w => w.id)).toEqual([gone.id, other.id])
  })

  test('a list that is asked for after a change is never the one that was on its way (#2493)', async () => {
    const back = workspace({ id: '00000000-0000-4000-8000-0000000000e2' })
    const { s, calls } = store([[workspace()], [workspace(), back]])
    const before = s.refresh()
    const after = [s.refresh(true), s.refresh(true)]
    expect(calls).toHaveLength(1)
    await before
    await Promise.all(after)
    expect(calls).toHaveLength(2)
    expect(s.find(back.id)).toEqual(back)
  })

  test('readers hear every change', async () => {
    const { s } = store([[workspace()]])
    let heard = 0
    const off = s.subscribe(() => void (heard += 1))
    await settle()
    expect(heard).toBe(1)
    s.upsert(workspace())
    expect(heard).toBe(2)
    off()
  })
})

describe('the interval', () => {
  test('30 s while every workspace is at rest', async () => {
    const { s, timers, calls } = store([[inState('running'), inState('stopped'), inState('failed')]])
    const off = s.subscribe(() => {})
    await settle()
    expect(s.nextDelay()).toBe(POLL_SLOW_MS)
    await timers.advance(POLL_SLOW_MS - 1)
    expect(calls).toHaveLength(1)
    await timers.advance(1)
    expect(calls).toHaveLength(2)
    off()
  })

  test('2 s after a running workspace was asked to stop, and after a stopped one was asked to start', async () => {
    const { s } = store([[inState('running')]])
    const off = s.subscribe(() => {})
    await settle()
    s.upsert(workspace({ state: 'running', desiredState: 'stopped' }))
    expect(s.nextDelay()).toBe(POLL_FAST_MS)
    off()
    const other = store([[inState('running')]])
    const offOther = other.s.subscribe(() => {})
    await settle()
    other.s.upsert(workspace({ state: 'stopped', desiredState: 'running' }))
    expect(other.s.nextDelay()).toBe(POLL_FAST_MS)
    offOther()
  })

  for (const state of ['pending', 'provisioning', 'starting', 'stopping', 'deleting'] as const) {
    test(`2 s while one is ${state}`, async () => {
      const rows = state === 'deleting' ? [inState('running')] : [inState('running'), inState(state)]
      const { s, timers, calls } = store([rows])
      const off = s.subscribe(() => {})
      await settle()
      if (state === 'deleting') {
        // A deleting workspace is not listed; one put in by an action still makes the list read fast
        s.upsert(inState('starting'))
      }
      expect(s.nextDelay()).toBe(POLL_FAST_MS)
      await timers.advance(POLL_FAST_MS)
      expect(calls).toHaveLength(2)
      off()
    })
  }

  test('TIM-4: every 2 s while one waits in line for its start', async () => {
    const { s, timers } = store([[inLine()]])
    const off = s.subscribe(() => {})
    await settle()
    expect(timers.planned()).toEqual([POLL_FAST_MS])
    off()
  })

  test('back to 30 s once the passing workspace settles', async () => {
    const id = inState('starting').id
    const { s, timers, calls } = store([[{ ...inState('starting'), id }], [{ ...inState('running'), id }]])
    const off = s.subscribe(() => {})
    await settle()
    expect(timers.planned()).toEqual([POLL_FAST_MS])
    await timers.advance(POLL_FAST_MS)
    expect(calls).toHaveLength(2)
    expect(timers.planned()).toEqual([POLL_SLOW_MS])
    off()
  })

  test('never more than one request per 2 s, even with refreshes and upserts in between', async () => {
    const { s, timers, calls } = store([[inState('starting')]])
    const off = s.subscribe(() => {})
    await settle()
    for (let i = 0; i < 5; i++) s.upsert(inState('starting'))
    expect(timers.planned()).toHaveLength(1)
    await timers.advance(20_000)
    expect(calls.length).toBeLessThanOrEqual(1 + 20_000 / POLL_FAST_MS)
    off()
  })
})

describe('failures', () => {
  test('2 s after a failure, 30 s with retrying after 3 in a row, and both cleared by the next success', async () => {
    const ok = [inState('running')]
    const { s, timers, calls } = store([unavailable(), unavailable(), unavailable(), unavailable(), ok])
    const off = s.subscribe(() => {})
    await settle()
    expect(s.getSnapshot()).toMatchObject({ status: 'error', retrying: false })
    expect(timers.planned()).toEqual([POLL_FAST_MS])
    await timers.advance(POLL_FAST_MS)
    expect(calls).toHaveLength(2)
    expect(s.getSnapshot().retrying).toBe(false)
    await timers.advance(POLL_FAST_MS)
    expect(calls).toHaveLength(3)
    expect(s.getSnapshot()).toMatchObject({ status: 'error', retrying: true })
    // The 4th comes 30 s later, not 2 s
    expect(timers.planned()).toEqual([POLL_SLOW_MS])
    await timers.advance(POLL_SLOW_MS - 1)
    expect(calls).toHaveLength(3)
    await timers.advance(1)
    expect(calls).toHaveLength(4)
    expect(s.getSnapshot().retrying).toBe(true)
    await timers.advance(POLL_SLOW_MS)
    expect(calls).toHaveLength(5)
    expect(s.getSnapshot()).toEqual({ status: 'ready', items: ok, retrying: false, error: null })
    expect(timers.planned()).toEqual([POLL_SLOW_MS])
    off()
  })

  test('a failure after a success keeps the list shown (status stays ready) and records the error', async () => {
    const rows = [inState('running')]
    const error = unavailable()
    const { s, timers } = store([rows, error])
    const off = s.subscribe(() => {})
    await settle()
    await timers.advance(POLL_SLOW_MS)
    expect(s.getSnapshot()).toEqual({ status: 'ready', items: rows, retrying: false, error })
    off()
  })
})

describe('a hidden tab', () => {
  test('stops the timer, sends nothing for minutes, and reads again when the tab shows', async () => {
    const { s, timers, vis, calls } = store([[inState('starting')]])
    const off = s.subscribe(() => {})
    await settle()
    vis.set(true)
    expect(timers.planned()).toEqual([])
    await timers.advance(2 * 60_000)
    expect(calls).toHaveLength(1)
    vis.set(false)
    await settle()
    expect(calls).toHaveLength(2)
    expect(timers.planned()).toEqual([POLL_FAST_MS])
    off()
    expect(vis.listeners.size).toBe(0)
  })

  test('a reader who arrives while the tab is hidden sends nothing until it shows', async () => {
    const { s, vis, calls } = store([[inState('running')]])
    vis.set(true)
    const off = s.subscribe(() => {})
    await settle()
    expect(calls).toHaveLength(0)
    vis.set(false)
    await settle()
    expect(calls).toHaveLength(1)
    off()
  })

  test('a request that ends while the tab is hidden plans no timer', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => (release = resolve))
    const timers = fakeTimers()
    const vis = fakeVisibility()
    const client: AgentsClient = { call: (async () => { await gate; return { items: [inState('starting')], nextCursor: null } }) as AgentsClient['call'] }
    const s = new WorkspacesStore({ client, orgId: IDS.acme, setTimer: timers.setTimer, clearTimer: timers.clearTimer, visibility: vis.visibility })
    const off = s.subscribe(() => {})
    vis.set(true)
    release()
    await settle()
    expect(s.getSnapshot().status).toBe('ready')
    expect(timers.planned()).toEqual([])
    off()
  })
})

describe('changes from actions', () => {
  test('upsert replaces a row, adds a new one first, and drops one being deleted', async () => {
    const a = inState('running')
    const b = inState('stopped')
    const { s } = store([[a, b]])
    const off = s.subscribe(() => {})
    await settle()
    s.upsert({ ...a, state: 'stopping', desiredState: 'stopped' })
    expect(s.getSnapshot().items.map(w => [w.id, w.state])).toEqual([[a.id, 'stopping'], [b.id, 'stopped']])
    const c = inState('pending')
    s.upsert(c)
    expect(s.getSnapshot().items.map(w => w.id)).toEqual([c.id, a.id, b.id])
    s.upsert({ ...b, state: 'deleting', desiredState: 'deleted' })
    expect(s.getSnapshot().items.map(w => w.id)).toEqual([c.id, a.id])
    off()
  })

  test('upsert plans the next read for the new state (a start makes it 2 s)', async () => {
    const a = inState('stopped')
    const { s, timers } = store([[a]])
    const off = s.subscribe(() => {})
    await settle()
    expect(timers.planned()).toEqual([POLL_SLOW_MS])
    s.upsert({ ...a, state: 'pending', desiredState: 'running' })
    expect(timers.planned()).toEqual([POLL_FAST_MS])
    off()
  })

  test('remove takes a row out, and does nothing for one that is not there', async () => {
    const a = inState('running')
    const { s } = store([[a]])
    const off = s.subscribe(() => {})
    await settle()
    let heard = 0
    const off2 = s.subscribe(() => void (heard += 1))
    s.remove('00000000-0000-4000-8000-ffffffffffff')
    expect(heard).toBe(0)
    s.remove(a.id)
    expect(heard).toBe(1)
    expect(s.getSnapshot().items).toEqual([])
    off2()
    off()
  })

  test('a workspace deleted elsewhere disappears at the next read', async () => {
    const a = inState('running')
    const b = inState('running')
    const { s, timers } = store([[a, b], [a]])
    const off = s.subscribe(() => {})
    await settle()
    expect(s.getSnapshot().items).toHaveLength(2)
    await timers.advance(POLL_SLOW_MS)
    expect(s.getSnapshot().items).toEqual([a])
    off()
  })
})

describe('listAllWorkspaces', () => {
  test('follows every page with its cursor and leaves out workspaces on their way out', async () => {
    const pages = [
      { items: [inState('running'), { ...inState('running'), desiredState: 'deleted' as const }], nextCursor: 'c1' },
      { items: [inState('deleting'), inState('stopped')], nextCursor: 'c2' },
      { items: [inState('failed')], nextCursor: null },
    ]
    const { client, calls } = listClient(pages)
    const items = await listAllWorkspaces(client, IDS.acme)
    expect(calls.map(c => c.input)).toEqual([
      { params: { orgId: IDS.acme }, query: { kind: 'interactive', limit: 100 } },
      { params: { orgId: IDS.acme }, query: { kind: 'interactive', limit: 100, cursor: 'c1' } },
      { params: { orgId: IDS.acme }, query: { kind: 'interactive', limit: 100, cursor: 'c2' } },
    ])
    expect(items.map(w => w.state)).toEqual(['running', 'stopped', 'failed'])
  })

  test('stops after 10 pages', async () => {
    const { client, calls } = listClient([{ items: [inState('running')], nextCursor: 'more' }])
    const items = await listAllWorkspaces(client, IDS.acme)
    expect(calls).toHaveLength(10)
    expect(items).toHaveLength(10)
  })

  test('isLeaving', () => {
    expect(isLeaving({ state: 'running', desiredState: 'running' })).toBe(false)
    expect(isLeaving({ state: 'stopped', desiredState: 'stopped' })).toBe(false)
    expect(isLeaving({ state: 'running', desiredState: 'deleted' })).toBe(true)
    expect(isLeaving({ state: 'deleting', desiredState: 'deleted' })).toBe(true)
    expect(isLeaving({ state: 'deleted', desiredState: 'deleted' })).toBe(true)
  })

  test('on the real client: GET with the query, 200 workspaces in two pages', async () => {
    const all = Array.from({ length: 200 }, (_, i) => workspace({ name: `w-${i}` }))
    const { fetch, requests } = fakeFetch((request) => {
      const cursor = new URL(request.path, 'http://x').searchParams.get('cursor')
      return cursor === null
        ? { status: 200, body: { items: all.slice(0, 100), nextCursor: 'page-2' } }
        : { status: 200, body: { items: all.slice(100), nextCursor: null } }
    })
    const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    const items = await listAllWorkspaces(client, IDS.acme)
    expect(items).toHaveLength(200)
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual([
      `GET /api/v1/orgs/${IDS.acme}/workspaces?kind=interactive&limit=100`,
      `GET /api/v1/orgs/${IDS.acme}/workspaces?kind=interactive&limit=100&cursor=page-2`,
    ])
  })

  test('on the real client: a 503 the client gave up on is the store error', async () => {
    const { fetch } = fakeFetch(() => errorAnswer(503, 'unavailable'))
    const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    const s = new WorkspacesStore({ client, orgId: IDS.acme, setTimer: () => 0, clearTimer: () => {}, visibility: fakeVisibility().visibility })
    await s.refresh()
    expect(s.getSnapshot().status).toBe('error')
    expect((s.getSnapshot().error as PlatformApiError).status).toBe(503)
  }, 10_000)
})
