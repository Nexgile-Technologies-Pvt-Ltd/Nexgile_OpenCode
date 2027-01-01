/** SHW-2: what the Share buttons of one workspace know, and how it stays true. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PreviewList } from '@nexgile/platform-client'
import { createShareStore, OPEN_MS, RESTING_MS, type ShareClient } from '../share-store'
import { app, preview } from './fixtures'

const may: PreviewList['may'] = { audiences: ['workspace', 'people', 'org'], days: 7 }
const refusal = (status: number, code: string, reason?: string) => new PlatformApiError({ status, code, message: 'x', ...(reason && { details: { reason } }) } as never)

function world(answers: Record<string, (input: { params: unknown; body?: unknown }) => unknown>) {
  const calls: Array<{ route: string; body?: unknown }> = []
  const timers: Array<{ fn: () => void; ms: number; isOver: boolean }> = []
  const seen = { isVisible: true }
  const client: ShareClient = {
    call: (async (route: string, input: { params: unknown; body?: unknown }) => {
      calls.push({ route, ...(input.body !== undefined && { body: input.body }) })
      return answers[route]!(input)
    }) as ShareClient['call'],
  }
  const store = createShareStore({
    client, orgId: 'org', workspaceId: 'ws', isVisible: () => seen.isVisible,
    setTimer: (fn, ms) => { const one = { fn, ms, isOver: false }; timers.push(one); return one },
    clearTimer: (one) => { (one as { isOver: boolean }).isOver = true },
  })
  const due = () => timers.filter((one) => !one.isOver)
  const fire = () => { const [one] = due(); one!.isOver = true; one!.fn() }
  return { store, calls, due, fire, seen }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('reading', () => {
  test('once for several buttons, each minute; every ten seconds while the card is open; and not at all when nobody looks', async () => {
    const { store, calls, due, fire } = world({ 'previews.list': () => ({ previews: [preview()], may }) })
    const first = store.watch(false)
    const second = store.watch(false)
    await settle()
    expect(calls).toHaveLength(1)
    expect(due().map(({ ms }) => ms)).toEqual([RESTING_MS])
    const card = store.watch(true)
    await settle()
    expect(calls).toHaveLength(2)
    expect(due().map(({ ms }) => ms)).toEqual([OPEN_MS])
    fire()
    await settle()
    expect(calls).toHaveLength(3)
    card()
    expect(due().map(({ ms }) => ms)).toEqual([RESTING_MS])
    first()
    second()
    expect(due()).toEqual([])
  })
  test('a window that is out of sight asks nothing', async () => {
    const { store, calls, due, fire, seen } = world({ 'previews.list': () => ({ previews: [], may }) })
    store.watch(false)
    await settle()
    seen.isVisible = false
    fire()
    await settle()
    expect(calls).toHaveLength(1)
    expect(due()).toHaveLength(1)
  })
  test('what is known stays when a read fails, and goes when the person may not know it any more', async () => {
    let answer: () => unknown = () => ({ previews: [preview()], may })
    const { store } = world({ 'previews.list': () => answer() })
    await store.load()
    answer = () => { throw refusal(503, 'unavailable') }
    await store.load()
    expect(store.snapshot().list?.previews).toHaveLength(1)
    answer = () => { throw refusal(404, 'not_found') }
    await store.load()
    expect(store.snapshot().list).toBeNull()
  })
  test('an answer that was asked for before a change does not undo it', async () => {
    let send = (_: unknown) => {}
    const { store } = world({ 'previews.list': () => new Promise((resolve) => { send = resolve }), 'previews.create': () => ({ preview: preview() }) })
    const early = store.load()
    send({ previews: [], may })
    await early
    const late = store.load()
    await store.create({ port: 5173 })
    send({ previews: [], may })
    await late
    expect(store.snapshot().list?.previews.map(({ name }) => name)).toEqual(['brave-otter-41'])
  })
  test('nobody knows what runs in a workspace that sleeps', async () => {
    let answer: () => unknown = () => ({ apps: [app(5173, 'chat-a')] })
    const { store } = world({ 'previews.apps': () => answer() })
    await store.loadApps()
    expect(store.snapshot()).toMatchObject({ apps: [{ port: 5173 }], appsError: null })
    answer = () => { throw refusal(409, 'conflict', 'workspace_not_running') }
    await store.loadApps()
    expect(store.snapshot().apps).toEqual([])
    expect(store.snapshot().appsError).toBeInstanceOf(PlatformApiError)
  })
})

describe('changing', () => {
  test('says which one the person saw; when somebody else was first, theirs is read and nothing is written over', async () => {
    const theirs = preview({ audience: 'workspace', revision: 2 })
    const { store, calls } = world({
      'previews.list': () => ({ previews: [theirs], may }),
      'previews.update': () => { throw refusal(409, 'conflict', 'changed_meanwhile') },
    })
    await store.load()
    await expect(store.update(preview(), { inPullRequest: true })).rejects.toThrow()
    expect(calls.find(({ route }) => route === 'previews.update')?.body).toEqual({ inPullRequest: true, revision: 1 })
    expect(store.snapshot().list?.previews).toEqual([theirs])
  })
  test('one that ended is gone from the list', async () => {
    const { store } = world({ 'previews.list': () => ({ previews: [preview()], may }), 'previews.end': () => ({ preview: preview({ endedAt: '2026-12-31T10:00:00.000Z', endReason: 'person' }) }) })
    await store.load()
    await store.end(preview())
    expect(store.snapshot().list?.previews).toEqual([])
  })
})
