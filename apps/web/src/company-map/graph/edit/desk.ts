/**
 * What somebody has changed in the graph and not saved (GRF-2, docs/cloud/company-map-graph.md): their steps over the texts that they had in front of them. All of it stays in the browser, for
 * this person in this organisation, until the map has answered that it is saved: after a reload, a lost line or a new sign-in it is there again.
 *
 * A save is one request with one key. When nobody knows what became of it, the same request goes out with the same key before anything else does, so that nothing is saved twice.
 */
import type { CompanyMapGraphSave, CompanyMapGraphSaved, CompanyMapGraphText, CompanyMapLinkTried, CompanyMapLinkTry } from '@nexgile/platform-client'
import { COMPANY_MAP_GRAPH_LIMITS as L, CompanyMapGraphSave as SaveBody, createIdempotencyKey } from '@nexgile/platform-client'
import { freeId, sharedIds } from '@nexgile/agent-ontology/entry'
import {
  afterSave, around, type Change, done, idIn, inForce, isFull, isWork, keyOf, kindOf, mapAfter, type MapText, type MapTexts, type Net, netOf, NO_WORK, redo, sentOf, type Step, isSameText, takenBack, undo, withIds, type Work,
} from '@nexgile/agent-ontology/edit'
import { codeOf, reasonOf, statusOf } from '../../../shell/errors'
import { conflictOf } from '../../../studio/ontology/map-words'
import { isGroup, isKeptUnsent, isText, unsentOf } from '../../../studio/unsent'

export interface EditCalls {
  /** Names the map in what the browser keeps. */
  readonly name: string
  texts(keys: readonly string[], signal?: AbortSignal): Promise<readonly CompanyMapGraphText[]>
  tryLink(body: CompanyMapLinkTry, signal?: AbortSignal): Promise<CompanyMapLinkTried>
  save(body: CompanyMapGraphSave, idempotencyKey: string): Promise<CompanyMapGraphSaved>
}
/** An entry as the map had it when the person looked at it. */
export interface Based extends Pick<CompanyMapGraphText, 'revision' | 'state' | 'counts' | 'more'> { text: MapText }
/** `steps`: those that were in force, by their ids. */
interface Sending { key: string; body: CompanyMapGraphSave; steps: string[] }
/** An entry as it is now, for the picture. */
export interface Lag { key: string; after: MapText | null; state: Based['state'] }
interface Kept { base: readonly Based[]; work: Work; note: string; sending: Sending | null }

/** `key`: null when it is about all of them. */
export interface Wrong { key: string | null; message: string }
/** What became of a save. `names`: what its entries are called. */
export interface Outcome { saved: CompanyMapGraphSaved; names: ReadonlyMap<string, string>; outs: ReadonlySet<string> }
/**
 * `approved`: somebody approved these meanwhile, and they say what they said. `named`: these name something that goes out, and are new since. `taken`: somebody else has made one with the same id,
 * and the one of this person got another. `there`: the map says all of it already, so nothing is left to save. `moved`: something else about them is new. `changed`: see `clashes`.
 */
export type Meanwhile = { is: 'approved' | 'named' | 'taken' | 'there' | 'moved' | 'changed'; keys: readonly string[] }

export interface DeskState {
  /** What is known of the map, and the same after all steps. */
  base: MapTexts
  now: MapTexts
  work: Work
  /** What all steps come to. */
  nets: readonly Net[]
  note: string
  /** What somebody else has changed meanwhile, as it is now. Null: it is not in the map any more. */
  clashes: ReadonlyMap<string, Based | null>
  meanwhile: Meanwhile | null
  /** `long`: the map still works on the first try, or nobody has answered yet. */
  saving: 'now' | 'long' | null
  /** Why the last save did not come to an end, and what was wrong with which entry. */
  problem: unknown
  wrong: readonly Wrong[]
  outcome: Outcome | null
  /** What was saved, until the picture has read the map again. */
  lag: readonly Lag[]
  /** This browser keeps nothing: a reload would lose it. */
  isLoose: boolean
}

const SOME = L.textsOf
/** The service holds a request that was cut for a minute, and then lets the next one do it. */
const STILL_MS = 100_000
const NOT_NOW = 'idempotency_in_progress'
/** The map has not said no. So it may have saved it, and only the answer is lost; or the sign-in has ended, and it goes on after the next one. */
const isOpen = (error: unknown): boolean => { const status = statusOf(error); return codeOf(error) !== 'validation_failed' && (status === undefined || status === 0 || status === 401 || status === 408 || status >= 500 || reasonOf(error) === NOT_NOW) }
/** Whoever asks is sent back at the door (the map is off for them, or they ask too often), and hears nothing about what was sent before. */
const isAtTheDoor = (error: unknown): boolean => [403, 429].includes(statusOf(error) ?? 0)

const isBased = (kept: unknown): kept is Based => isGroup(kept) && typeof kept.revision === 'number' && isText(kept.state) && typeof kept.counts === 'boolean' && typeof kept.more === 'boolean' && isWork({ steps: [{ id: '', what: { do: '' }, put: [kept.text], out: [] }], at: 0 })
const isSending = (kept: unknown): kept is Sending => isGroup(kept) && isText(kept.key) && Array.isArray(kept.steps) && kept.steps.every(isText) && SaveBody.safeParse(kept.body).success
const isKept = (kept: unknown): kept is Kept => isGroup(kept) && Array.isArray(kept.base) && kept.base.every(isBased) && isWork(kept.work) && isText(kept.note)

/** The map names the place of an entry in the list that was sent: `body.entries.3.content.formula`. */
function wrongIn(error: unknown, body: CompanyMapGraphSave | null): Wrong[] {
  const { details } = (error ?? {}) as { details?: unknown }
  return (Array.isArray(details) ? (details as unknown[]) : []).flatMap((one): Wrong[] => {
    const { path, message } = isGroup(one) ? one : { path: null, message: null }
    if (!isText(message)) return []
    const line = body?.entries[Number(/^body\.entries\.(\d+)/.exec(isText(path) ? path : '')?.[1] ?? -1)]
    return [{ key: line ? `${line.kind}/${line.id}` : null, message }]
  })
}
const textOf = ({ kind, id, content, area, sources }: CompanyMapGraphText): MapText => ({ kind, id, content, area, sources })
const keysIn = (steps: readonly Change[]): Set<string> => new Set(steps.flatMap(({ put, out }) => [...put.map(keyOf), ...out]))
const inParts = (keys: readonly string[]): string[][] => Array.from({ length: Math.ceil(keys.length / SOME) }, (_, at) => keys.slice(at * SOME, (at + 1) * SOME))

export class Desk {
  private known: Map<string, Based>
  private sending: Sending | null
  /** What the map has said no to. */
  private last: CompanyMapGraphSave | null = null
  private snapshot: DeskState
  private readonly listeners = new Set<() => void>()
  private readonly place: string

  /** `onSaved`: reads the picture again. `wait`: for the tests. */
  constructor(private readonly calls: EditCalls, private readonly onSaved: (keys: readonly string[]) => Promise<void>, private readonly wait = (ms: number): Promise<void> => new Promise((go) => { setTimeout(go, ms) })) {
    this.place = `map.${calls.name}.graph`
    const kept = unsentOf(this.place, isKept)
    this.known = new Map((kept?.base ?? []).map((one) => [keyOf(one.text), one]))
    this.sending = isSending(kept?.sending) ? kept.sending : null
    const empty = { base: new Map(), now: new Map(), nets: [], clashes: new Map(), meanwhile: null, saving: null, problem: null, wrong: [], outcome: null, lag: [], isLoose: false }
    this.snapshot = this.derived({ ...empty, work: kept?.work ?? NO_WORK, note: kept?.note ?? '' })
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  readonly getSnapshot = (): DeskState => this.snapshot

  private texts = (): MapTexts => new Map([...this.known].map(([key, { text }]) => [key, text]))
  private derived(state: DeskState): DeskState {
    const base = this.texts()
    return { ...state, base, now: mapAfter(base, state.work), nets: netOf(base, state.work) }
  }
  private set(change: Partial<Omit<DeskState, 'base' | 'now' | 'nets' | 'isLoose'>>): void {
    const next = this.derived({ ...this.snapshot, ...change })
    const { work, note } = next
    const touched = keysIn(work.steps)
    const isEmpty = work.steps.length === 0 && note === '' && this.sending === null
    const isThere = isKeptUnsent(this.place, isEmpty ? null : ({ base: [...this.known].flatMap(([key, one]) => (touched.has(key) ? [one] : [])), work, note, sending: this.sending } satisfies Kept))
    this.snapshot = { ...next, isLoose: !isEmpty && !isThere }
    for (const listener of [...this.listeners]) listener()
  }

  /** What is known of an entry as the map has it. */
  of = (key: string): Based | undefined => this.known.get(key)
  /** Of the entries that a step writes: those of which the person does not see everything, so that they cannot change them. */
  closedIn = (change: Change): string[] => [...keysIn([change])].filter((key) => this.known.get(key)?.more)

  // --- Reading ------------------------------------------------------------------------------------------------------------------------------------

  /** Reads what these entries say, and everything that hangs on them. */
  async read(keys: readonly string[], signal?: AbortSignal): Promise<void> {
    const { now } = this.snapshot
    // what somebody has only just made is not in the map, but what it names is
    const isMade = (key: string): boolean => now.has(key) && !this.known.has(key)
    const asked = [...new Set(keys.flatMap((key) => (isMade(key) ? [...around(now, [key])].filter((one) => !isMade(one)) : [key])))]
    if (asked.length === 0) return
    const found = (await Promise.all(inParts(asked).map((some) => this.calls.texts(some, signal)))).flat()
    signal?.throwIfAborted()
    const { approved } = this.take(found, asked)
    // the page can hear of it before the person presses Save, and the map then takes what they send: so it is said here too
    if (approved.length > 0 && this.snapshot.meanwhile === null && this.snapshot.saving === null) this.set({ meanwhile: { is: 'approved', keys: approved } })
  }
  /** Looks whether somebody else has changed what this person has changed too. */
  async look(signal?: AbortSignal): Promise<void> {
    const keys = [...keysIn(this.snapshot.work.steps)].filter((key) => this.known.has(key))
    if (keys.length > 0 && this.snapshot.saving === null) await this.read(keys, signal)
  }

  /** Gives back those that are only approved since, and those of this person's own that had to get another id. */
  private take(found: readonly CompanyMapGraphText[], asked: readonly string[]): { approved: string[]; taken: string[] } {
    let { work } = this.snapshot
    const { nets, meanwhile } = this.snapshot
    const touched = keysIn(work.steps)
    const there = new Map(found.map((one): [string, Based] => { const { revision, state, counts, more } = one; return [keyOf(one), { text: textOf(one), revision, state, counts, more }] }))
    // somebody else has made an entry with the id that this person gave a new one of theirs; when it says the same, it is this one
    const made = mapAfter(this.texts(), work)
    const taken = [...there].flatMap(([key, { text }]) => (touched.has(key) && !this.known.has(key) && !isSameText(made.get(key), text) ? [key] : []))
    if (taken.length > 0) work = this.withNewIds(work, taken, [...there.keys()])
    const clashes = new Map(this.snapshot.clashes)
    const approved: string[] = []
    const mine = mapAfter(this.texts(), work)
    for (const [key, one] of there) {
      const before = this.known.get(key)
      if (!touched.has(key) || !before || before.revision === one.revision) { clashes.delete(key); this.known.set(key, one); continue }
      if (isSameText(before.text, one.text) || isSameText(mine.get(key), one.text)) {
        if (one.state === 'approved' && before.state !== 'approved') approved.push(key)
        clashes.delete(key)
        this.known.set(key, one)
      } else clashes.set(key, one)
    }
    for (const key of around(this.texts(), asked)) {
      if (there.has(key)) continue
      if (!touched.has(key)) this.known.delete(key)
      else if (asked.includes(key)) clashes.set(key, null)
    }
    const isThere = nets.length > 0 && clashes.size === 0 && netOf(this.texts(), work).length === 0
    this.set({ work: isThere ? afterSave(this.texts(), work, inForce(work).map(({ id }) => id), this.texts(), new Map()) : work, clashes, meanwhile: isThere ? { is: 'there', keys: nets.map(({ key }) => key) } : meanwhile })
    return { approved, taken }
  }
  private withNewIds(work: Work, taken: readonly string[], more: readonly string[]): Work {
    const used = new Set([...this.known.keys(), ...keysIn(work.steps), ...more])
    const ids = new Map<string, string>()
    for (const key of taken) {
      const kind = kindOf(key)
      const id = freeId(idIn(key), new Set([...used].filter((one) => sharedIds(kind).includes(kindOf(one))).map(idIn)))
      used.add(`${kind}/${id}`)
      ids.set(key, id)
    }
    const named = (key: string): string => (ids.has(key) ? `${kindOf(key)}/${ids.get(key)}` : key)
    return { ...work, steps: work.steps.map((step) => ({ ...step, put: step.put.map((text) => ({ ...text, id: idIn(named(keyOf(text))), content: withIds(text, ids) })), out: step.out.map(named) })) }
  }

  // --- The steps ------------------------------------------------------------------------------------------------------------------------------------

  /** False: there are too many steps, or a save is on its way. */
  step(make: (map: MapTexts, id: string) => Step): boolean {
    const { now, work, saving } = this.snapshot
    if (saving !== null || isFull(work)) return false
    this.set({ work: done(work, make(now, crypto.randomUUID())), outcome: null, problem: null, meanwhile: null })
    return true
  }
  undo = (): void => this.move(undo)
  redo = (): void => this.move(redo)
  /** All of them, and each can come back. */
  undoAll = (): void => this.move((work) => (work.at === 0 ? work : { ...work, at: 0 }))
  private move(way: (work: Work) => Work): void {
    if (this.snapshot.saving !== null) return
    const work = way(this.snapshot.work)
    if (work !== this.snapshot.work) this.set({ work, outcome: null, problem: null, meanwhile: null, clashes: this.clashesOf(work) })
  }
  /** Of what nobody changes any more there is nothing to decide. */
  private clashesOf(work: Work): ReadonlyMap<string, Based | null> {
    const keys = keysIn(work.steps)
    const left = new Map<string, Based | null>()
    for (const [key, one] of this.snapshot.clashes) {
      if (keys.has(key)) left.set(key, one)
      else if (one) this.known.set(key, one)
      else this.known.delete(key)
    }
    return left
  }
  /** Everything goes, and nothing of it was ever seen by anybody else. */
  forget = (): void => {
    if (this.snapshot.saving !== null) return
    this.sending = null
    this.set({ work: NO_WORK, note: '', outcome: null, problem: null, meanwhile: null, clashes: new Map() })
  }
  say = (note: string): void => this.set({ note })
  /** What was said about the last save has been read. */
  dismiss = (): void => this.set({ outcome: null, meanwhile: null })

  /** Somebody else has changed it too. `mine`: what this person wrote is written over it. `theirs`: the steps of this person go that wrote it, and what was built on them. */
  decide(key: string, whose: 'mine' | 'theirs'): readonly Step[] {
    const clash = this.snapshot.clashes.get(key)
    if (clash === undefined || this.snapshot.saving !== null) return []
    const { work, gone } = whose === 'theirs' ? takenBack(this.snapshot.base, this.snapshot.work, key) : { work: this.snapshot.work, gone: [] }
    if (clash) this.known.set(key, clash)
    else this.known.delete(key)
    const clashes = new Map(this.snapshot.clashes)
    clashes.delete(key)
    this.set({ work, clashes: new Map([...clashes].filter(([one]) => keysIn(work.steps).has(one))), problem: null, meanwhile: null })
    return gone
  }

  /** The picture has read the map since the last save. */
  caughtUp = (): void => { if (this.snapshot.lag.length > 0) this.set({ lag: [] }) }

  // --- Saving ---------------------------------------------------------------------------------------------------------------------------------------

  /** What was sent before the page was loaded again, or before the line was lost: whoever pressed Save wanted it. What they have taken back since is not sent by itself. */
  goOn = (): void => {
    if (this.sending === null || this.snapshot.saving !== null) return
    const left = new Set(inForce(this.snapshot.work).map(({ id }) => id))
    if (this.sending.steps.every((id) => left.has(id))) void this.run(false, true)
  }
  /** `approve`: what this person may approve counts at once. */
  save = (approve: boolean): Promise<void> => this.run(approve, false)

  private async run(approve: boolean, isOnlyBefore: boolean): Promise<void> {
    if (this.snapshot.saving !== null) return
    this.set({ saving: 'now', problem: null, wrong: [], outcome: null, meanwhile: null })
    try {
      let outcome: Outcome | null = null
      if (this.sending !== null) {
        const before = this.sending
        const isSame = JSON.stringify(before.body) === JSON.stringify(this.body(approve))
        // the map says no to what was sent then, and that is no answer to what is there now
        outcome = await this.send(before, true).catch((error: unknown) => { if (isOpen(error) || isAtTheDoor(error) || isSame || isOnlyBefore) throw error; return null })
      }
      const body = this.body(approve)
      if (body !== null && !isOnlyBefore) outcome = await this.send({ key: createIdempotencyKey(), body, steps: inForce(this.snapshot.work).map(({ id }) => id) })
      this.set({ saving: null, outcome })
      // the picture is read again; until it is there, what was saved stays over it
      await this.onSaved(outcome?.saved.entries.map(({ kind, id }) => `${kind}/${id}`) ?? []).then(this.caughtUp, () => undefined)
    } catch (error) {
      await this.refused(error)
    }
  }
  private body(approve: boolean): CompanyMapGraphSave | null {
    const { nets, note } = this.snapshot
    if (nets.length === 0) return null
    return { entries: sentOf(nets, (key) => this.known.get(key)?.revision ?? 1) as CompanyMapGraphSave['entries'], approve, note: note.trim() }
  }

  private async send(what: Sending, isAgain = false): Promise<Outcome> {
    this.sending = what
    this.set({ saving: 'now' })
    const until = Date.now() + STILL_MS
    for (;;) {
      try {
        return this.arrived(await this.calls.save(what.body, what.key), what)
      } catch (error) {
        if (reasonOf(error) === NOT_NOW && Date.now() < until) {
          this.set({ saving: 'long' })
          await this.wait(3_000)
          continue
        }
        if (!isOpen(error) && !(isAgain && isAtTheDoor(error))) { this.last = what.body; this.sending = null }
        throw error
      }
    }
  }
  private arrived(saved: CompanyMapGraphSaved, { body, steps }: Sending): Outcome {
    const { base, work } = this.snapshot
    const ids = new Map(saved.entries.flatMap(({ kind, id, was }) => (was === null ? [] : [[`${kind}/${was}`, id] as const])))
    const answers = new Map(saved.entries.map((one) => [`${one.kind}/${one.was ?? one.id}`, one]))
    const names = new Map<string, string>()
    const outs = new Set<string>()
    const lag: Lag[] = []
    for (const line of body.entries) {
      const key = `${line.kind}/${line.id}`
      const answer = answers.get(key)
      const [now, before] = [`${line.kind}/${answer?.id ?? line.id}`, this.known.get(key)]
      const title = line.do === 'take_out' ? before?.text.content.title : line.content.title
      names.set(now, typeof title === 'string' && title !== '' ? title : line.id)
      if (!answer) continue
      if (line.do === 'take_out') {
        outs.add(now)
        if (answer.became === 'leaving' && before) this.known.set(key, { ...before, revision: answer.revision })
        else this.known.delete(key)
        if (answer.became !== 'leaving') lag.push({ key: now, after: null, state: 'removed' })
        continue
      }
      const text: MapText = { kind: line.kind, id: answer.id, content: withIds(line, ids), area: line.do === 'make' ? (line.area ?? null) : (before?.text.area ?? null), sources: before?.text.sources ?? [] }
      const state = answer.became === 'counts' ? 'approved' : answer.became === 'same' && before ? before.state : 'draft'
      this.known.set(now, { text, revision: answer.revision, state, counts: answer.became === 'counts' || before?.counts === true, more: false })
      lag.push({ key: now, after: text, state })
    }
    const left = afterSave(base, work, steps, this.texts(), ids)
    const touched = keysIn(left.steps)
    for (const key of [...this.known.keys()]) if (!touched.has(key)) this.known.delete(key)
    this.sending = null
    this.set({ work: left, note: '', clashes: new Map(), lag })
    return { saved, names, outs }
  }

  /** The map has saved nothing. When somebody else was there first, both texts are read, so that the person can look at them. */
  private async refused(error: unknown): Promise<void> {
    const conflict = conflictOf(error)
    const others = conflict?.reason === 'some' ? (conflict.entries ?? []) : []
    if (others.length === 0) return this.set({ saving: null, problem: error, wrong: wrongIn(error, this.last) })
    const keys = others.map(({ kind, id }) => `${kind}/${id}`)
    const touched = [...keysIn(this.snapshot.work.steps)].filter((key) => this.known.has(key))
    try {
      const asked = [...new Set([...keys, ...touched])]
      const found = (await Promise.all(inParts(asked).map((some) => this.calls.texts(some)))).flat()
      const { approved, taken } = this.take(found, asked)
      const named = others.flatMap(({ reason }, at) => (reason === 'named' ? [keys[at]!] : []))
      const { clashes, work } = this.snapshot
      if (work.steps.length === 0) return this.set({ saving: null, problem: null })
      const all: Meanwhile[] = [{ is: 'changed', keys: [...clashes.keys()] }, { is: 'named', keys: named }, { is: 'taken', keys: taken }, { is: 'approved', keys: approved }]
      const is = all.find((one) => one.keys.length > 0) ?? (others.some(({ reason }) => reason === 'changed' || reason === 'taken') ? { is: 'moved' as const, keys } : null)
      this.set({ saving: null, meanwhile: is, problem: is === null ? error : null })
    } catch {
      this.set({ saving: null, problem: error })
    }
  }
}
