/**
 * SHW-6: the editor of a person in one workspace (docs/cloud/web-editor.md), as the panel beside the app shows it (`EditorPane`) and as **Open in VS Code**
 * asks for it (`HostWebEditor`).
 *
 * - `open` starts it, or shows the place in the window that is open already. A start answers at once; this asks how far it is, every second.
 * - In a workspace with little memory it first says what the editor needs, once for each workspace and browser.
 * - The page of the editor is at an address of its own, in a frame. What it says of itself comes as a message (`heard`), and only from that address. When
 *   nothing comes, or the browser keeps its sign-in from it, there is the way into a tab of its own.
 * - An editor ends with the workspace's runner. A page whose editor has ended is replaced by the one of a new editor, without a word: it has saved what was
 *   typed. One that may hold more than that (`isOver`) stays until the person has seen it.
 * - Closing it ends it, unless another window of the person shows it. The frame goes a moment later, because the editor writes what was typed a second after.
 */
import { useSyncExternalStore } from 'react'
import { type PlatformClient, WEB_EDITOR_ROOMY_MB, type WebEditorStatus } from '@nexgile/platform-client'
import type { HostEditorPlace } from '@/host/types'
import { codeOf, reasonOf, statusOf } from '../../shell/errors'

export type EditorClient = Pick<PlatformClient, 'call'>

export const ASK_MS = 1_000
export const LOOK_MS = 10_000
/** After this long without a word from the frame, it does not open here. */
export const FRAME_MS = 25_000
/** So often the editor may be opened again without a word of the person. */
const RESTARTS = 3
/** For so long a start goes on without an answer of the platform. */
export const AWAY_MS = 60_000
/** The editor writes what was typed one second after the last key. */
export const LAST_WORDS_MS = 1_500
/** The editor writes down once a minute which files are open. */
const WRITTEN_MS = 75_000

/**
 * `asks`: what it needs, before it starts. `waits`: it starts, or its page loads. `shows`: it is on the screen. `apart`: it runs, and this browser does not
 * show it inside of the app. `failed`: `problem` says why.
 */
export type EditorFace = 'asks' | 'waits' | 'shows' | 'apart' | 'failed'

export interface EditorState {
  isOpen: boolean
  /** Where there is room for one of the two: the app is in front, and the editor goes on behind it. */
  isAside: boolean
  face: EditorFace
  /** Null until somebody said how it is. */
  status: WebEditorStatus | null
  /** The page to show; `id` changes with each new way in, for the same address too. */
  frame: { id: number; url: string; origin: string } | null
  /** Of `shows`: this page has no editor behind it any more, and what was typed last may be in no file. */
  isOver: boolean
  /** Of `failed`: the code of an answer, or the one that the page of the editor gave. */
  problem: string | null
  /** From the person's wish until the editor could be used; null: that is not known, such as for one that opened by itself after a break. */
  tookMs: number | null
  /** Goes up when the keyboard belongs to the editor, and when it comes back from it. One that opens by itself takes it from nobody. */
  focus: { to: 'frame' | 'panel'; turn: number }
}

export interface EditorStore {
  snapshot(): EditorState
  subscribe(listener: () => void): () => void
  open(place?: HostEditorPlace): Promise<void>
  /** After `asks`, and after a problem. */
  start(): Promise<void>
  close(): Promise<void>
  setAside(isAside: boolean): void
  /** What a window said; anything that is not from the editor's own address is left. */
  heard(event: { origin: string; data: unknown }): void
  /** Opens it in a tab, and takes it off this page. False: the browser gave no tab. */
  inOwnTab(): Promise<boolean>
  /** What is kept of the person's settings and extensions is deleted. The one that is open goes on with them, the next start has none. */
  forget(): Promise<void>
  /** Whether it was open when the page was left: a reload brings it back. */
  wasOpen(): boolean
  dispose(): void
}

const CLOSED: EditorState = { isOpen: false, isAside: false, face: 'waits', status: null, frame: null, isOver: false, problem: null, tookMs: null, focus: { to: 'panel', turn: 0 } }

export interface EditorStoreOptions {
  client: EditorClient
  orgId: string
  workspaceId: string
  /** Below it the app may show the page of an editor (`NEXGILE_WEB_PUBLIC_PREVIEWS_ADDRESS`); null: nowhere, so it opens in a tab. */
  framesBelow: string | null
  theme?: () => 'light' | 'dark'
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  now?: () => number
  isVisible?: () => boolean
  openTab?: () => { go(url: string): void; close(): void } | null
  /** What this browser remembers; `tab`: until the tab is closed. */
  memory?: { get(key: string, of: 'tab' | 'browser'): string | null; set(key: string, value: string | null, of: 'tab' | 'browser'): void }
}

// eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); it has no preferences file
const storageOf = (of: 'tab' | 'browser') => (of === 'tab' ? sessionStorage : localStorage)
const browserMemory: NonNullable<EditorStoreOptions['memory']> = {
  get(key, of) {
    try {
      return storageOf(of).getItem(key)
    } catch {
      return null // the browser keeps nothing for this page
    }
  },
  set(key, value, of) {
    try {
      if (value === null) storageOf(of).removeItem(key)
      else storageOf(of).setItem(key, value)
    } catch { /* the same */ }
  },
}
const browserTab: NonNullable<EditorStoreOptions['openTab']> = () => {
  const tab = window.open('about:blank', '_blank')
  if (!tab) return null
  // What runs in the editor has no hold on this page
  tab.opener = null
  return { go: (url) => { tab.location.replace(url) }, close: () => { tab.close() } }
}

/** Whether an address of the editor is one that this page may show (its policy names them: build/security-headers.ts). */
export function mayFrame(origin: string, below: string | null): boolean {
  if (!below) return false
  const [at, base] = [new URL(origin), new URL(below)]
  return at.protocol === base.protocol && at.port === base.port && at.hostname.endsWith(`.${base.hostname}`)
}

export function createEditorStore({ client, orgId, workspaceId, framesBelow, theme = () => 'dark', setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (handle) => { clearTimeout(handle as ReturnType<typeof setTimeout>) }, now = Date.now, isVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden', openTab = browserTab, memory = browserMemory }: EditorStoreOptions): EditorStore {
  const params = { orgId, workspaceId }
  const openKey = `nexgile.webEditor.open.${workspaceId}`
  const knowsKey = `nexgile.webEditor.knows.${workspaceId}`
  const listeners = new Set<() => void>()
  let state = CLOSED
  let place: HostEditorPlace = {}
  let placedAt = 0
  /** Every new wish of the person: an answer to an older one says nothing any more. */
  let turn = 0
  let frames = 0
  let timer: unknown = null
  /** Since when nobody answers; null: somebody does. */
  let awaySince: number | null = null
  /** How often the page of the editor was refused since it last opened. */
  let refusals = 0
  /** When the person asked for the editor that is not there yet. */
  let askedAt: number | null = null
  /** Of the page on the screen: the start of the editor that it belongs to; null: nobody said yet. */
  let shownStart: string | null = null
  /** Its lines to the editor are gone, and what it said about what was typed. */
  let isAway = false
  let holdsText = false
  let restarts = 0
  /** How often one looked whether the workspace is what ended. */
  let endedLooks = 0

  const set = (next: Partial<EditorState>) => {
    state = { ...state, ...next, ...(next.frame === null && { isOver: false }) }
    for (const listener of listeners) listener()
  }
  const after = (ms: number, fn: () => void) => {
    if (timer !== null) clearTimer(timer)
    timer = setTimer(() => { timer = null; fn() }, ms)
  }
  const rest = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }
  const focusOn = (to: 'frame' | 'panel'): Pick<EditorState, 'focus'> => ({ focus: { to, turn: state.focus.turn + 1 } })
  const fail = (problem: string, status = state.status) => {
    rest()
    set({ face: 'failed', problem, status, frame: null })
    if (problem === 'ended' || isAsleep(problem)) lookAgain()
  }
  /** An editor ends a moment before one hears that its whole workspace stopped. And it opens by itself when the workspace runs again. */
  const lookAgain = () => after(state.problem === 'ended' ? ASK_MS * 2 : LOOK_MS, () => { void lookAsleep() })
  const lookAsleep = async (): Promise<void> => {
    if (!isVisible()) return lookAgain()
    const mine = turn
    try {
      const { editor } = await client.call('webEditor.state', { params })
      if (mine === turn && isAsleep(editor.problem)) set({ problem: editor.problem })
      else if (mine === turn && state.problem !== 'ended') return void begin(mine)
    } catch (error) {
      if (mine === turn && !mayPass(error)) set({ problem: whyOf(error) })
    }
    if (mine === turn && (state.problem === 'ended' ? (endedLooks += 1) < ENDED_LOOKS : isAsleep(state.problem))) lookAgain()
  }
  const lookLater = () => after(isAway ? ASK_MS * 2 : LOOK_MS, () => { void look() })

  /** The editor of the page on the screen has ended: with its runner, or because nobody looked at it for a long time. */
  const over = (editor: WebEditorStatus, mine: number, isAsked = false): void => {
    // With the files that were open, which it brings when it is asked for none. It writes them down once a minute: until then with the one that was asked for
    const folder = state.status?.folder ?? place.folder
    if (!isAsked) place = { ...(now() - placedAt < WRITTEN_MS && place), ...(folder !== undefined && { folder }) }
    if (holdsText) {
      rest()
      return set({ isOver: true, status: editor })
    }
    const isThere = editor.phase === 'fetching' || editor.phase === 'starting' || editor.phase === 'ready'
    if (!isThere && (state.frame === null || editor.problem !== null || (restarts += 1) > RESTARTS)) return fail(editor.problem ?? 'ended', editor)
    set({ face: 'waits', frame: null })
    void begin(mine)
  }

  /** While it is on the screen: how it is. A failed read changes nothing, the editor itself says that its line is gone. */
  const look = async (): Promise<void> => {
    if (!isVisible()) return lookLater()
    const mine = turn
    try {
      const { editor } = await client.call('webEditor.state', { params })
      if (mine !== turn) return
      if (editor.phase !== 'ready' || (state.face === 'shows' && shownStart !== null && editor.startedAt !== shownStart)) return over(editor, mine)
      isAway = false
      shownStart ??= editor.startedAt
      set({ status: editor })
    } catch (error) {
      if (mine !== turn) return
      if (!mayPass(error)) return fail(whyOf(error))
    }
    lookLater()
  }

  const show = (url: string, origin: string, mine: number) => {
    awaySince = null
    shownStart = state.status?.startedAt ?? null
    isAway = holdsText = false
    if (!mayFrame(origin, framesBelow)) {
      set({ face: 'apart', frame: null })
      return lookLater()
    }
    frames += 1
    set({ face: 'waits', frame: { id: frames, url, origin }, problem: null })
    after(FRAME_MS, () => {
      if (mine !== turn) return
      set({ face: 'apart', frame: null })
      lookLater()
    })
  }

  /** Asks for a new way in, which starts the editor when it does not run; again until it is there. */
  const begin = async (mine: number): Promise<void> => {
    const isWindowOpen = state.face === 'shows' && state.frame !== null
    endedLooks = 0
    if (!isWindowOpen) set({ face: 'waits', problem: null, frame: null })
    try {
      const { editor, url, origin, isShown } = await client.call('webEditor.open', { params, body: { ...place, theme: theme(), ...(isWindowOpen ? {} : { anew: true }) } })
      if (mine !== turn) return
      awaySince = null
      if (isWindowOpen && shownStart !== null && editor.startedAt !== shownStart) return over(editor, mine, true)
      set({ status: editor })
      if (isShown) {
        set({ ...focusOn('frame') })
        return lookLater()
      }
      if (url !== null && origin !== null) return show(url, origin, mine)
      if (editor.phase === 'failed' || editor.phase === 'off') return fail(editor.problem ?? 'not_started')
      set({ face: 'waits', frame: null })
      waitFor(mine)
    } catch (error) {
      if (mine === turn) away(error, mine)
    }
  }
  const waitFor = (mine: number) => {
    after(ASK_MS, () => { void ask(mine) })
  }
  const ask = async (mine: number): Promise<void> => {
    if (mine !== turn) return
    try {
      const { editor } = await client.call('webEditor.state', { params })
      if (mine !== turn) return
      awaySince = null
      set({ status: editor })
      if (editor.phase === 'ready') return void begin(mine)
      if (editor.phase === 'failed' || editor.phase === 'off') return fail(editor.problem ?? 'not_started')
      waitFor(mine)
    } catch (error) {
      if (mine === turn) away(error, mine)
    }
  }
  /** An answer that says why ends the start; a line that is gone, or a server that is just away, gets a minute. */
  const away = (error: unknown, mine: number) => {
    awaySince ??= now()
    if (!mayPass(error) || now() - awaySince >= AWAY_MS) {
      awaySince = null
      return fail(whyOf(error))
    }
    after(ASK_MS * 2, () => { if (mine === turn) void begin(mine) })
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async open(at = {}) {
      place = at
      placedAt = now()
      turn += 1
      const mine = turn
      awaySince = null
      refusals = 0
      restarts = 0
      memory.set(openKey, '1', 'tab')
      // One that is just closing has ended its page
      set({ isOpen: true, isAside: false, ...(!state.isOpen && state.frame && { face: 'waits', frame: null }) })
      // The person says when that page may go
      if (state.isOver) return set(focusOn('panel'))
      if (state.face === 'shows' && state.frame) return begin(mine)
      askedAt = now()
      set({ face: 'waits', problem: null, ...focusOn('panel') })
      if (memory.get(knowsKey, 'browser') === null) {
        try {
          const { editor } = await client.call('webEditor.state', { params })
          if (mine !== turn) return
          set({ status: editor })
          const isSmall = editor.workspaceMemoryMb !== null && editor.workspaceMemoryMb < WEB_EDITOR_ROOMY_MB
          if (isSmall && (editor.phase === 'off' || editor.phase === 'failed')) {
            askedAt = null
            return set({ face: 'asks' })
          }
        } catch {
          // the start says why
          if (mine !== turn) return
        }
      }
      return begin(mine)
    },
    async start() {
      turn += 1
      refusals = 0
      restarts = 0
      askedAt = now()
      if (state.isOver) set({ face: 'waits', frame: null, ...focusOn('panel') })
      memory.set(knowsKey, '1', 'browser')
      await begin(turn)
    },
    async close() {
      turn += 1
      const mine = turn
      rest()
      memory.set(openKey, null, 'tab')
      const { face } = state
      set({ isOpen: false, isAside: false })
      let windows = 0
      try {
        if (face !== 'asks') windows = (await client.call('webEditor.state', { params })).editor.windows
      } catch { /* the end below says it once more, or it ends by itself after a while without a window */ }
      await new Promise<void>((done) => { setTimer(done, face === 'shows' ? LAST_WORDS_MS : 0) })
      // the person opened it again meanwhile
      if (mine !== turn) return
      set({ ...CLOSED, focus: state.focus })
      if (face === 'asks' || windows > (face === 'shows' ? 1 : 0)) return
      try {
        await client.call('webEditor.close', { params })
      } catch { /* the same */ }
    },
    setAside(isAside) {
      set({ isAside, ...focusOn(isAside ? 'panel' : 'frame') })
    },
    heard({ origin, data }) {
      const { frame } = state
      if (!frame || origin !== frame.origin || !isWord(data)) return
      if (data.state === 'leave') return set(focusOn('panel'))
      if (data.state === 'away') {
        holdsText = data.code === 'unsaved'
        if (isAway || state.isOver || state.face !== 'shows' || !state.isOpen) return
        isAway = true
        return lookLater()
      }
      // A new page, which holds nothing that is not saved
      isAway = holdsText = false
      if (data.state === 'open') {
        refusals = 0
        if (state.face === 'shows') return
        set({ face: 'shows', tookMs: askedAt === null ? null : now() - askedAt, ...(askedAt !== null && focusOn('frame')) })
        askedAt = null
        return lookLater()
      }
      if (data.code === 'no_cookies') {
        set({ face: 'apart', frame: null })
        return lookLater()
      }
      // A way in that has ended gets a new one, and an editor that stopped says why; what comes back again and again is said to the person
      refusals += 1
      if (refusals > REFUSALS) {
        refusals = 0
        return fail(data.code ?? 'not_started')
      }
      turn += 1
      set({ face: 'waits', frame: null })
      if (data.code === 'signed_out') return void begin(turn)
      waitFor(turn)
    },
    async inOwnTab() {
      const tab = openTab()
      if (!tab) return false
      const mine = ++turn
      rest()
      try {
        const { editor, url } = await client.call('webEditor.open', { params, body: { ...place, theme: theme(), anew: true } })
        if (url === null) {
          tab.close()
          if (mine === turn) {
            set({ status: editor, face: 'waits', frame: null })
            waitFor(mine)
          }
          return true
        }
        tab.go(url)
        memory.set(openKey, null, 'tab')
        if (mine === turn) set({ ...CLOSED, focus: state.focus })
      } catch (error) {
        tab.close()
        if (mine === turn) fail(whyOf(error))
      }
      return true
    },
    async forget() {
      await client.call('webEditor.forget', { params: { orgId } })
    },
    wasOpen: () => memory.get(openKey, 'tab') !== null,
    dispose() {
      turn += 1
      rest()
    },
  }
}

const ENDED_LOOKS = 10
const isAsleep = (problem: string | null): boolean => problem === 'workspace_not_running' || problem === 'workspace_starting' || problem === 'workspace_sleeps'

/** So often the page may be refused, one time after another. */
const REFUSALS = 3

/** A server that restarts, a line that is gone, too many requests: it may be over in a moment. Everything else is an answer. */
function mayPass(error: unknown): boolean {
  const status = statusOf(error) ?? 0
  return (status === 0 || status === 429 || status >= 500) && codeOf(error) !== 'feature_disabled' && reasonOf(error) !== 'previews_not_configured'
}
const whyOf = (error: unknown): string => reasonOf(error) ?? codeOf(error) ?? 'no_answer'

function isWord(data: unknown): data is { nexgile: 'web-editor'; state: 'open' | 'refused' | 'leave' | 'away'; code?: string } {
  if (typeof data !== 'object' || data === null) return false
  const { nexgile, state, code } = data as Record<string, unknown>
  return nexgile === 'web-editor' && (state === 'open' || state === 'refused' || state === 'leave' || state === 'away') && (code === undefined || typeof code === 'string')
}

const NEVER = () => () => undefined
const closed = () => CLOSED

/** `store` null: the part is switched off. */
export function useEditor(store: EditorStore | null): EditorState {
  return useSyncExternalStore(store?.subscribe ?? NEVER, store?.snapshot ?? closed, store?.snapshot ?? closed)
}
