/**
 * The look through the notes of a memory (WIS-7, docs/cloud/tidy-memory.md): by hand or once a week, for a workstream and for the account memory.
 *
 * - The rules of `@nexgile/shared/memory/tidy` find, the repository says what is there, and a model may name more pairs. All of it are proposals.
 * - A note changes when a person says yes to a proposal. The only exception is a line of an index that leads to nothing, and only where somebody allowed it.
 * - A change is written down with what it takes out before the notes are written, so a program that ends in between finishes it at the next start, once; and
 *   it can be taken back for 30 days.
 */

import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  ANSWERS_OF,
  findingId,
  findProblems,
  newTidyState,
  readTidyAnswer,
  readTidyState,
  TIDY_ASK_LIMITS,
  TIDY_LIMITS,
  TIDY_SYSTEM_PROMPT,
  TidyAnswerError,
  tidyPrompts,
  usedIn,
  withAnswers,
  writeTidyState,
  type MemoryPlace,
  type Piece,
  type TidyAnswer,
  type TidyChange,
  type TidyChoices,
  type TidyFinding,
  type TidyLook,
  type TidyNote,
  type TidyPerson,
  type TidyState,
  type TidyView,
} from '@nexgile/shared/memory/tidy'
import { lookAtRepository } from './repository'

const DAY_MS = 86_400_000

export interface MemoryTidyHost {
  /** Asks the model that small questions go to; absent or null: there is none. `person`: whose use it is. */
  model?: () => ((question: { system: string; prompt: string; person: string | null; maxTokens: number; timeoutMs: number; signal: AbortSignal }) => Promise<{ text: string; costUsd: number }>) | null
  /** What a text may not hold when it goes to a model: keys. */
  clean?: (text: string) => string
  /** Whether work may still go on for this person; absent: yes. */
  may?: (personId: string) => boolean
  /** Something changed in what `view` says. */
  changed(place: MemoryPlace): void
  log?: (fields: Record<string, unknown>) => void
  now?: () => number
}

/** What a person hears who comes too late. */
export const DECIDED = 'Somebody decided this already, or the note was changed.'

export class MemoryTidy {
  private readonly looks = new Map<string, { controller: AbortController; done: Promise<void> }>()

  constructor(private readonly host: MemoryTidyHost) {}

  private now(): number {
    return this.host.now?.() ?? Date.now()
  }

  /** What is kept of this memory. A change that the program did not finish is finished first. */
  private open(place: MemoryPlace): TidyState {
    const state = readTidyState(place.statePath, this.now())
    const left = state.changes.filter(change => change.state === 'doing' || change.state === 'undoing')
    const isCut = state.look?.model === 'asking' && !this.looks.has(place.key)
    if (left.length === 0 && !isCut) return state
    for (const change of left) finish(place, change)
    if (isCut) Object.assign(state.look!, { model: 'failed', trouble: 'ended' })
    return this.write(place, state)
  }

  private write(place: MemoryPlace, state: TidyState): TidyState {
    return writeTidyState(place.statePath, state, this.now())
  }

  view(place: MemoryPlace): TidyView {
    const state = this.open(place)
    const notes = new Map(place.read().map(({ note }) => [note.id, withUse(note, state)]))
    return {
      count: notes.size,
      since: state.since,
      isLooking: this.looks.has(place.key),
      settings: state.settings,
      ...(state.look ? { look: state.look } : {}),
      findings: openOf(state, notes).map(finding => ({ ...finding, notes: finding.notes.map(id => notes.get(id)!) })),
      changes: state.changes.filter(({ state: is }) => is === 'done' || is === 'undone').map(({ id, at, by, answer, kind, out, put, undone }) => ({
        id, at, answer, kind, out: out.map(({ raw }) => plain(raw)), ...(by ? { by } : {}), ...(put ? { put: plain(put.raw) } : {}), ...(undone ? { undone } : {}),
        until: new Date(Date.parse(at) + TIDY_LIMITS.undoDays * DAY_MS).toISOString(),
      })).reverse(),
      about: Object.fromEntries([...notes.values()].flatMap(({ id, usedAt }) => {
        const { by, at, chat } = state.about[id] ?? {}
        return usedAt || by || at ? [[id, { ...(usedAt ? { usedAt } : {}), ...(by ? { by } : {}), ...(chat ? { chat } : {}), ...(at ? { writtenAt: at } : {}) }]] : []
      })),
    }
  }

  /** Begins to look. Whoever asks while it looks gets the same look. */
  look(place: MemoryPlace, by?: TidyPerson): TidyView {
    if (!this.looks.has(place.key)) {
      this.open(place)
      const controller = new AbortController()
      const done = this.run(place, by, controller.signal)
        .catch(error => this.host.log?.({ result: 'failed', error: error instanceof Error ? error.name : 'unknown' }))
        .finally(() => {
          this.looks.delete(place.key)
          this.host.changed(place)
        })
      this.looks.set(place.key, { controller, done })
      this.host.changed(place)
    }
    return this.view(place)
  }

  /** The look that goes on now has ended; for tests and for the end of the program. */
  async idle(): Promise<void> {
    await Promise.all([...this.looks.values()].map(({ done }) => done))
  }

  async stop(): Promise<void> {
    for (const { controller } of this.looks.values()) controller.abort()
    await this.idle()
  }

  private async run(place: MemoryPlace, by: TidyPerson | undefined, signal: AbortSignal): Promise<void> {
    const begun = this.now()
    const before = this.open(place)
    const read = place.read().map(({ note }) => withUse(note, before)).slice(0, TIDY_LIMITS.notes)
    const repository = await lookAtRepository(place.folder, place.beside, read)
    if (signal.aborted) return
    // Notes that somebody wrote or changed in the meantime are looked at too; what they name was not looked up
    const state = this.open(place)
    const notes = place.read().map(({ note }) => withUse(note, state)).slice(0, TIDY_LIMITS.notes)
    const found = findProblems({ notes, now: this.now(), usedSince: Date.parse(state.since), repository })
    const ask = state.settings.asksModel ? this.host.model?.() ?? null : null
    const model = !state.settings.asksModel ? 'off' as const : ask ? 'asking' as const : 'none' as const
    state.findings = found.filter(({ id }) => !state.kept[id])
    state.look = { at: new Date(this.now()).toISOString(), ...(by ? { by } : {}), notes: notes.length, isRepository: repository.isRepository, model }
    if (state.settings.removesDeadLines) this.withoutDeadLines(place, state)
    this.write(place, state)
    this.host.changed(place)
    if (ask) await this.askModel(place, ask, by ?? null, signal)
    this.host.log?.({ result: 'looked', notes: notes.length, findings: state.findings.length, ms: this.now() - begun })
  }

  /** What the settings allow without a yes: lines of an index that lead to nothing. */
  private withoutDeadLines(place: MemoryPlace, state: TidyState): void {
    for (const finding of state.findings.filter(({ kind }) => kind === 'dead_line')) this.change(place, state, finding, finding.text ? 'correct' : 'delete', finding.text ?? '')
  }

  private async askModel(place: MemoryPlace, ask: NonNullable<ReturnType<NonNullable<MemoryTidyHost['model']>>>, by: TidyPerson | null, signal: AbortSignal): Promise<void> {
    const first = this.open(place)
    const isTaken = new Set(first.findings.filter(({ kind }) => kind !== 'unused').flatMap(({ notes }) => notes))
    const prompts = tidyPrompts(place.read().map(({ note }) => note).filter(({ id }) => !isTaken.has(id)), this.host.clean)
    const said: TidyFinding[] = []
    const answers: TidyState['answers'] = []
    let usd = 0
    let trouble: TidyLook['trouble']
    for (const { prompt, notes } of prompts) {
      const of = createHash('sha1').update(prompt).digest('hex')
      const known = first.answers.find(answer => answer.of === of)
      try {
        if (notes.length < 2) continue
        if (!known) {
          const answer = await ask({ system: TIDY_SYSTEM_PROMPT, prompt, person: by?.id ?? null, maxTokens: TIDY_ASK_LIMITS.answerTokens, timeoutMs: TIDY_ASK_LIMITS.timeoutMs, signal })
          usd += answer.costUsd
          answers.push({ of, found: readTidyAnswer(answer.text, notes) })
        } else answers.push(known)
        said.push(...answers.at(-1)!.found)
      } catch (error) {
        trouble = troubleOf(error)
        break
      }
    }
    if (signal.aborted) return
    const state = this.open(place)
    const there = new Set(place.read().map(({ note }) => note.id))
    // What somebody decided while the model was asked stays decided
    state.findings = withAnswers(state.findings, said.filter(({ id, notes }) => !state.kept[id] && notes.every(note => there.has(note))))
    state.answers = answers
    if (state.look) Object.assign(state.look, { model: trouble ? 'failed' : 'asked', ...(trouble ? { trouble } : {}), ...(usd ? { usd } : {}) })
    this.write(place, state)
  }

  /** A person says yes to a proposal, says it in their own words, or wants to keep it as it is. */
  answer(place: MemoryPlace, findingId: string, answer: TidyAnswer, text: string | undefined, by?: TidyPerson): TidyView {
    const state = this.open(place)
    const notes = new Set(place.read().map(({ note }) => note.id))
    const finding = state.findings.find(({ id }) => id === findingId)
    if (!finding || state.kept[findingId] || !finding.notes.every(id => notes.has(id))) throw new Error(DECIDED)
    if (!ANSWERS_OF[finding.kind].includes(answer)) throw new Error('This cannot be done with these notes.')
    if (answer === 'keep') {
      state.kept[findingId] = { at: new Date(this.now()).toISOString(), ...(by ? { by } : {}) }
      state.findings = state.findings.filter(({ id }) => id !== findingId)
      this.write(place, state)
    } else {
      const words = answer === 'join' || answer === 'correct' ? (text ?? finding.text ?? '').trim() : ''
      if ((answer === 'join' || answer === 'correct') && !words && finding.kind !== 'dead_line') throw new Error('Write what the note should say.')
      this.change(place, state, finding, answer, words, by)
    }
    this.host.changed(place)
    return this.view(place)
  }

  private change(place: MemoryPlace, state: TidyState, finding: TidyFinding, answer: TidyAnswer, words: string, by?: TidyPerson): void {
    const read = place.read()
    const pieces = finding.notes.flatMap(id => read.filter(({ note }) => note.id === id))
    const out = (answer === 'keep_newer' ? pieces.slice(0, -1) : pieces).map(({ raw, at }): Piece & { many: number } => ({ raw, at, many: read.filter(one => one.raw === raw).length }))
    const put = words ? { raw: place.written(words, this.now(), pieces), at: Math.min(...out.map(({ at }) => at)) } : undefined
    const change: TidyChange = { id: randomUUID(), at: new Date(this.now()).toISOString(), answer, kind: finding.kind, out, state: 'doing', ...(put ? { put } : {}), ...(by ? { by } : {}) }
    state.changes.push(change)
    state.findings = state.findings.filter(({ id }) => id !== finding.id)
    this.write(place, state)
    finish(place, change)
    if (put && by) {
      const written = place.read().find(({ raw }) => raw === put.raw)
      if (written) state.about[written.note.id] = { by, at: this.now() }
    }
    this.write(place, state)
  }

  /** The notes as they were before this change; what came since then stays. */
  undo(place: MemoryPlace, changeId: string, by?: TidyPerson): TidyView {
    const state = this.open(place)
    const change = state.changes.find(({ id }) => id === changeId)
    if (!change) throw new Error('This can no longer be taken back.')
    if (change.state !== 'done') throw new Error('Somebody took this back already.')
    if (this.now() - Date.parse(change.at) >= TIDY_LIMITS.undoDays * DAY_MS) throw new Error('This can no longer be taken back.')
    if (change.put && !place.read().some(({ raw }) => raw === change.put!.raw)) throw new Error('The note was changed since then. Change it on the page of the memory.')
    change.state = 'undoing'
    change.undone = { at: new Date(this.now()).toISOString(), ...(by ? { by } : {}) }
    this.write(place, state)
    finish(place, change)
    // What goes without a yes would go again at the next look
    if (change.kind === 'dead_line') {
      const back = place.read().filter(({ raw }) => change.out.some(one => one.raw === raw))
      for (const { note } of back) state.kept[findingId('dead_line', [note.id])] = change.undone
    }
    this.write(place, state)
    this.host.changed(place)
    return this.view(place)
  }

  set(place: MemoryPlace, settings: TidyChoices, by?: TidyPerson): TidyView {
    const state = this.open(place)
    Object.assign(state.settings, settings)
    if (settings.isWeekly && by) state.settings.weeklyFor = by
    if (settings.isWeekly === false) delete state.settings.weeklyFor
    this.write(place, state)
    this.host.changed(place)
    return this.view(place)
  }

  /** The weekly look of these memories, one after the other: what was missed while the program was off is one look, not many. */
  async weekly(places: readonly MemoryPlace[]): Promise<void> {
    for (const place of places) {
      try {
        const { settings, look } = this.open(place)
        if (!settings.isWeekly || (look && this.now() - Date.parse(look.at) < TIDY_LIMITS.everyDays * DAY_MS)) continue
        const { weeklyFor } = settings
        // Whoever turned it on may no longer work here: then it waits until somebody else turns it on
        if (weeklyFor?.id && this.host.may && !this.host.may(weeklyFor.id)) continue
        this.look(place, weeklyFor)
        await this.looks.get(place.key)?.done
      } catch (error) {
        this.host.log?.({ result: 'weekly_failed', error: error instanceof Error ? error.name : 'unknown' })
      }
    }
  }

  /**
   * A turn of a chat ended: writes down which notes it worked with, from what it said and did. The account memory keeps no days and no names, so a note that is
   * new there after a turn that wrote (`hasWritten`) is that chat's.
   */
  used(place: MemoryPlace, said: string, { chat = '', hasWritten = false }: { chat?: string; hasWritten?: boolean } = {}): void {
    const notes = place.read().map(({ note }) => note)
    const keepsNoDays = place.key === 'account'
    const ids = usedIn(notes, said)
    if (ids.length === 0 && !keepsNoDays) return
    const state = this.open(place)
    const today = new Date(this.now()).toISOString().slice(0, 10)
    const fresh = ids.filter(id => state.about[id]?.used !== today)
    const added = keepsNoDays ? notes.filter(({ id }) => !state.about[id]) : []
    if (fresh.length === 0 && added.length === 0 && (!keepsNoDays || state.isListed)) return
    for (const { id } of added) state.about[id] = state.isListed && hasWritten ? { at: this.now(), chat } : {}
    for (const id of fresh) state.about[id] = { ...state.about[id], used: today }
    if (keepsNoDays) state.isListed = true
    this.withoutGone(state, notes)
    this.write(place, state)
  }

  /** A person wrote this note on the page of the memory. */
  wrote(place: MemoryPlace, id: string, by: TidyPerson): void {
    const state = this.open(place)
    state.about[id] = { by, at: this.now() }
    this.withoutGone(state, place.read().map(({ note }) => note))
    this.write(place, state)
    this.host.changed(place)
  }

  /** The memory was emptied: nothing of its notes stays, also not what could be taken back. The settings do. */
  emptied(place: MemoryPlace): void {
    if (!existsSync(place.statePath)) return
    const next = newTidyState(this.now())
    try {
      next.settings = readTidyState(place.statePath, this.now()).settings
    } catch {
      // It cannot be read, and what it held of the notes goes too
    }
    this.write(place, next)
    this.host.changed(place)
  }

  private withoutGone(state: TidyState, notes: readonly TidyNote[]): void {
    const there = new Set(notes.map(({ id }) => id))
    state.about = Object.fromEntries(Object.entries(state.about).filter(([id]) => there.has(id)))
  }
}

const withUse = (note: TidyNote, state: TidyState): TidyNote => {
  const { used, at, chat } = state.about[note.id] ?? {}
  return { ...note, ...(used ? { usedAt: Date.parse(used) } : {}), ...(at && !note.writtenAt ? { writtenAt: at } : {}), ...(chat && !note.writer ? { writer: chat } : {}) }
}

/** What still waits for an answer: a finding whose notes were changed or deleted in another way is over. */
const openOf = (state: TidyState, notes: ReadonlyMap<string, TidyNote>): TidyFinding[] => state.findings.filter(({ id, notes: named }) => !state.kept[id] && named.every(note => notes.has(note)))

/** A note without its heading and its dash, as the page shows it. */
const plain = (raw: string): string => (raw.startsWith('## ') ? raw.replace(/^## [^\n]*\n*/, '').trim() || raw.slice(3).trim() : raw.includes('\n') ? raw : raw.replace(/^[-*•]\s+/, ''))

/** Brings the notes to where the change wants them. The notes are written in one step, so they follow it either not at all or as a whole. */
function finish(place: MemoryPlace, change: TidyChange): void {
  const isBack = change.state === 'undoing'
  const count = (raw: string) => place.read().filter(one => one.raw === raw).length
  const [out, put] = isBack ? [change.put ? [change.put] : [], change.out] : [change.out, change.put ? [change.put] : []]
  const isDone = isBack
    ? out.every(({ raw }) => count(raw) === 0) && put.every(({ raw, many = 1 }) => count(raw) >= many)
    : put.every(({ raw }) => count(raw) > 0) && out.every(({ raw, many = 1 }) => count(raw) <= many - out.filter(one => one.raw === raw).length)
  if (!isDone) place.change(out, put)
  change.state = isBack ? 'undone' : 'done'
}

function troubleOf(error: unknown): NonNullable<TidyLook['trouble']> {
  if (error instanceof TidyAnswerError) return 'shape'
  const said = error instanceof Error ? error.message : ''
  if (/\bis used up\b/.test(said)) return 'budget'
  if (/429|rate.?limit|overloaded|too many/i.test(said)) return 'busy'
  return /time.?out|timed out|abort/i.test(said) ? 'slow' : 'away'
}
