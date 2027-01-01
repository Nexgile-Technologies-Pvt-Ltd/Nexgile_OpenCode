/** EAS-4: what the list says of each file that is being added, how many are how far, and who has to do something about which. No React, so that the tests read it directly. */
import { knowledgePasswordAsked, type KnowledgeFile } from '@nexgile/platform-client'
import { activeLanguage, formatNumber } from '../../../format'
import type { SpecsProblem } from '../../specs-errors'
import { canRetry, isLocked, readingWords, reasonWords, sizeWords, stillWorking } from '../model'
import { recordingStatus } from '../recordings-model'
import { isUnsent, type AddEntry, type AddLineState } from './line'

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** How far a file is: `done`: it is read; `need`: it waits for the person; `out`: it is not added, and nobody has to do anything. */
export type Phase = 'looking' | 'waits' | 'sending' | 'reading' | 'done' | 'need' | 'out' | 'stopped'

export function phaseOf(entry: AddEntry): Phase {
  if (entry.state === 'looking' || entry.state === 'waits' || entry.state === 'sending' || entry.state === 'stopped') return entry.state
  if (entry.state === 'same') return 'out'
  if (needOf(entry)) return 'need'
  if (entry.file && stillWorking([entry.file])) return entry.isBeingRead || readingWords(entry.file) ? 'reading' : 'waits'
  return 'done'
}

// ── what a file needs ────────────────────────────────────────────────────────

/** Files of one kind are decided about together. */
export type NeedKind = 'password' | 'personal' | 'secret' | 'locked' | 'unread' | 'notSent' | 'size' | 'type' | 'empty' | 'name' | 'platform'

export interface Need {
  kind: NeedKind
  /** In the list: a few words. */
  short: Words
  /** Beside it: the reason, and what helps. */
  long: SpecsProblem
  /** Sending or reading it once more can help. */
  canTryAgain: boolean
}

const size = (bytes: number): string => sizeWords(bytes, activeLanguage())

/** Why a file waits for somebody; null: it does not. */
export function needOf(entry: AddEntry): Need | null {
  const { state, problem, refused, file } = entry
  if (state === 'refused') {
    const kind = refused?.for ?? 'platform'
    if (kind === 'platform') return { kind, short: { key: 'specs.knowledge.adding.short.platform' }, long: problem!, canTryAgain: false }
    if (kind === 'size' || kind === 'imageSize') {
      const values = { size: size(entry.size), most: size(refused!.maxBytes!) }
      return { kind: 'size', short: { key: 'specs.knowledge.adding.short.size', values }, long: { key: 'specs.knowledge.adding.why.size', values }, canTryAgain: false }
    }
    return { kind, short: { key: `specs.knowledge.adding.short.${kind}` }, long: { key: `specs.knowledge.adding.why.${kind}` }, canTryAgain: false }
  }
  if (state === 'failed') return { kind: 'notSent', short: { key: 'specs.knowledge.adding.short.notSent' }, long: problem!, canTryAgain: true }
  if (state !== 'sent' || !file) return null
  return needOfFile(file, problem)
}

function needOfFile(file: KnowledgeFile, problem: SpecsProblem | null): Need | null {
  if (file.status === 'held') return { kind: 'personal', short: { key: 'specs.knowledge.adding.short.personal' }, long: { key: 'specs.knowledge.adding.why.personal' }, canTryAgain: false }
  const why = reasonWords(file)
  if (file.status === 'refused') {
    if (file.refused?.rule === 'personal_data') return { kind: 'personal', short: { key: 'specs.knowledge.adding.short.personal' }, long: { key: 'specs.knowledge.adding.why.personalRefused' }, canTryAgain: false }
    return { kind: 'secret', short: { key: 'specs.knowledge.adding.short.secret' }, long: why ?? { key: 'specs.knowledge.errors.refusedUnknown' }, canTryAgain: canRetry(file) }
  }
  if (file.status !== 'failed') return null
  const long = problem ?? why ?? { key: 'specs.knowledge.errors.failedConvert' }
  if (isLocked(file)) {
    const kind = knowledgePasswordAsked(file) ? 'password' : 'locked'
    return { kind, short: { key: `specs.knowledge.adding.short.${kind}` }, long: kind === 'password' && file.failedReason === 'needs_password' ? { key: 'specs.knowledge.adding.why.password' } : long, canTryAgain: false }
  }
  return { kind: 'unread', short: { key: 'specs.knowledge.adding.short.unread' }, long, canTryAgain: canRetry(file) }
}

export interface NeedGroup {
  kind: NeedKind
  entries: AddEntry[]
}

/** The files that need somebody, those of a kind together: first what is here already, then what was not taken. */
const ORDER: readonly NeedKind[] = ['personal', 'password', 'secret', 'locked', 'unread', 'notSent', 'size', 'type', 'empty', 'name', 'platform']
export function needGroups(entries: readonly AddEntry[]): NeedGroup[] {
  const groups = new Map<NeedKind, AddEntry[]>()
  for (const entry of entries) {
    const need = needOf(entry)
    if (need) groups.set(need.kind, [...(groups.get(need.kind) ?? []), entry])
  }
  return ORDER.flatMap((kind) => (groups.has(kind) ? [{ kind, entries: groups.get(kind)! }] : []))
}

// ── one line of the list ─────────────────────────────────────────────────────

const NONE: ReadonlySet<number> = new Set()
/** The entries whose file is the next version by now: a later one of the list had the same name and the same folder, and other content. */
export function replacedIn(entries: readonly AddEntry[]): ReadonlySet<number> {
  const last = new Map<string, number>()
  const replaced = new Set<number>()
  for (const { id, file } of entries) {
    if (!file) continue
    const before = last.get(file.id)
    if (before !== undefined) replaced.add(before)
    last.set(file.id, id)
  }
  return replaced
}

export interface EntryState {
  phase: Phase
  words: Words
  /** What else is to be known of it: it took the place of a file that was here, or another of the list took its place. */
  also: Words | null
}
export function stateWords(entry: AddEntry, replaced: ReadonlySet<number> = NONE): EntryState {
  const phase = phaseOf(entry)
  const key = (name: string, values?: Words['values']): Words => ({ key: `specs.knowledge.adding.state.${name}`, ...(values ? { values } : {}) })
  // what is known of its file is what the next one holds: nothing of that is said of this one
  if (replaced.has(entry.id)) return { phase: 'out', words: key('replaced'), also: null }
  return { phase, words: wordsOf(entry, phase, key), also: entry.isUpdate && phase === 'done' ? key('newVersion') : null }
}
function wordsOf(entry: AddEntry, phase: Phase, key: (name: string, values?: Words['values']) => Words): Words {
  const need = needOf(entry)
  if (need) return need.short
  switch (phase) {
    case 'sending':
      return key('sending', { percent: entry.percent })
    case 'done':
      return entry.extent ? key(entry.extent.unit, { count: entry.extent.count, number: formatNumber(entry.extent.count) }) : key('ready')
    case 'out':
      return key('same')
    case 'reading':
      return recordingStatus(entry.file!) ?? readingWords(entry.file!) ?? key('reading')
    default:
      return key(phase)
  }
}

// ── all of them ──────────────────────────────────────────────────────────────

export interface AddCounts extends Record<Phase, number> {
  /** All but those that were here already. */
  all: number
  bytes: number
}
export function countsOf(entries: readonly AddEntry[]): AddCounts {
  const counts: AddCounts = { looking: 0, waits: 0, sending: 0, reading: 0, done: 0, need: 0, out: 0, stopped: 0, all: 0, bytes: 0 }
  for (const entry of entries) {
    const phase = phaseOf(entry)
    counts[phase]++
    if (phase === 'out') continue
    counts.all++
    counts.bytes += entry.size
  }
  return counts
}
/** Beside the title: how many are being added; once it is over, how many were. What was refused, or could not be sent, was not. */
export function addedOf(entries: readonly AddEntry[]): { isWorking: boolean; count: number; bytes: number } {
  const { looking, waits, sending, reading, all, bytes } = countsOf(entries)
  if (looking + waits + sending + reading > 0) return { isWorking: true, count: all, bytes }
  const arrived = entries.filter((e) => e.state === 'sent')
  return { isWorking: false, count: arrived.length, bytes: arrived.reduce((sum, e) => sum + e.size, 0) }
}

/** How far all of it is, 0 to 100: a file that is sent is half done, and one that is read, or needs somebody, is done. */
export function donePercent(entries: readonly AddEntry[]): number {
  const counted = entries.filter((e) => e.state !== 'same')
  if (counted.length === 0) return 0
  const done = counted.reduce((sum, e) => {
    const phase = phaseOf(e)
    if (phase === 'done' || phase === 'need') return sum + 100
    if (e.state === 'sent') return sum + (phase === 'reading' ? 75 : 50)
    return sum + e.percent / 2
  }, 0)
  return Math.floor(done / counted.length)
}

// ── how long it takes ────────────────────────────────────────────────────────

export interface Sample {
  at: number
  bytesLeft: number
  filesLeft: number
}
export function sampleOf(entries: readonly AddEntry[], at: number): Sample {
  let [bytesLeft, filesLeft] = [0, 0]
  for (const e of entries) {
    if (isUnsent(e.state)) bytesLeft += e.size * (1 - e.percent / 100)
    if (isUnsent(e.state) || phaseOf(e) === 'reading' || phaseOf(e) === 'waits') filesLeft++
  }
  return { at, bytesLeft, filesLeft }
}

/** So long the pace is watched before anything is said of it, and so far back it is looked at. */
export const PACE_AFTER_MS = 5_000
export const PACE_OVER_MS = 60_000

/** The milliseconds until all is read, at the pace of the last minute; null: nobody can say yet. */
export function timeLeft(samples: readonly Sample[]): number | null {
  const last = samples.at(-1)
  const first = samples.find((s) => last && last.at - s.at <= PACE_OVER_MS)
  if (!last || !first || last.at - first.at < PACE_AFTER_MS) return null
  const over = last.at - first.at
  const need = (before: number, now: number): number | null => (now <= 0 ? 0 : before > now ? (now / (before - now)) * over : null)
  const [sending, reading] = [need(first.bytesLeft, last.bytesLeft), need(first.filesLeft, last.filesLeft)]
  // one goes on while the other does: the slower one counts
  return sending === null || reading === null ? (sending ?? reading) : Math.max(sending, reading)
}

/** What the line is doing, for the heading of the list. */
export function headingOf({ entries, pause }: Pick<AddLineState, 'entries' | 'pause'>): Words {
  const counts = countsOf(entries)
  const { all: count } = counts
  const key = (name: string, now?: number): Words => ({ key: `specs.knowledge.adding.head.${name}`, values: { count, ...(now === undefined ? {} : { now }) } })
  if (count === 0) return { key: 'specs.knowledge.adding.head.none' }
  if (pause === 'stopped') return key('stopped', counts.done)
  if (counts.reading + counts.done > 0 && counts.reading + counts.waits + counts.sending + counts.looking > 0) return key('reading', counts.done + counts.reading)
  if (counts.sending + counts.waits > 0) return key(entries.some((e) => isUnsent(e.state)) ? 'sending' : 'reading', entries.filter((e) => e.state === 'sent' || (e.state === 'sending' && e.percent > 0)).length)
  if (counts.looking > 0) return key('looking')
  return counts.done === count ? key('ready') : key('some', counts.done)
}

/** How many folders stand above all of these files alike, such as the one that was chosen: a list of them need not say it in every row. */
export function sharedAbove(paths: ReadonlyArray<readonly string[]>): number {
  const [first, ...others] = paths.filter((path) => path.length > 0)
  const differs = first?.findIndex((name, i) => others.some((path) => path[i] !== name)) ?? 0
  return differs === -1 ? first!.length : differs
}
/** The folder of a file in such a list: without what stands above all of them, but its last one always. */
export const folderWords = (path: readonly string[], above: number): string => path.slice(Math.min(above, path.length - 1)).join(' / ')
