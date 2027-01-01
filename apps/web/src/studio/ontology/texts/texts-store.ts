/**
 * The page "Better texts" (TOL-3, docs/agents/tool-texts.md): the calls of one service, what a model proposes for them, and what the person takes over.
 * While the model works, the page asks again every two seconds. An answer to a question that nobody asks any more changes nothing.
 */
import {
  type StudioToolTexts, type StudioToolTextsAnswer, type StudioToolTextsCall, type StudioToolTextsCalls, type StudioToolTextsEstimate, type StudioToolTextsFor, type StudioToolTextsKey, type StudioToolTextsRound,
  type StudioToolTextsSource, type StudioToolTextsTaken, type StudioToolTextsWork, type StudioToolTextsWritten,
} from '@nexgile/platform-client'
import { retryAfterOf, statusOf } from '../../../shell/errors'
import type { StudioClient } from '../../home-store'
import { makeOnce } from '../../once'
import type { TextsShown } from '../place'
import { isForGood } from '../../try/try-store'

export type Doing = 'estimate' | 'start' | StudioToolTextsWork['do'] | 'take' | 'take_all' | 'leave'
export const keyOf = ({ kind, id }: StudioToolTextsKey): string => `${kind}/${id}`

/** What the list shows. `show`: null is what fits: the open proposals, or the weak texts, or all. */
export interface Asked {
  source: StudioToolTextsSource | null
  show: TextsShown | null
  search: string
  /** The call that is open, by its key. */
  call: string | null
}

export interface TextsSnapshot {
  about: StudioToolTextsAnswer | null
  aboutError: unknown
  /** What the list shows now. */
  show: TextsShown | null
  search: string
  list: StudioToolTextsCalls | null
  listError: unknown
  reading: boolean
  /** Which one of the list is open: its place among all of them. */
  at: number
  /** What a round would cost, for the calls that somebody asked about. */
  estimate: { calls: StudioToolTextsFor; said: StudioToolTextsEstimate | null } | null
  doing: Doing | null
  error: { doing: Doing; error: unknown } | null
}
const START: TextsSnapshot = {
  about: null, aboutError: null, show: null, search: '', list: null, listError: null, reading: false, at: 0, estimate: null, doing: null, error: null,
}

const EVERY_MS = 2_000
const HIDDEN_MS = 15_000
const LONGEST_MS = 30_000

export interface TextsDeps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  isHidden?(): boolean
}

export const isRunning = (round: StudioToolTextsRound | null | undefined): boolean => round?.state === 'running'
/** The proposal as the person sees it, or the texts of now. */
export const shownTexts = ({ proposal, now }: StudioToolTextsCall): StudioToolTexts => proposal ?? now

export class TextsStore {
  private snapshot = START
  private readonly listeners = new Set<() => void>()
  private readonly once = makeOnce()
  private source: StudioToolTextsSource | null = null
  /** Of each kind of question only the answer to the newest one counts. */
  private readonly turns = { about: 0, list: 0, estimate: 0 }
  private timer: ReturnType<typeof setTimeout> | null = null
  private failures = 0
  private isOpen = false
  /** The person looks at one call, or writes: new proposals do not put another one in its place. */
  private stays = false
  /** A round began here, and none of its proposals is shown yet. */
  private awaits = false

  constructor(private readonly deps: TextsDeps) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly getSnapshot = (): TextsSnapshot => this.snapshot
  private set(next: Partial<TextsSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of [...this.listeners]) listener()
  }

  get round(): StudioToolTextsRound | null { return this.snapshot.about?.look?.round ?? null }
  /** The call that the card shows. */
  get call(): StudioToolTextsCall | null {
    const { list, at } = this.snapshot
    return list?.calls[at - list.from] ?? null
  }

  /** The page opens, or its address names something else. What the page shows already is not read again. */
  async open({ source, show, search, call }: Asked): Promise<void> {
    this.isOpen = true
    if (this.snapshot.about === null || (source !== null && JSON.stringify(source) !== JSON.stringify(this.source))) {
      this.source = source
      this.turns.list++
      this.turns.estimate++
      this.set({ ...START, search })
      await this.look()
      if (this.snapshot.about === null) return
      return this.read({ show, search, call })
    }
    // the page was closed for a moment, and the model went on
    if (isRunning(this.round) && this.timer === null) this.later(EVERY_MS)
    if (show !== null && show !== this.snapshot.show) return this.read({ show, search, call })
    if (call !== null && (this.call === null || call !== keyOf(this.call))) return this.go(call)
  }

  /** The page closes. The model goes on. */
  close(): void {
    this.isOpen = false
    this.rest()
  }

  stay(is: boolean): void {
    this.stays = is
  }

  /** Reads all of it again. */
  async again(): Promise<void> {
    const { call } = this
    await this.look()
    if (this.snapshot.about !== null) await this.read({ call: call && keyOf(call), quiet: true })
  }

  /** The state of the round, and what a program finds. While the model works, this goes on by itself. */
  private async look(): Promise<void> {
    this.rest()
    const turn = ++this.turns.about
    const { source } = this
    try {
      const about = await this.deps.client.call('studio.toolTexts.get', { params: this.deps.params, query: source ?? {} })
      if (turn !== this.turns.about) return
      this.failures = 0
      const before = this.round
      if (about.look) this.source = about.look.source
      this.set({ about, aboutError: null })
      const { round } = this
      // new proposals came in, or somebody else took some
      if (before && round && this.snapshot.list && JSON.stringify([before.open, before.taken, before.left, before.state, before.id]) !== JSON.stringify([round.open, round.taken, round.left, round.state, round.id])) {
        await this.follow()
      }
    } catch (error) {
      if (turn !== this.turns.about) return
      this.failures++
      this.set({ aboutError: error })
      if (isForGood(error)) return
      if (this.snapshot.about === null) return
      return this.later(statusOf(error) === 429 ? retryAfterOf(error) * 1_000 : Math.min(LONGEST_MS, EVERY_MS * 2 ** this.failures))
    }
    if (isRunning(this.round)) this.later(this.deps.isHidden?.() ? HIDDEN_MS : EVERY_MS)
  }
  private later(ms: number): void {
    if (!this.isOpen) return
    this.rest()
    this.timer = setTimeout(() => void this.look(), ms)
  }
  private rest(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  /** What the list shows when nobody chose it. */
  private fitting(): TextsShown {
    const look = this.snapshot.about?.look
    return (look?.round?.open ?? 0) > 0 ? 'open' : (look?.weak ?? 0) > 0 ? 'weak' : 'all'
  }

  /** After the round went on: the first proposals are what the person waits for, and later ones come behind the one that is open. */
  private async follow(): Promise<void> {
    const { show, search } = this.snapshot
    const { call } = this
    if (this.awaits && !this.stays && search === '' && show !== 'open' && this.fitting() === 'open') {
      this.awaits = false
      return this.read({ show: 'open', call: null, at: 0, quiet: true })
    }
    await this.read({ call: call && keyOf(call), quiet: true })
  }

  /** `at`: where to go on when the call is not in the list any more, or none is named. */
  async read({ show, search = this.snapshot.search, from, call = null, at = this.snapshot.at, quiet = false }: { show?: TextsShown | null; search?: string; from?: number; call?: string | null; at?: number; quiet?: boolean }): Promise<void> {
    const source = this.snapshot.about?.look?.source
    if (!source) return
    const shown = show === undefined ? (this.snapshot.show ?? this.fitting()) : (show ?? this.fitting())
    const isSame = shown === this.snapshot.show && search === this.snapshot.search
    const turn = ++this.turns.list
    this.set({ show: shown, search, reading: true, ...(!quiet && { listError: null }), ...(!isSame && !quiet && { list: null, at: 0 }) })
    const place = isSame || quiet ? at : 0
    try {
      const ask = (query: { from: number; call?: string }) => this.deps.client.call('studio.toolTexts.calls', { params: this.deps.params, query: { ...source, show: shown, search, ...query } })
      let list = await ask({ from: from ?? place - (place % 20), ...(call !== null && { call }) })
      if (turn !== this.turns.list) return
      let index = call === null ? -1 : list.calls.findIndex((one) => keyOf(one) === call)
      if (index === -1 && call !== null && !quiet && search === '' && shown !== 'all') return await this.read({ show: 'all', call })
      if (index === -1 && list.calls.length === 0 && list.total > 0) {
        list = await ask({ from: (Math.ceil(list.total / 20) - 1) * 20 })
        if (turn !== this.turns.list) return
      }
      index = index === -1 ? Math.max(0, Math.min((from ?? place) - list.from, list.calls.length - 1)) : index
      this.set({ list, listError: null, reading: false, at: list.from + index })
    } catch (error) {
      if (turn === this.turns.list) this.set({ listError: error, reading: false })
    }
  }

  /** Opens a call of the list, also one of another page of it. */
  async show(at: number): Promise<void> {
    this.stays = true
    const { list } = this.snapshot
    if (!list || at < 0 || at >= list.total) return
    if (at >= list.from && at < list.from + list.calls.length) return this.set({ at, error: null })
    await this.read({ at, from: at - (at % 20), quiet: true })
    this.set({ at: Math.min(at, Math.max(0, (this.snapshot.list?.total ?? 1) - 1)), error: null })
  }
  /** Opens a call by its key, wherever it is. */
  async go(key: string): Promise<void> {
    this.stays = true
    const { list } = this.snapshot
    const index = list?.calls.findIndex((one) => keyOf(one) === key) ?? -1
    if (index !== -1) return this.set({ at: list!.from + index, error: null })
    await this.read({ search: '', call: key })
  }

  // ── what the person presses ──────────────────────────────────────────────────

  /** One press at a time. Null: it did not work, and `error` says why. */
  private async press<T>(doing: Doing, send: () => Promise<T>): Promise<T | null> {
    if (this.snapshot.doing !== null) return null
    this.set({ doing, error: null })
    try {
      const said = await send()
      this.set({ doing: null })
      return said
    } catch (error) {
      this.set({ doing: null, error: { doing, error } })
      // somebody else was faster: the page shows what is there now
      if (statusOf(error) === 409) void this.again()
      throw error
    }
  }

  async estimate(calls: StudioToolTextsFor | null): Promise<void> {
    const source = this.snapshot.about?.look?.source
    const turn = ++this.turns.estimate
    if (calls === null || !source) return this.set({ estimate: null, error: null })
    this.set({ estimate: { calls, said: null }, error: null })
    try {
      const said = await this.deps.client.call('studio.toolTexts.estimate', { params: this.deps.params, body: { source, calls } })
      if (turn === this.turns.estimate) this.set({ estimate: { calls, said } })
    } catch (error) {
      if (turn === this.turns.estimate) this.set({ error: { doing: 'estimate', error } })
    }
  }

  async start(calls: StudioToolTextsFor): Promise<void> {
    const source = this.snapshot.about?.look?.source
    if (!source) return
    const body = { source, calls }
    const said = await this.press('start', () => this.once(['start', body], (idempotencyKey) => this.deps.client.call('studio.toolTexts.start', { params: this.deps.params, body }, { idempotencyKey })))
    if (!said) return
    this.stays = false
    this.awaits = true
    await this.changed(said.round)
  }
  async work(doing: StudioToolTextsWork['do']): Promise<void> {
    const { round } = this
    if (!round) return
    const said = await this.press(doing, () => this.once([doing, round.id], (idempotencyKey) => this.deps.client.call('studio.toolTexts.work', { params: { ...this.deps.params, roundId: round.id }, body: { do: doing } }, { idempotencyKey })))
    if (said) await this.changed(said.round)
  }
  /** The round is another one now: the page follows it. */
  private async changed(round: StudioToolTextsRound): Promise<void> {
    const { about } = this.snapshot
    this.turns.estimate++
    if (about?.look) this.set({ about: { ...about, look: { ...about.look, round } }, estimate: null })
    await this.look()
    await this.follow()
  }

  /** Takes one over, as it is proposed or as the person wrote it. The next one of the list is open then. */
  async take({ kind, id, revision }: StudioToolTextsCall, written?: StudioToolTextsWritten): Promise<StudioToolTextsTaken | null> {
    const source = this.snapshot.about?.look?.source
    if (!source) return null
    const body = { source, calls: [{ kind, id, revision, ...(written && { written }) }] }
    const said = await this.press('take', () => this.once(['take', body], (idempotencyKey) => this.deps.client.call('studio.toolTexts.take', { params: this.deps.params, body }, { idempotencyKey })))
    if (said) await this.decided(said.renamed[0]?.to ?? id, kind)
    return said
  }
  async takeAll(): Promise<StudioToolTextsTaken | null> {
    const [source, { round }] = [this.snapshot.about?.look?.source, this]
    if (!source || !round) return null
    const body = { source, round: round.id, open: round.open }
    const said = await this.press('take_all', () => this.once(['take_all', body], (idempotencyKey) => this.deps.client.call('studio.toolTexts.take', { params: this.deps.params, body }, { idempotencyKey })))
    if (said) {
      await this.look()
      await this.read({ show: this.snapshot.show === 'open' ? 'taken' : this.snapshot.show, quiet: false })
    }
    return said
  }
  async leave({ kind, id }: StudioToolTextsCall, leave: boolean): Promise<boolean> {
    const source = this.snapshot.about?.look?.source
    if (!source) return false
    const body = { source, calls: [{ kind, id }], leave }
    const said = await this.press('leave', () => this.deps.client.call('studio.toolTexts.leave', { params: this.deps.params, body }))
    if (said) await this.decided(id, kind)
    return said !== null
  }
  /** What was decided about leaves the list of open ones, so the next one stands in its place. In another list it stays open. */
  private async decided(id: string, kind: StudioToolTextsKey['kind']): Promise<void> {
    const { show, at } = this.snapshot
    await this.look()
    await this.read({ call: show === 'open' ? null : `${kind}/${id}`, at, quiet: true })
  }
}
