/**
 * What programs keep, find and change in the memory of agents (REM-4, #2168). docs/agents/memory.md says what holds for it.
 *
 * - An entry belongs to a person, a customer, a case or the area. Every agent of the area that works on the same one reads it.
 * - The program has a key of its own for each entry: the same thing sent twice, also at the same moment, is one entry, and another text under the same
 *   key is the next version of it.
 * - The rules are those of an agent: the content checks, a yes of a person where the area wants one, the longest time, 200 entries for each owner, and what
 *   has to stay. What a person corrected or deleted stays so until the program has something new to say.
 */
import { heldHarms } from '../content-checks/harm/held.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import { LABELS, signsIn } from '../content-checks/signs.ts'
import type { ContentKind } from '../contracts/index.ts'
import { canonicalJson, spelled } from '../ledger/key.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  type AreaActor, type AreaTx, addMemoryWords, addProgramEntries, addProgramProposals, deleteMemoryEntry, findProgramMemories, forgetHiddenValues, forgetSent, getMemory, holdProgramMemories, isSaveable, listHeldMemory, listMemoriesAbout, listMemoryEntries,
  listMemoryEntriesFor, listMemoryVersions, lockSources, type MemoryEntryKey, type MemoryEntryOfProgram, type MemoryEntryRow, type MemoryRow, type MemoryWriters, type NewProgramProposal, noteSent, objectedAmong, ownerField, type ProgramOwnerRow, readProgramProposals,
  readSent, readVersions, sentAs, sentKeys, type SentBefore, type SentNow,
} from '../store/index.ts'
import { indexWords } from '../search/index.ts'
import { callerOf, callsOf, type MemoryDid, noteCalls } from './calls.ts'
import { type AgentMemoryOptions, HIDDEN, LONG, MOST_ENTRIES, MOST_TEXT, newMemoryId, type Subject, subjectOutside, subjectsOf } from './memory.ts'
import { kindsOfArea, kindsWithout, mayHave, type Reader } from './kinds.ts'
import { fieldsOfKinds, kindOfField, type MemoryRules, type OwnerKind, ownerKinds, spelledFor } from './owners.ts'
import { PROPOSAL_WAITS_MS } from './propose.ts'
import type { FoundEntry, OnlyWords } from './search.ts'

/** So many entries go in one call. */
export const MOST_SENT = 100
export const MOST_OWNER = 300
export const MOST_KEY = 200
export const MOST_SOURCE = 60
/** The clock of another computer may be a little ahead. */
const AHEAD_MS = 5 * 60_000
/** So many texts are checked at the same time. */
const AT_ONCE = 10

/** What the access key of a program may do, by the kinds of owners. */
export interface MemoryGrant {
  read: readonly string[]
  write: readonly string[]
  /** The name of the access key: the settings of the area can keep single kinds of entries for some programs. Without it, a program has none of these. */
  name?: string
}

/** `value` is empty for the area. */
export interface EntryOwner {
  kind: string
  value: string
}

export interface ProgramEntry {
  owner: EntryOwner
  kind: string
  text: string
  /** The key that the program has for it. */
  key: string
  source: string
  /** Since when it is so. Null: now. */
  at: Date | null
  /** Until when it holds. Null: as long as the area keeps what programs send. */
  until: Date | null
}

/**
 * Why an entry was not kept. `hidden`: there is a sign of a hidden value in it. `harmful`: it can hurt people. `marked`: it looks like an order to an
 * agent. `rules`: a rule of the area refuses it. `too_long`: with the signs for what is hidden. `kind`, `owner`: the area does not know this one. `no_right`: the key may not write about this kind of
 * owner. `future`: it begins after now. `over`: it has ended. `twice`: the same key stands in this call before. `other_owner`: the key belongs to an entry about
 * somebody else. `deleted`: a person has deleted it. `said_no`: a person did not want it. `objected`: this person wants nothing kept. `full`: there are 200
 * about this owner.
 */
export type NotKept = 'hidden' | 'harmful' | 'marked' | 'rules' | 'too_long' | 'kind' | 'owner' | 'no_right' | 'future' | 'over' | 'twice' | 'other_owner' | 'deleted' | 'said_no' | 'objected' | 'full'

export type Sent =
  /** `kept`: a new entry. `changed`: the next version of one. `known`: it stands there already, and nothing was written. `hidden`: which kinds of values were hidden in it. */
  | { is: 'kept' | 'changed' | 'known'; entry: MemoryEntryKey & { version: number }; hidden: string[] }
  | { is: 'waits'; proposal: string; hidden: string[] }
  | { is: 'refused'; why: NotKept; hidden: string[] }

export interface EntryForProgram {
  memory: string
  number: number
  version: number
  /** Null for the value: the area hides it, or it is very long. */
  owner: { kind: string; value: string | null }
  text: string
  kind: string | null
  source: string | null
  key: string | null
  /** Since when it is so, or when it was written. */
  at: Date
  writtenAt: Date
  until: Date
  by: 'program' | 'agent' | 'person'
  /** The agent that remembers it by itself. Null: programs have written it. */
  agent: { package: string; agent: string } | null
}

export interface FoundForProgram extends EntryForProgram {
  found: FoundEntry['by']
  /** How much it says the same as the question, up to 1. Null: it was found by words alone. */
  likeness: number | null
}

export interface EntryVersion {
  version: number
  text: string
  kind: string | null
  /** As whoever wrote it has said, before a person changed it. */
  saidKind: string | null
  source: string | null
  at: Date
  writtenAt: Date
  by: 'program' | 'agent' | 'person'
  /** The name of the access key. */
  program: string | null
}

export interface EntriesQuestion {
  owner: EntryOwner | null
  /** All owners of this kind. */
  ownerKind: string | null
  kind: string | null
  source: string | null
  key: string | null
  from: MemoryWriters | null
}

/** What the text of an entry became. */
type Looked = { text: string; hidden: string[] } | { why: NotKept }

export interface ProgramMemoryOptions extends AgentMemoryOptions {
  rulesOf(areaId: string): MemoryRules
}

interface Ready {
  at: number
  entry: ProgramEntry
  text: string
  hidden: string[]
  row: ProgramOwnerRow
  digests: string[]
  saids: string[]
  /** When it is no longer right, as the program says. */
  until: Date | null
}

/** For the list of what was done. */
function whatBecame(one: Sent): { did: MemoryDid; why?: string; entry?: MemoryEntryKey & { version: number } } {
  return one.is === 'refused' ? { did: 'refused', why: one.why } : one.is === 'waits' ? { did: 'waits' } : { did: one.is, entry: one.entry }
}

export class ProgramMemories {
  private readonly sealer: Sealer

  constructor(private readonly options: ProgramMemoryOptions) {
    this.sealer = createSealer(options.keys)
  }

  kindsOf(areaId: string): { owners: OwnerKind[]; entries: string[] } {
    const rules = this.options.rulesOf(areaId)
    return { owners: ownerKinds(rules), entries: kindsOfArea(rules) }
  }

  /** What became of each one, in the same order. One that is wrong does not hold up the others. All that is written is written together. */
  async put(areaId: string, program: AreaActor & { id: string }, grant: MemoryGrant, entries: readonly ProgramEntry[]): Promise<Sent[]> {
    const { store, clock } = this.options
    const done = new Array<Sent | undefined>(entries.length)
    const refuse = (at: number, why: NotKept): void => void (done[at] = { is: 'refused', why, hidden: [] })
    const now = clock.now()
    const seen = new Set<string>()
    for (const [at, entry] of entries.entries()) {
      const why = this.wrongWith(areaId, grant, entry, now)
      const same = canonicalJson([spelled(entry.source), entry.key])
      if (why) refuse(at, why)
      else if (seen.has(same)) refuse(at, 'twice')
      seen.add(same)
    }
    const open = entries.flatMap((entry, at) => (done[at] ? [] : [{ entry, at }]))
    const [texts, owners] = await Promise.all([this.looked(areaId, open.map(({ entry }) => entry.text)), this.ownersOf(areaId, open.map(({ entry }) => entry.owner))])
    const ready: Ready[] = []
    for (const [place, { entry, at }] of open.entries()) {
      const looked = texts[place]!
      if ('why' in looked) refuse(at, looked.why)
      else ready.push({ at, entry, ...looked, row: owners[place]!, digests: this.sentDigests(areaId, entry), saids: this.saidDigests(areaId, entry, looked.text), until: entry.until })
    }
    const written = await store.inArea(areaId, async (tx) => {
      const isNew = ready.length > 0 && (await this.write(tx, program, ready, done))
      await this.note(tx, program, done.map((one) => whatBecame(one!)))
      return isNew
    }, 'memory.programs_write')
    if (written) this.options.onWritten?.(areaId)
    return done.map((one) => one!)
  }

  /** For the list of what was done. */
  private note(tx: AreaTx, program: AreaActor & { id: string }, done: ReadonlyArray<ReturnType<typeof whatBecame>>): Promise<void> {
    return noteCalls(this.options, tx, callsOf(done, { ...callerOf(program), package: '', agent: '' }))
  }

  /** A look of a program counts once, however much it has given. */
  private noteLook(tx: AreaTx, program: AreaActor & { id: string }, found: ReadonlyArray<Pick<EntryForProgram, 'memory' | 'number' | 'version'>>): Promise<void> {
    const entries = found.map(({ memory, number, version }) => ({ memory, number, version }))
    return noteCalls(this.options, tx, [{ ...callerOf(program), package: '', agent: '', did: 'read', count: entries.length, entries }])
  }

  /** Gives whether an agent finds something new. */
  private async write(tx: AreaTx, program: AreaActor & { id: string }, ready: readonly Ready[], done: Array<Sent | undefined>): Promise<boolean> {
    const { clock } = this.options
    const { ask, longestMs } = this.options.rulesOf(tx.area).programs
    await lockSources(tx, ready.map(({ entry }) => spelled(entry.source)))
    const now = clock.now()
    const digests = ready.flatMap((one) => one.digests)
    // most of what a program sends every night stands there already
    const before = await readSent(tx, digests)
    const sentOf = (sent: ReadonlyMap<string, SentBefore>, { digests: of }: Ready): SentBefore | undefined => of.map((digest) => sent.get(digest)).find((one) => one !== undefined)
    const isKnown = ({ saids }: Ready, sent: SentBefore | undefined): sent is SentBefore & { entry: object } => Boolean(sent?.entry && sent.entry.until > now && saids.includes(sent.said))
    const rest = ready.filter((one) => {
      const sent = sentOf(before, one)
      if (isKnown(one, sent)) done[one.at] = { is: 'known', entry: keyOf(sent.entry!), hidden: one.hidden }
      return !done[one.at]
    })
    if (rest.length === 0) return false
    const rows = [...new Map(rest.map(({ row }) => [ownerKey(row), row])).values()]
    const objected = await objectedAmong(tx, rows)
    const memories = new Map((await holdProgramMemories(tx, rows, newMemoryId, now)).map((memory, at) => [ownerKey(rows[at]!), { ...memory, hasObjected: objected.has(at) }]))
    // now nobody else writes, corrects or deletes there
    const sent = await readSent(tx, rest.flatMap((one) => one.digests))
    const stands = new Map((await readVersions(tx, [...sent.values()].flatMap(({ entry }) => entry ?? []))).map((one) => [`${one.memory} ${one.number}`, one]))
    const proposals = Map.groupBy(await readProgramProposals(tx, rest.flatMap((one) => one.digests), now), ({ digest }) => digest)
    const writes: Array<{ one: Ready; memory: string; after: { number: number; version: number } | null; until: Date; digest: string }> = []
    const waits: NewProgramProposal[] = []
    const notes: SentNow[] = []
    for (const one of rest) {
      const { entry, at, text, hidden, saids, row } = one
      const refuse = (why: NotKept): void => void (done[at] = { is: 'refused', why, hidden })
      const memory = memories.get(ownerKey(row))!
      const was = sentOf(sent, one)
      const longest = new Date(now.getTime() + longestMs)
      const until = one.until !== null && one.until < longest ? one.until : longest
      // the row keeps the digest under which it stands, also when that is of an older key of the Runtime
      const digest = was?.digest ?? one.digests[0]!
      const note = (place: MemoryEntryKey, end: Date): SentNow => ({ ...place, digest, source: spelled(entry.source), key: entry.key, said: saids[0]!, until: end })
      if (isKnown(one, was)) {
        done[at] = { is: 'known', entry: keyOf(was.entry!), hidden }
        continue
      }
      if (memory.hasObjected) { refuse('objected'); continue }
      if (was?.entry && was.entry.memory !== memory.id) { refuse('other_owner'); continue }
      if (was && !was.entry && was.until > now && saids.includes(was.said)) { refuse('deleted'); continue }
      const old = was?.entry ? { ...was.entry, ...stands.get(`${was.entry.memory} ${was.entry.number}`)! } : null
      const saidAt = entry.at ?? now
      if (old && old.until > now && old.text === text && old.kind === entry.kind && (entry.at === null || old.saidAt?.getTime() === entry.at.getTime()) && one.until === null) {
        // a person has corrected it to the same
        notes.push(note(old, old.until))
        done[at] = { is: 'known', entry: keyOf(old), hidden }
        continue
      }
      const asked = one.digests.flatMap((of) => proposals.get(of) ?? [])
      const isWaiting = asked.some(({ decision }) => decision === null)
      if (!old && !isWaiting && memory.entries + memory.waiting >= MOST_ENTRIES) { refuse('full'); continue }
      if (ask) {
        const same = asked.find(({ said }) => saids.includes(said))
        if (same?.decision === null) { done[at] = { is: 'waits', proposal: same.id, hidden }; continue }
        if (same) { refuse('said_no'); continue }
        const id = `proposal-${Bun.randomUUIDv7()}`
        const waitsUntil = new Date(now.getTime() + PROPOSAL_WAITS_MS)
        waits.push({
          id, memory: memory.id, digest, key: entry.key, said: saids[0]!, text, kind: entry.kind, source: spelled(entry.source), saidAt, accessKey: program.id, at: now, until,
          keepMs: longestMs, overAt: one.until, against: old && { number: old.number, version: old.version }, expiresAt: one.until !== null && one.until < waitsUntil ? one.until : waitsUntil,
        })
        if (!old && !isWaiting) memory.waiting++
        done[at] = { is: 'waits', proposal: id, hidden }
        continue
      }
      if (!old) memory.entries++
      writes.push({ one, memory: memory.id, after: old && { number: old.number, version: old.version }, until, digest })
    }
    const places = await addProgramEntries(tx, writes.map(({ one: { entry, text }, memory, after, until }) => ({
      memory, after, text, kind: entry.kind, source: spelled(entry.source), saidAt: entry.at ?? now, accessKey: program.id, at: now, until,
    })))
    await addMemoryWords(tx, writes.map(({ memory, one }, at) => ({ memory, ...places[at]!, words: indexWords(one.text) })))
    for (const [at, { one, memory, after, until, digest }] of writes.entries()) {
      const place = { memory, ...places[at]! }
      notes.push({ memory, number: place.number, digest, source: spelled(one.entry.source), key: one.entry.key, said: one.saids[0]!, until })
      done[one.at] = { is: after ? 'changed' : 'kept', entry: place, hidden: one.hidden }
    }
    await noteSent(tx, notes)
    await addProgramProposals(tx, waits)
    if (writes.length + waits.length > 0) await addAreaEvent(tx, clock, { type: 'memory.program_wrote', v: 1, actor: program, details: this.told(done, ready) })
    return writes.length > 0
  }

  /** For the record of the area: how many, and which entries. Never a text, and never the key of the program, which can name somebody. */
  private told(done: ReadonlyArray<Sent | undefined>, ready: readonly Ready[]): { [name: string]: number | string[] } {
    const count = (is: Sent['is']): number => done.filter((one) => one?.is === is).length
    const entries = done.flatMap((one) => (one?.is === 'kept' || one?.is === 'changed' ? [`${one.entry.memory} ${one.entry.number}.${one.entry.version}`] : []))
    const proposals = done.flatMap((one) => (one?.is === 'waits' ? [one.proposal] : []))
    const counts = { kept: count('kept'), changed: count('changed'), known: count('known'), waiting: count('waits'), refused: count('refused'), hidden: done.filter((one) => one && one.is !== 'refused' && one.hidden.length > 0).length }
    return {
      sources: [...new Set(ready.map(({ entry }) => spelled(entry.source)))].sort(),
      ...Object.fromEntries(Object.entries(counts).filter(([, number]) => number > 0)),
      ...(entries.length > 0 && { entries }), ...(proposals.length > 0 && { proposals }),
    }
  }

  /** What a program may see, what was written last first. One more than `limit` when there are more. */
  async list(areaId: string, program: AreaActor & { id: string }, grant: MemoryGrant, question: EntriesQuestion, { after, limit }: { after: ({ at: Date } & MemoryEntryKey) | null; limit: number }): Promise<EntryForProgram[]> {
    const { store, clock } = this.options
    const rules = this.options.rulesOf(areaId)
    const [row] = question.owner ? await this.ownersOf(areaId, [question.owner]) : []
    return store.inArea(areaId, async (tx) => {
      const of = await this.within(tx, rules, grant, question, row ?? null)
      const { kind, source, key, from } = question
      const rows = !of ? [] : await listMemoryEntriesFor(tx, { ...of, kind, source: source === null ? null : spelled(source), key, from, without: kindsWithout(rules, readerOf(grant)), after, limit: limit + 1 }, clock.now())
      const found = rows.map((one) => shownTo(rules, grant.read, one))
      await this.noteLook(tx, program, found.slice(0, limit))
      return found
    }, 'memory.programs_list')
  }

  /** The entries that these words are about, the best one first. */
  async find(areaId: string, program: AreaActor & { id: string }, grant: MemoryGrant, text: string, question: Pick<EntriesQuestion, 'owner' | 'ownerKind' | 'from'>, limit: number): Promise<{ entries: FoundForProgram[]; more: boolean; without: OnlyWords | null }> {
    const { store, search } = this.options
    const rules = this.options.rulesOf(areaId)
    const [row] = question.owner ? await this.ownersOf(areaId, [question.owner]) : []
    const of = await store.inArea(areaId, (tx) => this.within(tx, rules, grant, question, row ?? null), 'memory.programs_within')
    if (!of || !search) {
      await store.inArea(areaId, (tx) => this.noteLook(tx, program, []), 'memory.programs_look')
      return { entries: [], more: false, without: null }
    }
    const { entries, more, without } = await search.inArea(areaId, { package: question.from === 'programs' ? '' : null, agent: null, ...of, isOfAgents: question.from === 'agents', without: kindsWithout(rules, readerOf(grant)), text, limit })
    return store.inArea(areaId, async (tx) => {
      const keys = await sentKeys(tx, entries.map(({ id: memory, number }) => ({ memory, number })))
      const shown = entries.map(({ by: found, likeness, ...one }) => ({ ...shownTo(rules, grant.read, { ...one, key: keys.get(`${one.id} ${one.number}`) ?? null }), found, likeness }))
      await this.noteLook(tx, program, shown)
      return { entries: shown, more, without }
    }, 'memory.programs_keys')
  }

  /** One entry with what stood there before, the newest first. Null: it is not there, or this program may not see it. */
  get(areaId: string, program: AreaActor & { id: string }, grant: MemoryGrant, entry: MemoryEntryKey): Promise<{ entry: EntryForProgram; versions: EntryVersion[] } | null> {
    return this.options.store.inArea(areaId, async (tx) => {
      const found = await this.read(tx, grant, entry)
      if (found) await this.noteLook(tx, program, [found.entry])
      return found
    }, 'memory.programs_get')
  }

  private async read(tx: AreaTx, grant: MemoryGrant, { memory: id, number }: MemoryEntryKey): Promise<{ entry: EntryForProgram; versions: EntryVersion[] } | null> {
    const { clock } = this.options
    const rules = this.options.rulesOf(tx.area)
      const memory = await getMemory(tx, id)
      if (!memory || !fieldsOfKinds(rules, grant.read).includes(memory.field ?? '')) return null
      const now = (await listMemoryEntries(tx, id, clock.now())).find((one) => one.number === number)
      if (!now || !mayHave(rules, now.kind, readerOf(grant))) return null
      const sent = await sentAs(tx, { memory: id, number })
      return { entry: shownTo(rules, grant.read, { ...memory, ...now, key: sent?.key ?? null }), versions: (await listMemoryVersions(tx, id, number)).map(versionOf) }
  }

  /** Writes the next version of an entry of programs. What is left out stays as it is. Somebody who asks a second time, because no answer has come, hears that it stands there. */
  async change(areaId: string, program: AreaActor & { id: string }, grant: MemoryGrant, { memory: id, number, version }: MemoryEntryKey & { version: number }, to: { text?: string; kind?: string; at?: Date }): Promise<Sent | 'gone' | 'changed_meanwhile' | 'of_an_agent' | 'no_right'> {
    const { store } = this.options
    // whoever may write about somebody may change what is there, also without the right to read it
    const found = await store.inArea(areaId, (tx) => this.read(tx, { ...grant, read: [...grant.read, ...grant.write] }, { memory: id, number }), 'memory.programs_get')
    if (!found) return 'gone'
    const { entry } = found
    if (entry.agent !== null) return 'of_an_agent'
    if (!grant.write.includes(entry.owner.kind)) return 'no_right'
    if (entry.version !== version && entry.version !== version + 1) return 'changed_meanwhile'
    const rules = this.options.rulesOf(areaId)
    const now = this.options.clock.now()
    // a person can have given the entry another kind, and what the program itself has said about it stays as it was
    const kind = to.kind ?? found.versions[0]?.saidKind ?? null
    const refused = (why: NotKept): Promise<Sent> => store.inArea(areaId, async (tx) => {
      await this.note(tx, program, [{ did: 'refused', why }])
      return { is: 'refused', why, hidden: [] }
    }, 'memory.programs_refused')
    if (kind === null || !this.kindsOf(areaId).entries.includes(kind)) return refused('kind')
    if (!mayHave(rules, kind, readerOf(grant))) return 'no_right'
    if (to.at && to.at.getTime() > now.getTime() + AHEAD_MS) return refused('future')
    const looked = to.text === undefined ? { text: entry.text, hidden: [] } : (await this.looked(areaId, [to.text]))[0]!
    if ('why' in looked) return refused(looked.why)
    const { text, hidden } = looked
    const change = async (tx: AreaTx): Promise<Awaited<ReturnType<ProgramMemories['change']>>> => {
      const sent = await sentAs(tx, { memory: id, number })
      if (sent) await lockSources(tx, [sent.source])
      const memory = await getMemory(tx, id)
      const old = memory && (await listMemoryEntries(tx, id, now)).find((one) => one.number === number)
      if (!memory || !old || !sent) return 'gone'
      const isAsWanted = (to.text === undefined || old.text === text) && (to.kind === undefined || old.saidKind === kind) && (to.at === undefined || old.saidAt?.getTime() === to.at.getTime())
      if (old.version === version + 1 && isAsWanted) return { is: 'known', entry: { memory: id, number, version: old.version }, hidden }
      if (old.version !== version) return 'changed_meanwhile'
      const saidAt = to.at ?? old.saidAt ?? now
      if (old.text === text && old.saidKind === kind && old.saidAt?.getTime() === saidAt.getTime()) return { is: 'known', entry: { memory: id, number, version }, hidden }
      if ((await objectedAmong(tx, [{ field: memory.field!, subjects: [memory.subject] }])).size > 0) return { is: 'refused', why: 'objected', hidden }
      const until = new Date(Math.min(now.getTime() + rules.programs.longestMs, now.getTime() + old.until.getTime() - old.at.getTime()))
      const row = { memory: id, text, kind, source: sent.source, saidAt, accessKey: program.id, at: now, until }
      // it is not what the program has sent: when that comes again, it is something new
      const said = this.sealer.digests(canonicalJson([text, kind, saidAt.toISOString()]), ['changed', areaId])[0]!
      if (rules.programs.ask) {
        const proposal = `proposal-${Bun.randomUUIDv7()}`
        await addProgramProposals(tx, [{ ...row, id: proposal, digest: sent.digest, key: sent.key, said, keepMs: rules.programs.longestMs, overAt: null, against: { number, version }, expiresAt: new Date(now.getTime() + PROPOSAL_WAITS_MS) }])
        await addAreaEvent(tx, this.options.clock, { type: 'memory.program_wrote', v: 1, actor: program, details: { sources: [row.source], waiting: 1, proposals: [proposal] } })
        return { is: 'waits', proposal, hidden }
      }
      const [place] = await addProgramEntries(tx, [{ ...row, after: { number, version } }])
      await addMemoryWords(tx, [{ memory: id, ...place!, words: indexWords(text) }])
      await noteSent(tx, [{ ...sent, memory: id, number, said, until }])
      await addAreaEvent(tx, this.options.clock, { type: 'memory.program_wrote', v: 1, actor: program, details: { sources: [row.source], changed: 1, ...(hidden.length > 0 && { hidden: 1 }), entries: [`${id} ${number}.${place!.version}`] } })
      return { is: 'changed', entry: { memory: id, ...place! }, hidden }
    }
    const done = await store.inArea(areaId, async (tx) => {
      const became = await change(tx)
      if (typeof became !== 'string') await this.note(tx, program, [whatBecame(became)])
      return became
    }, 'memory.programs_change')
    if (typeof done !== 'string' && done.is === 'changed') this.options.onWritten?.(areaId)
    return done
  }

  /** Deletes an entry of programs with its history. The program may send it again. */
  async delete(areaId: string, program: AreaActor & { id: string }, grant: MemoryGrant, { memory: id, number }: MemoryEntryKey): Promise<'done' | 'gone' | 'held' | 'of_an_agent' | 'no_right'> {
    const { store, clock } = this.options
    const rules = this.options.rulesOf(areaId)
    return store.inArea(areaId, async (tx) => {
      const sent = await sentAs(tx, { memory: id, number })
      if (sent) await lockSources(tx, [sent.source])
      const memory = await getMemory(tx, id)
      const old = memory && fieldsOfKinds(rules, [...grant.read, ...grant.write]).includes(memory.field ?? '') ? (await listMemoryEntries(tx, id, clock.now())).find((one) => one.number === number) : undefined
      if (!memory || !old || !mayHave(rules, old.kind, readerOf(grant))) return 'gone'
      if (memory.package !== '') return 'of_an_agent'
      if (!grant.write.includes(kindOfField(rules, memory.field ?? '', grant.write) ?? '')) return 'no_right'
      if ((await listHeldMemory(tx, id)).includes(number) || !(await deleteMemoryEntry(tx, id, number))) return 'held'
      if (sent) await forgetSent(tx, [sent.digest])
      await this.note(tx, program, [{ did: 'deleted' }])
      await addAreaEvent(tx, clock, { type: 'memory.program_deleted', v: 1, actor: program, details: { ...(sent && { sources: [sent.source] }), entries: [`${id} ${number}.${old.version}`] } })
      return 'done'
    }, 'memory.programs_delete')
  }

  /** Which memories a question is about. Null: none that this program may see. */
  private async within(tx: AreaTx, rules: MemoryRules, grant: MemoryGrant, { owner, ownerKind }: Pick<EntriesQuestion, 'owner' | 'ownerKind'>, row: ProgramOwnerRow | null): Promise<{ fields: string[] } | { memories: string[] } | null> {
    const asked = owner?.kind ?? ownerKind
    const kinds = asked === null ? [...grant.read] : grant.read.includes(asked) ? [asked] : []
    if (kinds.length === 0) return null
    const fields = fieldsOfKinds(rules, kinds)
    if (!owner || !row || owner.kind === 'area') return { fields }
    // what agents remember about the same one stands under the fields of their inputs
    const others = row.sameAs ?? fields.filter((field) => field !== row.field).map((field) => ({ field, subject: row.subjects[0]! }))
    const [known, about] = [await findProgramMemories(tx, [row]), await listMemoriesAbout(tx, others.map((one) => ({ ...one, anyCase: owner.kind === 'person' })))]
    const memories = [...known, ...about].map(({ id }) => id)
    return memories.length === 0 ? null : { memories }
  }

  private wrongWith(areaId: string, grant: MemoryGrant, { owner, kind, text, key, source, at, until }: ProgramEntry, now: Date): NotKept | null {
    const known = this.kindsOf(areaId)
    if (!known.owners.some(({ name }) => name === owner.kind) || !isOwnerRight(owner)) return 'owner'
    if (!grant.write.includes(owner.kind)) return 'no_right'
    if (!known.entries.includes(kind)) return 'kind'
    if (!mayHave(this.options.rulesOf(areaId), kind, readerOf(grant))) return 'no_right'
    if (!isSaveable(text) || !isSaveable(key) || !isSaveable(source)) return 'rules'
    if (at && at.getTime() > now.getTime() + AHEAD_MS) return 'future'
    return until && until <= now ? 'over' : null
  }

  /** What stands in the place of each owner, once for each. An area hides an address, and then its digest stands there alone. */
  private async ownersOf(areaId: string, owners: readonly EntryOwner[]): Promise<ProgramOwnerRow[]> {
    const kinds = new Map(ownerKinds(this.options.rulesOf(areaId)).map((one) => [one.name, one]))
    const names = new Map(owners.map((owner) => [canonicalJson([owner.kind, owner.value]), owner]))
    const rows = new Map(await inTurn([...names], async ([name, { kind, value }]): Promise<[string, ProgramOwnerRow]> => {
      const field = ownerField(kind)
      if (kind === 'area') return [name, { field, subjects: [''], sameAs: null }]
      // the key of a case stands in the database as it is
      const subject: Subject = kind === 'case' ? { value, isHidden: false } : await subjectOutside(this.options, areaId, value)
      const subjectFor = (of: string): string[] => subjectsOf(this.sealer, areaId, of, { ...subject, value: spelledFor(of, subject.value) })
      return [name, { field, subjects: subjectFor(field), sameAs: subject.isHidden ? (kinds.get(kind)?.fields ?? []).flatMap((of) => subjectFor(of).map((one) => ({ field: of, subject: one }))) : null }]
    }))
    return owners.map((owner) => rows.get(canonicalJson([owner.kind, owner.value]))!)
  }

  /** The rules for the content, as for whatever an agent remembers, but for one: a value that the area hides is hidden, and the rest is kept. A program sends what somebody else has typed, and cannot write it anew. */
  private async looked(areaId: string, texts: readonly string[]): Promise<Looked[]> {
    const { store, content } = this.options
    const withValues: string[] = []
    try {
      return await inTurn(texts, async (text): Promise<Looked> => {
        if (signsIn(text).length > 0) return { why: 'hidden' }
        const caseId = `memory-${Bun.randomUUIDv7()}`
        const { value, verdict, ...checked } = await content.check({ areaId, caseId, place: 'input', value: text })
        const signs = typeof value === 'string' ? signsIn(value) : []
        if (signs.length > 0 || verdict !== 'pass') withValues.push(caseId)
        if (heldHarms(checked).length > 0) return { why: 'harmful' }
        if (checked.raisesApproval) return { why: 'marked' }
        // what a rule or a server of the company leaves to a person is not kept either: nobody is there who could say yes
        if (verdict !== 'pass' || typeof value !== 'string') return { why: 'rules' }
        let [shown, from] = ['', 0]
        for (const { start, end, kind } of signs) {
          shown += value.slice(from, start) + hiddenAs(kind)
          from = end
        }
        shown = (shown + value.slice(from)).trim()
        if (spelled(shown) === '') return { why: 'rules' }
        return shown.length > MOST_TEXT ? { why: 'too_long' } : { text: shown, hidden: [...new Set(signs.map(({ kind }) => kind))].sort() }
      })
    } finally {
      // the checks have kept the values for cases that are none
      if (withValues.length > 0) await store.inArea(areaId, async (tx) => { for (const caseId of withValues) await forgetHiddenValues(tx, caseId) }, 'memory.forget')
    }
  }

  private sentDigests(areaId: string, { source, key }: ProgramEntry): string[] {
    return this.sealer.digests(canonicalJson([spelled(source), key]), ['sent', areaId])
  }

  /** Of everything that the program has said about it, as the rules have left it: when a rule hides more than before, the entry changes. */
  private saidDigests(areaId: string, { owner, kind, at, until }: ProgramEntry, text: string): string[] {
    return this.sealer.digests(canonicalJson([owner.kind, spelledFor(ownerField(owner.kind), spelled(owner.value)), kind, text, at?.toISOString() ?? null, until?.toISOString() ?? null]), ['said', areaId])
  }
}

/** What an agent and a person read in place of a value. It holds everywhere, and nobody can ask what stands behind it. */
export const hiddenAs = (kind: ContentKind): string => `[${kind === 'own' ? 'value' : LABELS[kind]} hidden]`

const ownerKey = ({ field, subjects }: Pick<ProgramOwnerRow, 'field' | 'subjects'>): string => canonicalJson([field, subjects[0]!])
const keyOf = ({ memory, number, version }: MemoryEntryKey & { version: number }): MemoryEntryKey & { version: number } => ({ memory, number, version })

/** Whether somebody can have this value. An address of a person has one `@`, and `area` has nothing. */
export function isOwnerRight({ kind, value }: EntryOwner): boolean {
  if (kind === 'area') return value === ''
  if (value.length > MOST_OWNER || spelled(value) === '' || !isSaveable(value) || /\p{Cc}/u.test(value)) return false
  return kind !== 'person' || /^[^\s@]+@[^\s@]+$/.test(spelled(value))
}

const readerOf = ({ name }: MemoryGrant): Reader => ({ program: name ?? '' })
const writerOf = ({ person, accessKey }: Pick<MemoryEntryRow, 'person' | 'accessKey'>): EntryForProgram['by'] => (accessKey !== null ? 'program' : person !== null ? 'person' : 'agent')

function shownTo(rules: MemoryRules, among: readonly string[], { id, package: name, agent, field, subject, ...one }: MemoryRow & Omit<MemoryEntryRow, 'reason' | 'agreedBy'> & Pick<MemoryEntryOfProgram, 'key'>): EntryForProgram {
  const isStandIn = subject.startsWith(HIDDEN) || subject.startsWith(LONG)
  return {
    memory: id, number: one.number, version: one.version, owner: { kind: kindOfField(rules, field ?? '', among) ?? 'area', value: isStandIn ? null : subject }, text: one.text, kind: one.kind, source: one.source, key: one.key,
    at: one.saidAt ?? one.at, writtenAt: one.at, until: one.until, by: writerOf(one), agent: name === '' ? null : { package: name, agent },
  }
}
const versionOf = (one: MemoryEntryRow): EntryVersion => ({ version: one.version, text: one.text, kind: one.kind, saidKind: one.saidKind, source: one.source, at: one.saidAt ?? one.at, writtenAt: one.at, by: writerOf(one), program: one.keyName })

/** The answers in the order of `all`, with no more than `AT_ONCE` on their way. */
async function inTurn<T, R>(all: readonly T[], ask: (one: T) => Promise<R>): Promise<R[]> {
  const found = new Array<R>(all.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, all.length) }, async () => {
    while (next < all.length) {
      const at = next++
      found[at] = await ask(all[at]!)
    }
  }))
  return found
}
