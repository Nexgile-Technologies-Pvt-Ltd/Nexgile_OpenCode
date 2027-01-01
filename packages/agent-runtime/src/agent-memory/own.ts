/**
 * What is kept about whoever is signed in (#2082). The settings of the area say which field of an input names a person, and by what the sign-in
 * service knows this person: by their email address, or by one of their groups. So nobody guesses: a memory about "Mia Meier" is nobody's here.
 *
 * Whoever is looked for comes from the session. No route has a field for it.
 */
import { heldHarms } from '../content-checks/harm/held.ts'
import { addAreaEvent } from '../record/index.ts'
import { type AreaActor, type AreaTx, countEntriesOf, countMemoryProposals, deleteMemoryProposals, endObjection, forgetHiddenValues, getObjection, listEntriesOf, listMemoriesAbout, listOlderVersions, type MemoryAbout, type MemoryEntryKey, type MemoryEntryRow, putObjection } from '../store/index.ts'
import { type BegunDeletion, beginDeletion } from './deletions.ts'
import { type MemoryDeed, type MemoryDesk, type ShownListed, shownListed } from './desk.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import { signsIn } from '../content-checks/signs.ts'
import { type AgentMemoryOptions, subjectOutside, subjectsOf } from './memory.ts'
import { ownProgramFields, spelledFor } from './owners.ts'
import { ProposalDesk, type ShownProposal } from './proposal-desk.ts'

/**
 * How a field names a person. `email`: with the address of the sign-in, in any letters. `group`: whoever is in the group `staff-4711` is the
 * person with the value 4711 when it is `staff-*`.
 */
export type PersonLink = 'email' | { group: string }
/** By the field of the input. A field that is not here is about no person of the company. */
export type MemoryPeople = Readonly<Record<string, readonly PersonLink[]>>

/** Whoever is signed in, as the sign-in service has named them last. */
export interface OwnPerson {
  id: string
  /** Null: the service gives none, or does not say that it is verified. */
  email: string | null
  groups: readonly string[]
}

/** By what somebody is looked for: the value that stands in this field for them. */
export interface OwnValue {
  field: string
  value: string
  by: 'email' | 'group'
}

export interface OwnEntry extends ShownListed {
  /** What stood there before, the newest first. */
  older: Array<Pick<MemoryEntryRow, 'version' | 'text' | 'person' | 'at' | 'keyName' | 'source' | 'saidAt'> & { caseKey: string | null }>
}

/** `harmful`: it can hurt people. `marked`: it looks like an order to an agent. */
export type OwnDeed = MemoryDeed | 'hidden' | 'empty' | 'harmful' | 'marked'

/**
 * A value that looks like another one names nobody: with wide letters, or with signs that nobody sees, `ｍia@acme.test` would be `mia@acme.test` after
 * the content checks, which write such signs as the usual ones.
 */
function plainly(value: string): string | null {
  const one = value.normalize('NFC')
  // the sign for kelvin is a K after both, and was none before
  if (value !== one && value !== value.normalize('NFD')) return null
  return one === one.normalize('NFKC') && !/[\p{C}\p{Default_Ignorable_Code_Point}]/u.test(one) ? one : null
}

/** The values with which these links name this person. A group says one only where something stands in place of the star. */
export function ownValues(people: MemoryPeople, { email, groups }: Pick<OwnPerson, 'email' | 'groups'>): OwnValue[] {
  return Object.entries(people).flatMap(([field, links]) =>
    links.flatMap((link): OwnValue[] => {
      const found = (values: readonly string[], by: OwnValue['by']): OwnValue[] => values.flatMap((one) => { const value = plainly(one); return value === null ? [] : [{ field, value, by }] })
      if (link === 'email') return found(email === null ? [] : [email], 'email')
      const star = link.group.indexOf('*')
      const [start, end] = [link.group.slice(0, star), link.group.slice(star + 1)]
      return found([...new Set(groups)].filter((group) => group.length > start.length + end.length && group.startsWith(start) && group.endsWith(end)).map((group) => group.slice(start.length, group.length - end.length)), 'group')
    }),
  )
}

/** As the values stand in the database: an address that the area hides is there as its digest alone. `isPlain`: this area hides none of them, so nobody has to look. */
export async function aboutValues(options: Pick<AgentMemoryOptions, 'store' | 'content' | 'rulesOf'>, sealer: Sealer, areaId: string, values: readonly OwnValue[], isPlain = false): Promise<MemoryAbout[]> {
  const found: MemoryAbout[] = []
  const rules = options.rulesOf?.(areaId) ?? null
  for (const { field, value, by } of values) {
    const subject = isPlain ? { value, isHidden: false } : await subjectOutside(options, areaId, value)
    // the content checks have made another value of it: that one may be somebody else's
    if (!subject.isHidden && subject.value !== value) continue
    for (const of of [field, ...(rules ? ownProgramFields(rules, field, by) : [])]) {
      for (const one of subjectsOf(sealer, areaId, of, { ...subject, value: spelledFor(of, subject.value) })) found.push({ field: of, subject: one, anyCase: by === 'email' })
    }
  }
  return found
}

export class OwnMemory {
  private readonly sealer: Sealer
  private readonly proposals: ProposalDesk

  constructor(private readonly options: AgentMemoryOptions & Required<Pick<AgentMemoryOptions, 'rulesOf'>> & { desk: MemoryDesk; peopleOf: (areaId: string) => MemoryPeople }) {
    this.sealer = createSealer(options.keys)
    this.proposals = new ProposalDesk(options)
  }

  /** What is kept about them, what was written last first. One more than `limit` when there are more. */
  async list(areaId: string, person: OwnPerson, { after, limit }: { after: ({ at: Date } & MemoryEntryKey) | null; limit: number }): Promise<{ values: OwnValue[]; entries: OwnEntry[]; count: number; held: number; agents: number; /** Since when they want nothing more remembered. */ objectedAt: Date | null }> {
    const { store, clock } = this.options
    const values = ownValues(this.options.peopleOf(areaId), person)
    const about = await this.aboutOf(areaId, values)
    return store.inArea(areaId, async (tx) => {
      const now = clock.now()
      const memories = await listMemoriesAbout(tx, about)
      const counts = await countEntriesOf(tx, memories.map(({ id }) => id), now)
      const filled = new Set(counts.map(({ id }) => id))
      const rows = await listEntriesOf(tx, [...filled], { now, after, limit: limit + 1 })
      const older = Map.groupBy(await listOlderVersions(tx, rows.filter(({ version }) => version > 1).map(({ id, number }) => ({ memory: id, number }))), ({ memory, number }) => `${memory} ${number}`)
      return {
        values,
        entries: rows.map((row) => ({ ...shownListed(row, this.options.rulesOf?.(areaId) ?? null, now), older: (older.get(`${row.id} ${row.number}`) ?? []).map(({ version, text, person: by, at, caseKey, keyName, source, saidAt }) => ({ version, text, person: by, at, caseKey, keyName, source, saidAt })) })),
        count: counts.reduce((sum, one) => sum + one.entries, 0),
        held: counts.reduce((sum, one) => sum + one.held, 0),
        agents: new Set(memories.filter((one) => filled.has(one.id) && one.package !== '').map((one) => `${one.package}/${one.agent}`)).size,
        objectedAt: await this.objectedAt(tx, person, about),
      }
    }, 'memory.own')
  }

  /** What a model has found about them and nobody has answered yet, the newest first. It is no part of the memory, and it is about them all the same. */
  async waiting(areaId: string, person: OwnPerson): Promise<ShownProposal[]> {
    const memories = await this.memoriesOf(areaId, person)
    return memories.length === 0 ? [] : (await this.proposals.list(areaId, { package: null, agent: null, memories }, { after: null, limit: MOST_PROPOSALS }, 'self')).proposals
  }

  /** Says no to one of these. Whether something is remembered about them, others of the area say. */
  async refuse(areaId: string, person: OwnPerson, proposal: string, actor: AreaActor & { id: string }): Promise<MemoryDeed> {
    const deed = await this.proposals.answer(areaId, proposal, { does: 'refuse' }, actor, { memories: await this.memoriesOf(areaId, person), own: true })
    return deed.is === 'refused' ? 'done' : deed.is === 'held' ? 'held' : 'gone'
  }

  /** How many entries are about them, how many proposals, and since when they want nothing more remembered. */
  async count(areaId: string, person: OwnPerson): Promise<{ entries: number; proposals: number; objectedAt: Date | null }> {
    const { store, clock } = this.options
    const about = await this.aboutOf(areaId, ownValues(this.options.peopleOf(areaId), person))
    return store.inArea(areaId, async (tx) => {
      const now = clock.now()
      const memories = (await listMemoriesAbout(tx, about)).map(({ id }) => id)
      const objectedAt = await this.objectedAt(tx, person, about)
      if (memories.length === 0) return { entries: 0, proposals: 0, objectedAt }
      return { entries: (await countEntriesOf(tx, memories, now)).reduce((sum, { entries }) => sum + entries, 0), proposals: await countMemoryProposals(tx, { package: null, agent: null, memories }, now), objectedAt }
    }, 'memory.own')
  }

  /** Everything that is kept about them, for a file. */
  async all(areaId: string, person: OwnPerson): Promise<OwnEntry[]> {
    const found: OwnEntry[] = []
    for (let after: ({ at: Date } & MemoryEntryKey) | null = null; ; ) {
      const { entries } = await this.list(areaId, person, { after, limit: PART })
      const part = entries.slice(0, PART)
      found.push(...part)
      const last = part.at(-1)
      if (entries.length <= PART || !last) return found
      after = { at: last.at, memory: last.id, number: last.number }
    }
  }

  /** Puts an entry about them right. What an agent may not remember, they cannot write either. */
  async correct(areaId: string, person: OwnPerson, { memory, number, version }: MemoryEntryKey & { version: number }, text: string, actor: AreaActor & { id: string }): Promise<OwnDeed> {
    if (!(await this.isTheirs(areaId, person, memory))) return 'gone'
    // the sign of a hidden value belongs to one case: here it is no order to an agent, and it is not remembered all the same
    if (signsIn(text).length > 0) return 'hidden'
    const wrong = await this.wrongIn(areaId, text)
    return wrong ?? this.options.desk.correct(areaId, memory, { number, version }, { text, reason: null }, actor, 'self')
  }

  async delete(areaId: string, person: OwnPerson, { memory, number, version }: MemoryEntryKey & { version: number }, actor: AreaActor & { id: string }): Promise<MemoryDeed> {
    return (await this.isTheirs(areaId, person, memory)) ? this.options.desk.delete(areaId, memory, { number, version }, null, actor, 'self') : 'gone'
  }

  /** Deletes everything that is kept about them. Null: there is nothing. */
  async deleteAll(areaId: string, person: OwnPerson, actor: AreaActor & { id: string }): Promise<BegunDeletion | null> {
    const memories = await this.memoriesOf(areaId, person)
    return memories.length === 0 ? null : beginDeletion(this.options, areaId, { memories }, { what: 'own', reason: '', actor })
  }

  /**
   * From now on neither an agent nor a program writes anything new about them. What is there stays until they delete it, and what waits for the yes of
   * somebody else goes. `unknown`: the area has no field that says who they are, so nobody could keep to it.
   */
  async object(areaId: string, person: OwnPerson, actor: AreaActor & { id: string }): Promise<'done' | 'there' | 'unknown'> {
    const { store, clock } = this.options
    const about = await this.aboutOf(areaId, ownValues(this.options.peopleOf(areaId), person))
    if (about.length === 0) return 'unknown'
    return store.inArea(areaId, async (tx) => {
      const before = await getObjection(tx, person.id)
      // pressed twice at the same moment, the second one waits here and adds nothing
      const added = await putObjection(tx, person.id, about, before?.at ?? clock.now())
      if (before || added === 0) return 'there'
      const proposals = await deleteMemoryProposals(tx, (await listMemoriesAbout(tx, about)).map(({ id }) => id))
      await addAreaEvent(tx, clock, { type: 'memory.objected', v: 1, actor, details: { ...(proposals > 0 && { proposals }), own: true } })
      return 'done'
    }, 'memory.object')
  }

  /** Something may be remembered about them again. False: they had not objected. */
  async endObjection(areaId: string, person: OwnPerson, actor: AreaActor & { id: string }): Promise<boolean> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      if (!(await endObjection(tx, person.id))) return false
      await addAreaEvent(tx, clock, { type: 'memory.objection_ended', v: 1, actor, details: { own: true } })
      return true
    }, 'memory.end_objection')
  }

  /** Whoever has another address since then, or came into another group, has objected under that one too. */
  private async objectedAt(tx: AreaTx, person: OwnPerson, about: readonly MemoryAbout[]): Promise<Date | null> {
    const objection = await getObjection(tx, person.id)
    if (!objection) return null
    const known = new Set(objection.values.map(({ field, subject }) => `${field} ${subject}`))
    if (about.some(({ field, subject }) => !known.has(`${field} ${subject}`))) await putObjection(tx, person.id, about, objection.at)
    return objection.at
  }

  private async memoriesOf(areaId: string, person: OwnPerson): Promise<string[]> {
    const about = await this.aboutOf(areaId, ownValues(this.options.peopleOf(areaId), person))
    return (await this.options.store.inArea(areaId, (tx) => listMemoriesAbout(tx, about), 'memory.own')).map(({ id }) => id)
  }

  private async isTheirs(areaId: string, person: OwnPerson, memory: string): Promise<boolean> {
    return (await this.memoriesOf(areaId, person)).includes(memory)
  }

  private aboutOf(areaId: string, values: readonly OwnValue[]): Promise<MemoryAbout[]> {
    return aboutValues(this.options, this.sealer, areaId, values)
  }

  private async wrongIn(areaId: string, text: string): Promise<'harmful' | 'marked' | null> {
    const { store, content } = this.options
    const caseId = `memory-${Bun.randomUUIDv7()}`
    try {
      const checked = await content.check({ areaId, caseId, place: 'input', value: text })
      return heldHarms(checked).length > 0 ? 'harmful' : checked.raisesApproval ? 'marked' : null
    } finally {
      await store.inArea(areaId, (tx) => forgetHiddenValues(tx, caseId), 'memory.forget')
    }
  }
}

const PART = 200
/** More than wait in the memories of all agents about one person. */
const MOST_PROPOSALS = 1_000
