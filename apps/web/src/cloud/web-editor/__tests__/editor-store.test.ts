/** SHW-6: when the editor in the browser starts, what the panel shows meanwhile, and what of its page's words counts (editor-store.ts). */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type WebEditorStatus } from '@nexgile/platform-client'
import { AWAY_MS, createEditorStore, FRAME_MS, LAST_WORDS_MS, LOOK_MS, mayFrame } from '../editor-store'

const BELOW = 'http://previews.localhost:4100'
const ORIGIN = 'http://calm-fox-11.previews.localhost:4100'
const status = (over: Partial<WebEditorStatus> = {}): WebEditorStatus => ({
  phase: 'ready', percent: null, problem: null, detail: null, startedAt: '2026-12-31T08:00:00.000Z', readyMs: 3_100, memoryMb: 431, workspaceMemoryMb: 4_096, fetchMb: null, windows: 1, folder: '/workspace/shop', store: 'ok', storeHost: 'open-vsx.org', extensions: [], settings: 'kept', ...over,
})
const refusal = (statusCode: number, code: string, reason?: string) => new PlatformApiError({ status: statusCode, code: code as never, message: code, ...(reason && { details: { reason } }) })

/** A platform with one editor, and a clock that the test moves. */
function world({ editor = status({ phase: 'off', windows: 0 }), framesBelow = BELOW as string | null } = {}) {
  const calls: Array<{ id: string; body?: unknown }> = []
  const kept = new Map<string, string>()
  const timers = new Map<number, { at: number; fn: () => void }>()
  const tab = { gave: true, went: [] as string[], isClosed: false }
  const it = { editor, error: null as unknown, isShown: false, readyAfter: 2 }
  let clock = 0
  let nr = 0
  let ways = 0
  const call = async (id: string, input: { body?: unknown }) => {
    calls.push({ id, ...(input.body !== undefined && { body: input.body }) })
    if (it.error) throw it.error
    if (id === 'webEditor.close') return { editor: (it.editor = status({ phase: 'off', windows: 0 })), settingsKeptAt: null }
    if (id === 'webEditor.open' && (it.editor.phase === 'off' || it.editor.phase === 'failed')) it.editor = status({ phase: 'starting', readyMs: null, windows: 0 })
    if (id === 'webEditor.state' && it.editor.phase === 'starting' && --it.readyAfter <= 0) it.editor = status({ windows: 0 })
    if (id === 'webEditor.state') return { editor: it.editor, settingsKeptAt: null }
    const isReady = it.editor.phase === 'ready'
    return { editor: it.editor, url: isReady && !it.isShown ? `${ORIGIN}/.nexgile/enter?code=${++ways}` : null, origin: isReady ? ORIGIN : null, isShown: it.isShown }
  }
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
  const store = createEditorStore({
    client: { call } as never, orgId: 'o', workspaceId: 'w', framesBelow, theme: () => 'light', now: () => clock, isVisible: () => true,
    setTimer: (fn, ms) => { timers.set(++nr, { at: clock + ms, fn }); return nr },
    clearTimer: (handle) => { timers.delete(handle as number) },
    openTab: () => (tab.gave ? { go: (url) => { tab.went.push(url) }, close: () => { tab.isClosed = true } } : null),
    memory: { get: (key) => kept.get(key) ?? null, set: (key, value) => { if (value === null) kept.delete(key); else kept.set(key, value) } },
  })
  return {
    store, calls, it, tab, kept,
    ids: () => calls.map((one) => one.id.replace('webEditor.', '')),
    face: () => store.snapshot().face,
    settle,
    /** Moves the clock, and lets each thing happen that is due. */
    async pass(ms: number) {
      const until = clock + ms
      for (;;) {
        const due = [...timers].filter(([, one]) => one.at <= until).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        clock = Math.max(clock, due[1].at)
        due[1].fn()
        await settle()
      }
      clock = until
      await settle()
    },
    say: (data: unknown, origin = ORIGIN) => { store.heard({ origin, data }) },
  }
}
const opened = async (options?: Parameters<typeof world>[0]) => {
  const w = world(options)
  void w.store.open({ file: '/workspace/shop/src/total.ts', line: 42 })
  await w.settle()
  await w.pass(3_000)
  w.say({ nexgile: 'web-editor', state: 'open' })
  return w
}

describe('the start', () => {
  test('it starts, waits until it is there, and shows its page at the place that was asked for', async () => {
    const w = world()
    void w.store.open({ folder: '/workspace/shop', file: '/workspace/shop/src/total.ts', line: 42 })
    await w.settle()
    expect(w.store.snapshot()).toMatchObject({ isOpen: true, face: 'waits', frame: null })
    expect(w.calls.find((one) => one.id === 'webEditor.open')?.body).toEqual({ folder: '/workspace/shop', file: '/workspace/shop/src/total.ts', line: 42, theme: 'light', anew: true })
    await w.pass(3_000)
    expect(w.store.snapshot()).toMatchObject({ face: 'waits', frame: { url: `${ORIGIN}/.nexgile/enter?code=1`, origin: ORIGIN } })
    w.say({ nexgile: 'web-editor', state: 'open' })
    expect(w.store.snapshot()).toMatchObject({ face: 'shows', tookMs: 3_000, focus: { to: 'frame' }, status: { memoryMb: 431 } })
  })

  test('a workspace with little memory says first what it needs, once', async () => {
    const w = world({ editor: status({ phase: 'off', workspaceMemoryMb: 2_048, windows: 0 }) })
    await w.store.open()
    expect(w.face()).toBe('asks')
    expect(w.ids()).toEqual(['state'])
    // Not now: nothing was started, so nothing is ended
    void w.store.close()
    await w.pass(LAST_WORDS_MS)
    expect(w.ids()).toEqual(['state'])
    await w.store.open()
    await w.store.start()
    expect(w.ids()).toContain('open')
    await w.pass(5_000)
    void w.store.close()
    await w.pass(LAST_WORDS_MS)
    w.it.editor = status({ phase: 'off', workspaceMemoryMb: 2_048, windows: 0 })
    void w.store.open()
    await w.settle()
    expect(w.face()).toBe('waits')
  })

  test('one with enough memory, or without a limit, starts at once', async () => {
    for (const workspaceMemoryMb of [4_096, null]) {
      const w = world({ editor: status({ phase: 'off', workspaceMemoryMb, windows: 0 }) })
      await w.store.open()
      expect(w.ids()).toEqual(['state', 'open'])
    }
  })

  test('what ends a start is said with its reason', async () => {
    const w = world()
    void w.store.open()
    await w.settle()
    w.it.editor = status({ phase: 'failed', problem: 'memory', windows: 0 })
    await w.pass(1_000)
    expect(w.store.snapshot()).toMatchObject({ face: 'failed', problem: 'memory' })
    for (const [error, problem] of [[refusal(403, 'forbidden'), 'forbidden'], [refusal(409, 'conflict', 'workspace_not_running'), 'workspace_not_running'], [refusal(503, 'unavailable', 'previews_not_configured'), 'previews_not_configured'], [refusal(403, 'feature_disabled'), 'feature_disabled']] as const) {
      w.it.error = error
      await w.store.start()
      expect(w.store.snapshot()).toMatchObject({ face: 'failed', problem })
    }
  })

  test('a line that is gone for a while does not end it; after a minute it is said', async () => {
    const w = world()
    w.it.error = refusal(0, 'network')
    void w.store.open()
    await w.settle()
    await w.pass(AWAY_MS - 5_000)
    expect(w.face()).toBe('waits')
    w.it.error = null
    await w.pass(10_000)
    w.say({ nexgile: 'web-editor', state: 'open' })
    expect(w.face()).toBe('shows')

    const gone = world()
    gone.it.error = refusal(0, 'network')
    void gone.store.open()
    await gone.settle()
    await gone.pass(AWAY_MS + 5_000)
    expect(gone.store.snapshot()).toMatchObject({ face: 'failed', problem: 'network' })
  })

  test('two presses in a row: the newest place counts, and one page is loaded', async () => {
    const w = world({ editor: status({ windows: 0 }) })
    void w.store.open({ file: '/workspace/a.ts' })
    void w.store.open({ file: '/workspace/b.ts' })
    await w.settle()
    expect(w.calls.filter((one) => one.id === 'webEditor.open').map((one) => (one.body as { file: string }).file)).toEqual(['/workspace/b.ts'])
    expect(w.store.snapshot().frame?.id).toBe(1)
  })
})

describe('while it is open', () => {
  test('another file is shown in the window that is there, and its page stays', async () => {
    const w = await opened()
    const before = w.store.snapshot()
    w.it.isShown = true
    await w.store.open({ file: '/workspace/shop/src/pay.ts', line: 7 })
    // no "anew": the window that is open shows it
    expect(w.calls.at(-1)).toEqual({ id: 'webEditor.open', body: { file: '/workspace/shop/src/pay.ts', line: 7, theme: 'light' } })
    expect(w.store.snapshot()).toMatchObject({ face: 'shows', frame: before.frame, focus: { to: 'frame', turn: before.focus.turn + 1 } })
  })

  test('another folder loads its page again', async () => {
    const w = await opened()
    await w.store.open({ folder: '/workspace/other' })
    expect(w.store.snapshot()).toMatchObject({ face: 'waits', frame: { id: 2 } })
  })

  test('it looks how it is; one that stopped is said', async () => {
    const w = await opened()
    w.it.editor = status({ memoryMb: 502 })
    await w.pass(LOOK_MS)
    expect(w.store.snapshot().status?.memoryMb).toBe(502)
    w.it.error = refusal(0, 'network')
    await w.pass(LOOK_MS * 9)
    expect(w.face()).toBe('shows')
    w.it.error = null
    w.it.editor = status({ phase: 'off', problem: 'ended', windows: 0 })
    await w.pass(LOOK_MS)
    expect(w.store.snapshot()).toMatchObject({ face: 'failed', problem: 'ended', frame: null })
  })

  test('its runner was started again: a new page comes without a word, with the files that were open', async () => {
    const w = await opened()
    await w.pass(80_000)
    w.say({ nexgile: 'web-editor', state: 'away', code: 'saved' })
    w.it.error = refusal(503, 'unavailable', 'runner_disconnected')
    await w.pass(8_000)
    expect(w.face()).toBe('shows')
    w.it.error = null
    w.it.editor = status({ phase: 'off', startedAt: null, folder: null, windows: 0 })
    w.it.readyAfter = 2
    w.calls.length = 0
    // Sooner than one that looks now and then
    await w.pass(2_000)
    expect(w.face()).toBe('waits')
    expect(w.calls.find((one) => one.id === 'webEditor.open')?.body).toEqual({ folder: '/workspace/shop', theme: 'light', anew: true })
    await w.pass(3_000)
    const { focus } = w.store.snapshot()
    w.say({ nexgile: 'web-editor', state: 'open' })
    // The person may be writing in the chat by now
    expect(w.store.snapshot()).toMatchObject({ face: 'shows', frame: { id: 2 }, tookMs: null, isOver: false, focus })
  })

  test('its runner was started again before the editor wrote down which files are open: it comes with the one that was asked for', async () => {
    const w = await opened()
    w.say({ nexgile: 'web-editor', state: 'away', code: 'saved' })
    w.it.editor = status({ phase: 'off', startedAt: null, windows: 0 })
    w.calls.length = 0
    await w.pass(LOOK_MS)
    expect(w.calls.find((one) => one.id === 'webEditor.open')?.body).toEqual({ folder: '/workspace/shop', file: '/workspace/shop/src/total.ts', line: 42, theme: 'light', anew: true })
  })

  test('a page that may hold what was typed last stays until the person wants a new one', async () => {
    const w = await opened()
    w.say({ nexgile: 'web-editor', state: 'away', code: 'saved' })
    w.say({ nexgile: 'web-editor', state: 'away', code: 'unsaved' })
    w.it.editor = status({ phase: 'off', startedAt: null, folder: null, windows: 0 })
    w.it.readyAfter = 2
    await w.pass(120_000)
    expect(w.store.snapshot()).toMatchObject({ face: 'shows', frame: { id: 1 }, isOver: true, focus: { to: 'frame', turn: 2 } })
    // Neither another file nor its own words take it away
    await w.store.open({ file: '/workspace/shop/src/pay.ts' })
    w.say({ nexgile: 'web-editor', state: 'away', code: 'saved' })
    await w.pass(60_000)
    expect(w.store.snapshot()).toMatchObject({ frame: { id: 1 }, isOver: true })
    expect(w.calls.filter((one) => one.id === 'webEditor.open')).toHaveLength(2)
    void w.store.start()
    expect(w.store.snapshot()).toMatchObject({ face: 'waits', frame: null, isOver: false })
    await w.settle()
    await w.pass(5_000)
    w.say({ nexgile: 'web-editor', state: 'open' })
    expect(w.store.snapshot()).toMatchObject({ face: 'shows', frame: { id: 2 }, isOver: false })
    expect(w.calls.filter((one) => one.id === 'webEditor.open').at(-1)?.body).toMatchObject({ file: '/workspace/shop/src/pay.ts' })
  })

  test('its line was gone and came back: what was typed is saved then, and the page stays', async () => {
    const w = await opened()
    w.say({ nexgile: 'web-editor', state: 'away', code: 'unsaved' })
    await w.pass(60_000)
    expect(w.store.snapshot()).toMatchObject({ face: 'shows', frame: { id: 1 }, isOver: false })
  })

  test('another page of the person started a new editor: this page belongs to the old one, and is replaced; so when a file is asked for', async () => {
    for (const ask of [(w: Awaited<ReturnType<typeof opened>>) => w.pass(LOOK_MS), async (w: Awaited<ReturnType<typeof opened>>) => { await w.store.open({ file: '/workspace/b.ts' }); await w.settle() }]) {
      const w = await opened()
      w.it.editor = status({ startedAt: '2026-12-31T09:30:00.000Z' })
      w.it.isShown = false
      await ask(w)
      expect(w.store.snapshot()).toMatchObject({ face: 'waits', frame: { id: 2 } })
    }
  })

  test('one that is in a tab of its own, and ends there, is not opened behind the back of its person', async () => {
    const w = world({ editor: status({ windows: 0 }), framesBelow: null })
    await w.store.open()
    expect(w.face()).toBe('apart')
    w.it.editor = status({ phase: 'off', startedAt: null, windows: 0 })
    w.calls.length = 0
    await w.pass(LOOK_MS)
    expect(w.store.snapshot()).toMatchObject({ face: 'failed', problem: 'ended' })
    expect(w.ids()).not.toContain('open')
  })

  test('one that ends again and again is not opened for ever', async () => {
    const w = await opened()
    for (let i = 0; i < 3; i++) {
      w.it.editor = status({ phase: 'off', startedAt: null, windows: 0 })
      w.it.readyAfter = 1
      await w.pass(LOOK_MS + 2_000)
      w.say({ nexgile: 'web-editor', state: 'open' })
      expect(w.store.snapshot()).toMatchObject({ face: 'shows', frame: { id: i + 2 } })
    }
    w.it.editor = status({ phase: 'off', startedAt: null, windows: 0 })
    await w.pass(LOOK_MS)
    expect(w.store.snapshot()).toMatchObject({ face: 'failed', problem: 'ended' })
  })

  test('whoever lost the right sees no editor any more', async () => {
    const w = await opened()
    w.it.error = refusal(403, 'forbidden')
    await w.pass(LOOK_MS)
    expect(w.store.snapshot()).toMatchObject({ face: 'failed', problem: 'forbidden', frame: null })
  })

  test('its keys bring the keyboard back to the page', async () => {
    const w = await opened()
    w.say({ nexgile: 'web-editor', state: 'leave' })
    expect(w.store.snapshot().focus.to).toBe('panel')
  })
})

describe('what the page of the editor says', () => {
  test('counts from its own address only, and in its own words', async () => {
    const w = world({ editor: status({ windows: 0 }) })
    await w.store.open()
    for (const [data, origin] of [
      [{ nexgile: 'web-editor', state: 'open' }, 'http://other.previews.localhost:4100'], [{ nexgile: 'web-editor', state: 'open' }, 'null'], [{ state: 'open' }, ORIGIN], ['open', ORIGIN], [null, ORIGIN], [{ nexgile: 'web-editor', state: 'done' }, ORIGIN], [{ nexgile: 'web-editor', state: 'open', code: 7 }, ORIGIN],
    ] as const) w.say(data, origin)
    expect(w.face()).toBe('waits')
    w.say({ nexgile: 'web-editor', state: 'open' })
    expect(w.face()).toBe('shows')
  })

  test('it ended because its workspace stopped: that is said a moment later, and it opens by itself when the workspace runs again', async () => {
    const w = await opened()
    w.it.editor = status({ phase: 'off', problem: 'ended', windows: 0 })
    await w.pass(LOOK_MS)
    expect(w.store.snapshot().problem).toBe('ended')
    // The platform says so of the state, and refuses a start
    w.it.editor = status({ phase: 'off', problem: 'workspace_not_running', windows: 0 })
    await w.pass(3_000)
    expect(w.store.snapshot()).toMatchObject({ face: 'failed', problem: 'workspace_not_running' })
    w.calls.length = 0
    await w.pass(10 * LOOK_MS)
    expect(w.store.snapshot().face).toBe('failed')
    expect(w.ids()).not.toContain('open')
    w.it.editor = status({ phase: 'off', windows: 0 })
    w.it.readyAfter = 2
    await w.pass(LOOK_MS + 3_000)
    w.say({ nexgile: 'web-editor', state: 'open' })
    expect(w.store.snapshot()).toMatchObject({ face: 'shows', problem: null })
  })

  test('it ended by itself in a workspace that runs: it is not started again unasked, and nobody asks for ever', async () => {
    const w = await opened()
    w.it.editor = status({ phase: 'off', problem: 'ended', windows: 0 })
    await w.pass(LOOK_MS)
    w.calls.length = 0
    await w.pass(200_000)
    expect(w.store.snapshot()).toMatchObject({ face: 'failed', problem: 'ended' })
    expect(w.ids()).not.toContain('open')
    expect(w.calls.length).toBeLessThanOrEqual(10)
  })

  test('a way in that ended gets a new one; again and again it is said', async () => {
    const w = await opened()
    w.say({ nexgile: 'web-editor', state: 'refused', code: 'signed_out' })
    await w.settle()
    expect(w.store.snapshot()).toMatchObject({ face: 'waits', frame: { id: 2 } })
    w.say({ nexgile: 'web-editor', state: 'open' })
    for (let i = 0; i < 4; i++) {
      w.say({ nexgile: 'web-editor', state: 'refused', code: 'signed_out' })
      await w.settle()
    }
    expect(w.store.snapshot()).toMatchObject({ face: 'failed', problem: 'signed_out' })
  })

  test('a browser that keeps no sign-in for it, a page that never comes, and an installation without the address: a tab of its own', async () => {
    const cookies = world({ editor: status({ windows: 0 }) })
    await cookies.store.open()
    cookies.say({ nexgile: 'web-editor', state: 'refused', code: 'no_cookies' })
    expect(cookies.store.snapshot()).toMatchObject({ face: 'apart', frame: null })
    const silent = world({ editor: status({ windows: 0 }) })
    await silent.store.open()
    await silent.pass(FRAME_MS)
    expect(silent.store.snapshot()).toMatchObject({ face: 'apart', frame: null })
    const nowhere = world({ editor: status({ windows: 0 }), framesBelow: null })
    await nowhere.store.open()
    expect(nowhere.store.snapshot()).toMatchObject({ face: 'apart', frame: null })
    expect(await nowhere.store.inOwnTab()).toBe(true)
    expect(nowhere.tab.went).toEqual([`${ORIGIN}/.nexgile/enter?code=2`])
    expect(nowhere.store.snapshot().isOpen).toBe(false)
    // the tab shows it now: it is not ended
    expect(nowhere.ids()).not.toContain('close')
    nowhere.tab.gave = false
    expect(await nowhere.store.inOwnTab()).toBe(false)
  })

  test('only names below the address of the previews are shown inside of the app', () => {
    expect(mayFrame(ORIGIN, BELOW)).toBe(true)
    expect(mayFrame('https://a.previews.example.net', 'https://previews.example.net')).toBe(true)
    for (const [origin, below] of [[ORIGIN, null], [BELOW, BELOW], ['http://a.previews.localhost:4101', BELOW], ['https://a.previews.localhost:4100', BELOW], ['http://previews.localhost.example.net:4100', BELOW], ['http://xpreviews.localhost:4100', BELOW]] as const) expect(mayFrame(origin, below), origin).toBe(false)
  })
})

describe('the end', () => {
  test('closing takes it off the page at once, and ends it when what was typed is written', async () => {
    const w = await opened()
    void w.store.close()
    expect(w.store.snapshot().isOpen).toBe(false)
    await w.settle()
    await w.pass(LAST_WORDS_MS - 1)
    expect(w.store.snapshot().frame).not.toBeNull()
    expect(w.ids()).not.toContain('close')
    await w.pass(1)
    expect(w.store.snapshot().frame).toBeNull()
    expect(w.ids().at(-1)).toBe('close')
  })

  test('another window of the person keeps it', async () => {
    const w = await opened()
    w.it.editor = status({ windows: 2 })
    void w.store.close()
    await w.settle()
    await w.pass(LAST_WORDS_MS)
    expect(w.store.snapshot().frame).toBeNull()
    expect(w.ids()).not.toContain('close')
  })

  test('opened again while it closes: it goes on with a new page, because the old one has ended', async () => {
    const w = await opened()
    void w.store.close()
    await w.pass(500)
    await w.store.open()
    expect(w.calls.at(-1)).toMatchObject({ id: 'webEditor.open', body: { anew: true } })
    await w.pass(LAST_WORDS_MS)
    w.say({ nexgile: 'web-editor', state: 'open' })
    expect(w.store.snapshot()).toMatchObject({ isOpen: true, face: 'shows', frame: { id: 2 } })
    expect(w.ids()).not.toContain('close')
  })

  test('the settings are forgotten without an end of the one that is open', async () => {
    const w = await opened()
    await w.store.forget()
    expect(w.ids().at(-1)).toBe('forget')
    expect(w.face()).toBe('shows')
  })

  test('a page that is loaded again knows that it was open; one that was closed does not', async () => {
    const w = await opened()
    expect(w.store.wasOpen()).toBe(true)
    void w.store.close()
    expect(w.store.wasOpen()).toBe(false)
  })
})
