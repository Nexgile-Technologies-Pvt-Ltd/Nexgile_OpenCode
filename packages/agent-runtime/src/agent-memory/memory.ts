/**
 * What agents remember from one case for the next one (#1773). docs/agents/memory.md says what holds for it.
 *
 * - The step says whose memory it is, from the input of the workflow, and never the model.
 * - Nothing is written over. Who has read version 2 of an entry and wants to replace it hears when there is a version 3 by now.
 * - What the area hides is never kept, and nothing out of a case that holds what looks like a hidden order.
 */
import { sameValueKey } from '../content-checks/find.ts'
import { heldHarms } from '../content-checks/harm/held.ts'
import { signsIn } from '../content-checks/signs.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { Clock, ContentChecks, RunScope } from '../contracts/index.ts'
import { spelled } from '../ledger/key.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { type FoundBy, indexWords } from '../search/index.ts'
import {
  aboutOfMemory, addMemoryEntry, addMemoryWords, type AreaTx, findMemoryEntryOfCall, findProgramMemories, forgetHiddenValues, getCase, holdMemory, isRunMarked, isSaveable, isTryCase, listMemoryEntries, type MemoryEntryRow, type MemoryOwner, noteMemoryUse, objectedAmong, ownerField,
  ownerOfField, releaseOfRun, restsOnPerson, sha256, type Store,
} from '../store/index.ts'
import { chosenEntries, type Meanings } from './choose.ts'
import { type MemoryRules, programFieldsOf, spelledFor } from './owners.ts'
import { type KnownBefore, Proposals, type ProposedAs, type ProposeFacts } from './propose.ts'
import type { Asked, MemorySearch, OnlyWords } from './search.ts'
import type { Looked, MemoryServices } from './service/services.ts'

/** The most that one look gives. */
export const MOST_RECALLED = 20
export const MOST_ENTRIES = 200
export const MOST_TEXT = 2_000
/** A longer subject stands as its digest. */
const MOST_SUBJECT = 300

/** With these begins what stands in place of a subject. A subject that begins so itself stands as its digest: nobody gets into another memory by its name. */
export const HIDDEN = 'hidden:'
export const LONG = 'sha256:'

/** Whose memory it is, as the step knows it. */
export interface MemoryPlace {
  scope: RunScope
  package: string
  agent: string
  /** The field of the input, and its value with signs in place of what the area hides. Null: one memory for all cases of the area. */
  about: { field: string; value: string } | null
}

export interface MemoryEntry {
  number: number
  version: number
  text: string
  at: string
}

export interface RecalledEntry extends MemoryEntry {
  /** A program has written it. `name` stands before its number, such as `customer-`, because the agent reads several memories then. */
  program?: { memory: string; name: string; source: string; kind: string | null }
}

export interface Recalled {
  /** The number of the agent's own memory, or null as long as it is empty. */
  memory: string | null
  entries: RecalledEntry[]
  /** How many there are. */
  all: number
  /** With words, in an area that finds entries by their meaning: how these were found. */
  how?: HowFound
}

export interface HowFound {
  /** How many of the entries, the best ones first. The rest of them are what comes next. */
  found: Record<FoundBy, number>
  /** Why only words were compared. Null: the meaning was, too. */
  without: OnlyWords | null
  /** Whose vectors were compared, or would have been: a model, or the memory service of the area. */
  model: string | null
}

export interface Remember {
  text: string
  replaces: { number: number; version: number } | null
  keepMs: number
  requestKey: string
  /** What the model has seen, and the reads of the package that use the own access of a person. */
  observationIds: readonly string[]
  personalReads: readonly string[]
}

export type Remembered =
  | { kind: 'kept'; memory: string; number: number; version: number }
  /** The same text stands there already. */
  | { kind: 'known'; memory: string; number: number; version: number }
  /** Somebody else was faster. */
  | { kind: 'changed'; memory: string; now: MemoryEntry }
  /** `objected`: whoever it is about wants nothing more remembered about them. */
  | { kind: 'refused'; why: 'not_there' | 'full' | 'hidden' | 'harmful' | 'marked' | 'of_a_person' | 'objected' }

/** What an agent step needs. */
export interface AgentMemory {
  /** Reads. Without words, the newest entries. */
  recall(place: MemoryPlace, words: string | null, signal?: AbortSignal): Promise<Recalled>
  /** The same call writes once, however often it comes. */
  remember(place: MemoryPlace, what: Remember): Promise<Remembered>
  /** What a model has to know before it proposes something out of the case. */
  knownBefore(place: MemoryPlace, seen: Pick<Remember, 'observationIds' | 'personalReads'>): Promise<KnownBefore>
  /** The same call proposes once. */
  propose(place: MemoryPlace, what: ProposeFacts): Promise<{ memory: string | null; done: ProposedAs[] }>
}

/** Says whose memory it is. */
export interface OwnerFinder {
  ownerOf(tx: AreaTx, place: MemoryPlace, subject: Subject | null): Promise<MemoryOwner>
  subjectOf(place: MemoryPlace): Promise<Subject | null>
}

export interface AgentMemoryOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  content: Pick<ContentChecks, 'check' | 'reveal'>
  keys: RuntimeKeys
  /** Finds entries by their meaning. Without it, by their words alone. */
  search?: MemorySearch
  /** The memory services of other companies that areas use (#2083). Without it, every memory is read from this database alone. */
  services?: MemoryServices
  /** Which fields name a customer or a person, for what programs have written about them. Null: the area has this part switched off. Without it, agents read their own memory alone. */
  rulesOf?(areaId: string): MemoryRules | null
  /** Hears that something new stands in the memory of this area. */
  onWritten?(areaId: string): void
}

/** Whom a memory is about. A hidden value has one spelling here, however the case has written it. */
export interface Subject {
  value: string
  isHidden: boolean
}

/** The value itself, or what stands in its place; the current key of the Runtime first. */
export const subjectsOf = (sealer: Sealer, areaId: string, field: string, subject: Subject): string[] => standInsOf(sealer, ['memory', areaId, field], subject)

/** The same for whatever is found by its value. `place`: the same hidden value has another digest in another place. */
export function standInsOf(sealer: Sealer, place: readonly string[], { value, isHidden }: Subject): string[] {
  const subject = spelled(value)
  if (isHidden) return sealer.digests(subject, place).map((digest) => `${HIDDEN}${digest}`)
  const isItself = subject.length <= MOST_SUBJECT && isSaveable(subject) && !subject.startsWith(HIDDEN) && !subject.startsWith(LONG)
  return [isItself ? subject : `${LONG}${sha256(subject)}`]
}

export const entryOf = ({ number, version, text, at }: MemoryEntryRow): MemoryEntry => ({ number, version, text, at: at.toISOString() })

/** A memory that an agent reads. */
interface ReadMemory {
  id: string
  /** What stands before the numbers of its entries: nothing for the agent's own one, and `customer-` for what programs have written about the customer. */
  name: string
  isOfTry: boolean
}

const numberIn = ({ as, of }: { as: string; of: ReadMemory }): number => Number(as.slice(of.name.length))
const recalledOf = (entry: MemoryEntryRow & { of: ReadMemory; as: string }): RecalledEntry => ({
  number: numberIn(entry), version: entry.version, text: entry.text, at: (entry.saidAt ?? entry.at).toISOString(),
  ...(entry.of.name !== '' && { program: { memory: entry.of.id, name: entry.of.name, source: entry.source ?? '', kind: entry.kind } }),
})

export class StoredAgentMemory implements AgentMemory, OwnerFinder {
  private readonly sealer: Sealer
  private readonly proposals: Proposals

  constructor(private readonly options: AgentMemoryOptions) {
    this.sealer = createSealer(options.keys)
    this.proposals = new Proposals(options, this)
  }

  async ownerOf(tx: AreaTx, { scope, package: name, agent, about }: MemoryPlace, subject: Subject | null): Promise<MemoryOwner> {
    return {
      package: name,
      agent,
      field: about?.field ?? null,
      subjects: about === null ? [''] : subjectsOf(this.sealer, scope.areaId, about.field, subject!),
      tryCase: (await isTryCase(tx, scope.caseId)) ? scope.caseId : null,
    }
  }

  async subjectOf({ scope, about }: MemoryPlace): Promise<Subject | null> {
    if (about === null) return null
    const subject = await trueSubject(this.options.content, { areaId: scope.areaId, caseId: scope.caseId, value: about.value })
    if (subject === null) throw new TypeError(`The field "${about.field}" holds a sign whose value is not known, so nobody can say whose memory it is.`)
    return subject
  }

  /** The agent's own memory, and what programs have written about the same owner, the case and the area. A try has its own memory alone. Those that are not there are left out. */
  private async readFrom(tx: AreaTx, place: MemoryPlace, subject: Subject | null): Promise<ReadMemory[]> {
    const { areaId, caseId } = place.scope
    const owner = await this.ownerOf(tx, place, subject)
    const isOfTry = owner.tryCase !== null
    const own = await holdMemory(tx, owner, null)
    const found: ReadMemory[] = own ? [{ id: own.id, name: '', isOfTry }] : []
    const rules = isOfTry ? null : (this.options.rulesOf?.(areaId) ?? null)
    if (!rules) return found
    const key = (await getCase(tx, caseId))?.key
    const asked = [
      ...(place.about === null ? [] : programFieldsOf(rules, place.about.field).map((field) => ({ field, subjects: subjectsOf(this.sealer, areaId, field, { ...subject!, value: spelledFor(field, subject!.value) }) }))),
      ...(key === undefined ? [] : [{ field: ownerField('case'), subjects: subjectsOf(this.sealer, areaId, ownerField('case'), { value: key, isHidden: false }) }]),
      { field: ownerField('area'), subjects: [''] },
    ]
    for (const { id, field } of await findProgramMemories(tx, asked)) found.push({ id, name: `${ownerOfField(field!)}-`, isOfTry })
    return found
  }

  async recall(place: MemoryPlace, words: string | null, signal?: AbortSignal): Promise<Recalled> {
    const { store, clock, search, services } = this.options
    const { areaId } = place.scope
    const subject = await this.subjectOf(place)
    const isByMeaning = words !== null && search?.isOn(areaId) === true
    // a model or a service can take seconds, so it is asked before the memory is held, and not at all for an empty one or for the few entries of a try
    const asker = isByMeaning || services?.isOn(areaId) ? await store.inArea(areaId, async (tx) => {
      const now = clock.now()
      const filled: string[] = []
      for (const { id, isOfTry } of await this.readFrom(tx, place, subject)) if (!isOfTry && (await listMemoryEntries(tx, id, now)).length > 0) filled.push(id)
      if (filled.length === 0) return null
      const open = (await services?.used(tx, areaId)) ?? null
      const outside = []
      for (const memory of open ? filled : []) {
        const about = await aboutOfMemory(tx, memory)
        if (about !== null) outside.push({ memory, about })
      }
      return { areaId, forRelease: (await releaseOfRun(tx, place.scope.runId)) ?? undefined, open, outside }
    }, 'memory.has_some') : null
    const looked = new Map<string, Looked | 'service_away'>()
    let asked: Asked | null = null
    if (asker?.open && services) {
      const { open, outside, forRelease } = asker
      await Promise.all(outside.map(async (one) => looked.set(one.memory, await services.look(areaId, open, one, words, { ...(forRelease !== undefined && { release: forRelease }), ...(signal && { signal }) }))))
    } else if (asker && isByMeaning && search) asked = await search.asked({ areaId, forRelease: asker.forRelease }, words, signal)
    const found = await store.inArea(areaId, async (tx) => {
      const memories = await this.readFrom(tx, place, subject)
      if (memories.length === 0) return null
      const now = clock.now()
      // the entries of several memories are compared together, each with a number of its own for it
      const rows: Array<MemoryEntryRow & { of: ReadMemory; as: string }> = []
      const parts: Array<Meanings | { without: OnlyWords }> = []
      const likeness = new Map<number, number>()
      for (const of of memories) {
        const all = await listMemoryEntries(tx, of.id, now)
        const outside = (await services?.standing(tx, of.id, looked.get(of.id) ?? null, new Map(all.map(({ number, text }) => [number, text])))) ?? null
        const numbers = new Map<number, number>()
        for (const row of all) {
          if (outside?.not.has(row.number)) continue
          numbers.set(row.number, rows.length)
          rows.push({ ...row, number: rows.length, of, as: `${of.name}${row.number}` })
        }
        const meanings = outside?.meanings ?? (asked && search && numbers.size > 0 ? await search.meaningsIn(tx, of.id, asked) : null)
        if (!meanings) continue
        parts.push(meanings)
        if ('likeness' in meanings) for (const [number, like] of meanings.likeness) if (numbers.has(number)) likeness.set(numbers.get(number)!, like)
      }
      // where one memory has no meanings yet, its entries are found by their words
      const known = parts.filter((part) => 'likeness' in part)
      const meanings = known.length > 0 ? { likeness, least: Math.max(...known.map(({ least }) => least)) } : (parts[0] ?? null)
      const chosen = chosenEntries(rows, words, MOST_RECALLED, meanings !== null && 'likeness' in meanings ? meanings : null)
      for (const { id } of memories) await noteMemoryUse(tx, id, chosen.flatMap(({ entry }) => (entry.of.id === id ? [numberIn(entry)] : [])), now)
      const model = asked && ('model' in asked ? asked.model.name : asked.named)
      const own = memories.find(({ name }) => name === '')
      return { memory: own?.id ?? null, entries: chosen.map(({ entry }) => recalledOf(entry)), all: rows.length, ...(meanings && words !== null && { how: howFound(chosen, meanings, asker?.open ? asker.open.title : model) }) }
    }, 'memory.recall')
    return found ?? { memory: null, entries: [], all: 0 }
  }

  async remember(place: MemoryPlace, { text, replaces, keepMs, requestKey, observationIds, personalReads }: Remember): Promise<Remembered> {
    const { store, clock, content } = this.options
    const { scope } = place
    const { areaId, runId, caseId } = scope
    if (signsIn(text).length > 0) return { kind: 'refused', why: 'hidden' }
    // a value that nobody has seen yet, such as one that the model has put together: its sign would hold only in this case
    const checked = await content.check({ areaId, caseId, place: 'input', value: text })
    if (heldHarms(checked).length > 0) return { kind: 'refused', why: 'harmful' }
    if (checked.raisesApproval) return { kind: 'refused', why: 'marked' }
    if (checked.verdict !== 'pass' || checked.value !== text) return { kind: 'refused', why: 'hidden' }
    const subject = await this.subjectOf(place)
    const done = await store.inArea(areaId, async (tx): Promise<Remembered> => {
      const before = await findMemoryEntryOfCall(tx, runId, requestKey)
      if (before) return { kind: 'kept', memory: before.memoryId, number: before.number, version: before.version }
      if (await isRunMarked(tx, runId)) return { kind: 'refused', why: 'marked' }
      if (await restsOnPerson(tx, scope, personalReads, observationIds)) return { kind: 'refused', why: 'of_a_person' }
      const owner = await this.ownerOf(tx, place, subject)
      if (await hasObjected(tx, owner)) return { kind: 'refused', why: 'objected' }
      const { id } = (await holdMemory(tx, owner, newMemoryId()))!
      const now = clock.now()
      const rows = await listMemoryEntries(tx, id, now)
      const entry = { text, by: { runId, requestKey }, at: now, until: new Date(now.getTime() + keepMs) }
      if (replaces === null) {
        const same = rows.find((row) => spelled(row.text) === spelled(text))
        if (same) return { kind: 'known', memory: id, number: same.number, version: same.version }
        if (rows.length >= MOST_ENTRIES) return { kind: 'refused', why: 'full' }
        return { kind: 'kept', memory: id, ...(await writeEntry(tx, id, entry, null)) }
      }
      const old = rows.find(({ number }) => number === replaces.number)
      if (!old) return { kind: 'refused', why: 'not_there' }
      if (old.version !== replaces.version) return { kind: 'changed', memory: id, now: entryOf(old) }
      return { kind: 'kept', memory: id, ...(await writeEntry(tx, id, entry, old)) }
    }, 'memory.remember')
    if (done.kind === 'kept') this.options.onWritten?.(areaId)
    return done
  }

  knownBefore(...[place, seen]: Parameters<AgentMemory['knownBefore']>): Promise<KnownBefore> {
    return this.proposals.knownBefore(place, seen)
  }

  propose(place: MemoryPlace, what: ProposeFacts): ReturnType<AgentMemory['propose']> {
    return this.proposals.propose(place, what)
  }
}

/** Whether whoever this memory is about wants nothing more remembered about them. */
export const hasObjected = async (tx: AreaTx, { field, subjects }: Pick<MemoryOwner, 'field' | 'subjects'>): Promise<boolean> => field !== null && (await objectedAmong(tx, [{ field, subjects }])).size > 0

/** An entry, with the words by which it is found from this moment on. Its vector comes later (`MemoryReader`). */
export async function writeEntry(tx: AreaTx, memoryId: string, entry: Parameters<typeof addMemoryEntry>[2], after: Parameters<typeof addMemoryEntry>[3]): Promise<{ number: number; version: number }> {
  const place = await addMemoryEntry(tx, memoryId, entry, after)
  await addMemoryWords(tx, [{ memory: memoryId, ...place, words: indexWords(entry.text) }])
  return place
}

function howFound(chosen: ReadonlyArray<{ by: FoundBy | null }>, meanings: Meanings | { without: OnlyWords }, model: string | null): HowFound {
  const found = { words: 0, meaning: 0, both: 0 }
  for (const { by } of chosen) if (by !== null) found[by]++
  return { found, without: 'without' in meanings ? meanings.without : null, model }
}

/** Puts entries into the memory of an area for a test, as runs before would have done it. */
export async function fillMemory({ store, clock, content, keys }: AgentMemoryOptions, areaId: string, entries: ReadonlyArray<{ package: string; agent: string; about: { field: string; value: string } | null; text: string; keepMs: number }>): Promise<void> {
  const sealer = createSealer(keys)
  const at = clock.now()
  for (const { package: name, agent, about, text, keepMs } of entries) {
    const subjects = about === null ? [''] : subjectsOf(sealer, areaId, about.field, await subjectOutside({ store, content }, areaId, about.value))
    await store.inArea(areaId, async (tx) => {
      const { id } = (await holdMemory(tx, { package: name, agent, field: about?.field ?? null, subjects, tryCase: null }, newMemoryId()))!
      await writeEntry(tx, id, { text, by: { person: 'test', reason: 'It stands in the test.' }, at, until: new Date(at.getTime() + keepMs) }, null)
    }, 'memory.fill')
  }
}

/** What stands behind the value of a case: a sign holds only there, and the memory is there for the next one. Null: the sign stands for nothing. */
export async function trueSubject(content: Pick<ContentChecks, 'reveal'>, { areaId, caseId, value: written }: { areaId: string; caseId: string; value: string }): Promise<Subject | null> {
  const [sign] = signsIn(written)
  if (!sign) return { value: written, isHidden: false }
  const { value, unknown } = await content.reveal({ areaId, caseId, value: written })
  if (unknown.length > 0 || typeof value !== 'string') return null
  return { value: sign.start === 0 && sign.end === written.length ? sameValueKey({ kind: sign.kind, value }) : value, isHidden: true }
}

/** A text that a person or a test gives, who belong to no case, without signs that nobody can see. `isHidden`: the area hides something in it. */
export async function subjectOutside({ store, content }: Pick<AgentMemoryOptions, 'store' | 'content'>, areaId: string, text: string): Promise<Subject> {
  const caseId = `memory-${Bun.randomUUIDv7()}`
  const { verdict, value } = await content.check({ areaId, caseId, place: 'input', value: text })
  if (verdict === 'pass' && typeof value === 'string' && signsIn(value).length === 0) return { value, isHidden: false }
  try {
    return (typeof value === 'string' && (await trueSubject(content, { areaId, caseId, value }))) || { value: text, isHidden: true }
  } finally {
    // the check has kept the value for a case that is none
    await store.inArea(areaId, (tx) => forgetHiddenValues(tx, caseId), 'memory.forget')
  }
}

export const newMemoryId = (): string => `memory-${Bun.randomUUIDv7()}`
