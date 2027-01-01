/**
 * What becomes of the facts that a model has found in a case (#2081): one that stands there already is not kept twice, one that speaks against an
 * entry asks a person, and the others wait for a person or, when the package says so, are kept at once. What an agent may not remember is not
 * proposed either: hidden values, a case that looks like a hidden order, and what was read with the own access of a person.
 */
import { heldHarms } from '../content-checks/harm/held.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import { signsIn } from '../content-checks/signs.ts'
import { startOfDay } from '../ledger/index.ts'
import { spelled } from '../ledger/key.ts'
import {
  addMemoryProposal, type AreaTx, findMemoryEntryOfCall, holdMemory, isRunMarked, listMemoryEntries, type MemoryEntryRow, type MemoryEntryVersion, type MemoryOwner, memoryProposalsOf, NO_ORIGIN, readMemoryProposals, restsOnPerson,
} from '../store/index.ts'
import { callsOf, type MemoryDid, noteCalls } from './calls.ts'
import { speakAgainst, whyNotTheSame } from './facts.ts'
import { mayHave } from './kinds.ts'
import { type AgentMemoryOptions, entryOf, hasObjected, isClosed, kindOf, type MemoryEntry, type MemoryPlace, MOST_ENTRIES, newMemoryId, ofAgent, openEntries, type OwnerFinder, writeEntry } from './memory.ts'

/** So long a proposal waits for an answer. */
export const PROPOSAL_WAITS_MS = 30 * 86_400_000
/** So many wait in one memory at most: a person who gets more does not read them. */
export const MOST_WAITING = 20

/** What the model has seen, and the reads of the package that use the own access of a person. */
interface WhatWasSeen {
  observationIds: readonly string[]
  personalReads: readonly string[]
  /** The step whose agent this is, which need not be over yet. */
  during?: string
}

/** Why nothing of a case may be proposed. */
export type NoProposals = 'marked' | 'of_a_person' | 'classed'

export interface KnownBefore {
  /** Null: something may be proposed. */
  without: NoProposals | null
  /** What stands there, the newest first. */
  entries: MemoryEntry[]
  /** What waits for an answer. */
  waiting: Array<{ id: string; text: string }>
  /** What an entry of this agent can be. Without it: in this area entries have no kinds. */
  kinds?: readonly string[]
}

/** A fact with its sentence, as a program has found it in the case. */
export interface FoundFact {
  /** Which of the things that the package wants to keep it is. */
  kind: string
  /** Which of the kinds of the area it is, as the model says. */
  sort?: string | null
  text: string
  sentence: string
  place: string
  /** The last day on which it holds. */
  until: string | null
  /** Says the model: this entry, or this proposal, says the same, or something else. */
  same: number | string | null
  against: number | null
  /** A person has to say yes. */
  asks: boolean
}

export interface ProposeFacts extends WhatWasSeen {
  facts: readonly FoundFact[]
  keepMs: number
  timeZone: string
  requestKey: string
}

export type ProposedAs =
  | { as: 'waits'; proposal: string; against: string | null }
  | { as: 'kept'; entry: string }
  /** An entry says it already. */
  | { as: 'known'; entry: string }
  /** A proposal says it already. */
  | { as: 'waited'; proposal: string }
  /** `over`: the day is past until which it holds. `said_no`: somebody has said no to this sentence. */
  | { as: 'left_out'; why: 'hidden' | 'harmful' | 'marked' | 'of_a_person' | 'classed' | 'over' | 'said_no' | 'full' | 'too_many' | 'objected' }
  /** A try proposes nothing to people. */
  | { as: 'try' }

const numberOf = ({ number, version }: { number: number; version: number }): string => `${number}.${version}`

/** For the list of what was done. */
function whatBecame(one: ProposedAs, memory: string | null): Array<{ did: MemoryDid; why?: string; entry?: MemoryEntryVersion }> {
  if (one.as === 'try') return []
  if (one.as === 'left_out') return [{ did: 'refused', why: one.why }]
  if (one.as === 'waits') return [{ did: 'waits' }]
  if (one.as === 'waited') return [{ did: 'known' }]
  const [number, version] = one.entry.split('.').map(Number) as [number, number]
  return [{ did: one.as, ...(memory !== null && { entry: { memory, number, version } }) }]
}

export class Proposals {
  private readonly sealer: Sealer

  constructor(private readonly options: AgentMemoryOptions, private readonly owners: OwnerFinder) {
    this.sealer = createSealer(options.keys)
  }

  /** What a model has to know before it proposes something. Reads. */
  async knownBefore(place: MemoryPlace, seen: WhatWasSeen): Promise<KnownBefore> {
    const { store, clock } = this.options
    const { scope } = place
    const subject = await this.owners.subjectOf(place)
    return store.inArea(scope.areaId, async (tx): Promise<KnownBefore> => {
      const without = await whyNothing(this.options, tx, place, seen)
      const memory = without === null ? await holdMemory(tx, await this.owners.ownerOf(tx, place, subject), null) : null
      const kinds = this.owners.kindsFor(place) ?? []
      const known = { ...(kinds.length > 0 && { kinds }) }
      if (!memory) return { without, entries: [], waiting: [], ...known }
      const [now, rules] = [clock.now(), this.options.rulesOf?.(scope.areaId) ?? null]
      return { without, ...known, entries: (await openEntries(this.options, tx, await listMemoryEntries(tx, memory.id, now))).filter(({ kind }) => rules === null || mayHave(rules, kind, place)).map(entryOf), waiting: (await readMemoryProposals(tx, memory.id, now)).waiting }
    }, 'memory.known_before')
  }

  /** The same call proposes once, however often it comes. */
  async propose(place: MemoryPlace, { facts, keepMs, timeZone, requestKey, ...seen }: ProposeFacts): Promise<{ memory: string | null; done: ProposedAs[] }> {
    const { store, clock } = this.options
    const { areaId, runId, caseId } = place.scope
    const refusals = await Promise.all(facts.map((fact) => this.whyNot(place, fact)))
    const subject = await this.owners.subjectOf(place)
    const propose = async (tx: AreaTx, owner: MemoryOwner): Promise<{ memory: string | null; done: ProposedAs[] }> => {
      const without = await whyNothing(this.options, tx, place, seen)
      if (without !== null) return { memory: null, done: facts.map(() => ({ as: 'left_out', why: without })) }
      if (owner.tryCase !== null) return { memory: null, done: facts.map((_, at) => (refusals[at] ? { as: 'left_out', why: refusals[at] } : { as: 'try' })) }
      if (await hasObjected(tx, owner)) return { memory: null, done: facts.map(() => ({ as: 'left_out', why: 'objected' })) }
      const memory = (await holdMemory(tx, owner, newMemoryId()))!.id
      const now = clock.now()
      const keyOf = (at: number): string => `${requestKey}/${at + 1}`
      const before = await memoryProposalsOf(tx, runId, facts.map((_, at) => keyOf(at)))
      const rows = await listMemoryEntries(tx, memory, now)
      const { waiting, refused } = await readMemoryProposals(tx, memory, now)
      const done: ProposedAs[] = []
      for (const [at, fact] of facts.entries()) {
        const id = before.get(keyOf(at))
        const written = id === undefined ? await findMemoryEntryOfCall(tx, runId, keyOf(at)) : null
        if (id !== undefined) done.push({ as: 'waits', proposal: id, against: fact.against === null ? null : String(fact.against) })
        else if (written) done.push({ as: 'kept', entry: numberOf(written) })
        else if (refusals[at]) done.push({ as: 'left_out', why: refusals[at] })
        else done.push(await this.keep(tx, memory, { fact, keepMs, timeZone, now, rows, waiting, refused, what: kindOf(this.options.rulesOf?.(areaId) ?? null, fact.text, fact.sort ?? null, place), by: { runId, caseId, requestKey: keyOf(at) } }))
      }
      return { memory, done }
    }
    const kept = await store.inArea(areaId, async (tx) => {
      const owner = await this.owners.ownerOf(tx, place, subject)
      const proposed = await propose(tx, owner)
      const { memory } = proposed
      if (owner.tryCase === null) await noteCalls(this.options, tx, callsOf(proposed.done.flatMap((one) => whatBecame(one, memory)), { ...ofAgent(place, requestKey), memory }))
      return proposed
    }, 'memory.propose')
    if (kept.done.some(({ as }) => as === 'kept')) this.options.onWritten?.(areaId)
    return kept
  }

  /** `rows` and `waiting` get what is written here, so that the next fact is compared with it too. */
  private async keep(
    tx: AreaTx, memory: string,
    { fact, keepMs, timeZone, now, rows, waiting, refused, what, by }: { fact: FoundFact; what: { kind?: string; isByRule?: boolean }; keepMs: number; timeZone: string; now: Date; rows: MemoryEntryRow[]; waiting: Array<{ id: string; text: string }>; refused: ReadonlySet<string>; by: { runId: string; caseId: string; requestKey: string } },
  ): Promise<ProposedAs> {
    const { text, sentence } = fact
    const overAt = fact.until === null ? null : dayAfter(fact.until, timeZone)
    if (overAt !== null && overAt <= now) return { as: 'left_out', why: 'over' }
    const judged = joined(fact, rows, waiting)
    if ('entry' in judged) return { as: 'known', entry: numberOf(judged.entry) }
    if ('proposal' in judged) return { as: 'waited', proposal: judged.proposal }
    const { against } = judged
    const said = this.sealer.digests(spelled(sentence), ['proposal', tx.area, memory])
    if (said.some((one) => refused.has(one))) return { as: 'left_out', why: 'said_no' }
    if (rows.length >= MOST_ENTRIES && !against) return { as: 'left_out', why: 'full' }
    const entry = { text, at: now, until: earlier(new Date(now.getTime() + keepMs), overAt) }
    if (!fact.asks && !against) {
      const place = await writeEntry(tx, memory, { ...entry, ...what, by: { runId: by.runId, requestKey: by.requestKey } }, null)
      rows.unshift({ ...entry, ...place, ...NO_ORIGIN, kind: what.kind ?? null, person: null, reason: null, runId: by.runId, agreedBy: null })
      return { as: 'kept', entry: numberOf(place) }
    }
    if (waiting.length >= MOST_WAITING) return { as: 'left_out', why: 'too_many' }
    const id = `proposal-${Bun.randomUUIDv7()}`
    await addMemoryProposal(tx, memory, {
      id, ...by, kind: fact.kind, entryKind: what.kind ?? null, isByRule: what.isByRule ?? false, text, sentence, place: fact.place, said: said[0]!, keepMs, overAt, against: against && { number: against.number, version: against.version }, at: now, expiresAt: earlier(new Date(now.getTime() + PROPOSAL_WAITS_MS), overAt),
    })
    waiting.push({ id, text })
    return { as: 'waits', proposal: id, against: against && numberOf(against) }
  }

  /** The rules that hold for whatever an agent remembers. */
  private async whyNot({ scope: { areaId, caseId } }: MemoryPlace, { text }: FoundFact): Promise<'hidden' | 'harmful' | 'marked' | null> {
    if (signsIn(text).length > 0) return 'hidden'
    const checked = await this.options.content.check({ areaId, caseId, place: 'input', value: text })
    if (heldHarms(checked).length > 0) return 'harmful'
    if (checked.raisesApproval) return 'marked'
    return checked.verdict !== 'pass' || checked.value !== text ? 'hidden' : null
  }
}

async function whyNothing(options: AgentMemoryOptions, tx: AreaTx, { scope }: MemoryPlace, { personalReads, observationIds, during }: WhatWasSeen): Promise<NoProposals | null> {
  if (await isRunMarked(tx, scope.runId)) return 'marked'
  if (await isClosed(options, tx, scope.runId)) return 'classed'
  return (await restsOnPerson(tx, scope, personalReads, observationIds, during)) ? 'of_a_person' : null
}

/**
 * Whether this fact stands there already, waits already, or speaks against an entry. A model has said what it thinks; a program looks at every entry
 * itself. What neither of them sees is something new.
 */
export function joined<E extends { number: number; text: string }>(
  { text, same, against }: Pick<FoundFact, 'text' | 'same' | 'against'>, entries: readonly E[], waiting: ReadonlyArray<{ id: string; text: string }>,
): { entry: E } | { proposal: string } | { against: E | null } {
  const isAlike = (other: string): boolean => spelled(other).toLowerCase() === spelled(text).toLowerCase()
  const twin = entries.find((one) => isAlike(one.text))
  if (twin) return { entry: twin }
  const named = entries.find(({ number }) => number === same)
  const isSame = named !== undefined && whyNotTheSame(text, named.text) === null
  const other = (isSame ? undefined : named) ?? entries.find(({ number }) => number === against) ?? entries.find((one) => speakAgainst(text, one.text))
  // it says the same as one entry, and speaks against another one: then these two do not fit, and a person looks
  if (isSame && !other) return { entry: named }
  const open = waiting.find((one) => isAlike(one.text) || (one.id === same && whyNotTheSame(text, one.text) === null))
  return open ? { proposal: open.id } : { against: other ?? null }
}

/** When the day after this one begins. */
function dayAfter(day: string, timeZone: string): Date {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  const next = new Date(Date.UTC(year, month - 1, date + 1))
  return startOfDay(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), timeZone)
}

const earlier = (one: Date, other: Date | null): Date => (other !== null && other < one ? other : one)
