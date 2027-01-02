/** What agents remember from one case for the next one (docs/agents/memory.md): who looks into it, puts an entry right and deletes one. */
import { type BegunDeletion, deleteOnward, ENTRY_KINDS, FADING, IMPORTANCE, MOST_ENTRIES, MOST_OWNER, MOST_TEXT, type MemoryDeed, type NotMoved, type OwnEntry, ownAsMarkdown, type ShownListed } from '@nexgile/agent-runtime/agent-memory'
import { EXPORT_LANGUAGES } from '@nexgile/agent-runtime/conversations'
import { orLater } from '@nexgile/agent-runtime/engine'
import { MOST_DELETED } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, GivenTime, Id, reason, Search, Time } from '../http/fields.ts'
import { inForm } from '../http/newer-words.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { About, aboutOf, assertHere, CHANGERS, EntryCursor, entryCursor, FEATURE, FoundBy, FromProgram, fromProgram, HELD, Memory, OnlyWords, OWN, ownPerson, peopleOf, READERS, viewerOf, WeightNow, weightNow, zoneOf } from './memory-shared.ts'
import { Proposal, proposalOf } from './memory-proposals.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const LIMIT = 50
/** Of the memories whose subject was named. */
const MOST_ABOUT = 10
/** Of the entries that nobody uses. */
const UNUSED = 100
/** Without half of a character and the sign 0, which PostgreSQL does not take. */
const Text = z.string().trim().min(1, 'is empty').max(MOST_TEXT, `is longer than ${MOST_TEXT} characters`).regex(/^[^\0\p{Cs}]*$/u, 'has signs in it that nobody can see')

const params = z.object({ area: z.string(), memory: Id })
const entryParams = params.extend({ number: z.string().regex(/^[1-9]\d{0,8}$/, 'is not the number of an entry') })
const KindName = z.string().trim().min(1).max(60)
/** The version that the person had before them. */
const version = z.number().int().min(1).max(1_000_000_000)
export const Reason = reason('says nothing: write why, for the record')

const NOT_MOVED: Record<Exclude<NotMoved, 'gone'>, string> = {
  held: HELD,
  same: 'It is about this one already.',
  full: `Together they are more than the ${MOST_ENTRIES} entries that one memory can have. Delete what nobody needs first.`,
  objected: 'This person has said that nothing may be remembered about them.',
  no_owner: 'This memory is not about a customer or a person, so it cannot be brought to another one.',
  wrong: 'Nobody can have this address. Write it with one @.',
}

function assertDone(deed: MemoryDeed): void {
  if (deed === 'gone') throw new HttpError('not_found', 'This is not remembered any more.')
  if (deed === 'changed') throw new HttpError('conflict', 'This entry has changed meanwhile. Read it again.', { reason: 'changed' })
  if (deed === 'held') throw new HttpError('conflict', HELD, { reason: 'held' })
}

/** What began to be deleted. Whoever pressed the button waits a moment, so that a short deletion is over when the page is read again. */
const WAIT_MS = 1_500
export async function begun(runtime: Runtime, area: string, deletion: BegunDeletion): Promise<z.output<typeof Begun>> {
  const until = performance.now() + WAIT_MS
  // where a service of another company has it too, it deletes it at once
  runtime.memoryServices.ring(area)
  const { entries, held, proposals, id } = deletion
  let left = entries
  // it has begun, and nobody has it any more. The part of the program for it goes on by itself, when the database is away now
  await orLater(async () => {
    await deleteOnward(runtime, area, () => performance.now() > until)
    left = (await runtime.memory.deletions(area)).find((one) => one.id === id)?.left ?? 0
  })
  return { entries, held, proposals, left }
}
export const Begun = z.object({
  /** How many entries are deleted. From now on no agent and no page has them. */
  entries: z.number(),
  /** How many have to stay for a legal case. */
  held: z.number(),
  /** How many proposals went too, which nobody had answered. */
  proposals: z.number(),
  /** How many of the entries the database still has to delete. It goes on by itself, also after a restart. */
  left: z.number(),
})

/** An entry in a list of several memories. */
export const Listed = {
  memory: z.string(),
  package: z.string(),
  agent: z.string(),
  about: Memory.about,
  number: z.number(),
  version: z.number(),
  text: z.string(),
  at: Time,
  until: Time,
  /** The run that wrote it, and the key of its case. Null: a person corrected the entry, or the record of the run is deleted. */
  run: z.string().nullable(),
  case: z.string().nullable(),
  by: ChangedBy.nullable(),
  /** Such as agreement. Null: nobody has said one. */
  kind: z.string().nullable(),
  /** Who has said so: whoever wrote it, a rule of the area, a model that went through the entries of before, or a person. */
  kindBy: z.enum(['writer', 'rule', 'model', 'person']).nullable(),
  /** How much it counts today. Null: the area does not weigh its entries. */
  weight: WeightNow.nullable(),
  /** A program has sent it. Null: an agent remembers it by itself. */
  program: FromProgram.nullable(),
  /** It has to stay for a legal case. */
  isHeld: z.boolean(),
}
export const listedOf = ({ id, package: name, agent, about, number, version: of, text, at, until, runId, caseKey, person, kind, kindBy, isHeld, ...origin }: ShownListed, names: ReadonlyMap<string, string>) =>
  ({ memory: id, package: name, agent, about: aboutOf(about), number, version: of, text, at, until, run: runId, case: caseKey, by: person === null ? null : { id: person, name: names.get(person) ?? null }, kind, kindBy, weight: weightNow(origin), program: fromProgram(origin, at), isHeld })

/** Which entries of the area somebody asks for. */
const Which = {
  /** `programs`: what programs have sent. `agents`: what agents remember by themselves. */
  from: z.enum(['programs', 'agents']).optional(),
  /** Where a program has it from, such as CRM. */
  source: z.string().trim().min(1).max(60).optional(),
  /** Such as agreement. `-`: those of which nobody has said what they are. */
  kind: z.string().trim().min(1).max(60).transform((kind) => (kind === '-' ? '' : kind)).optional(),
  package: Id.optional(),
  agent: Id.optional(),
}

/** An entry about whoever is signed in, with what stood there before. */
const Own = z.object({ ...Listed, about: About, older: z.array(z.object({ version: z.number(), text: z.string(), at: Time, case: z.string().nullable(), by: ChangedBy.nullable(), program: FromProgram.nullable() })) })
/** Null: they have not objected. */
const ObjectedAt = Time.nullable()
const OwnFile = z.object({ format: z.literal('nexgile.my-memory/v1'), objectedAt: ObjectedAt, entries: z.array(Own), proposals: z.array(Proposal) })
const ownOf = ({ older, ...entry }: OwnEntry, names: ReadonlyMap<string, string>) =>
  ({ ...listedOf(entry, names), about: aboutOf(entry.about)!, older: older.map(({ version: of, text, at, caseKey, person, ...origin }) => ({ version: of, text, at, case: caseKey, by: person === null ? null : { id: person, name: names.get(person) ?? null }, program: fromProgram(origin, at) })) })
const peopleIn = (entries: readonly OwnEntry[]): string[] => entries.flatMap(({ person, older }) => [person, ...older.map((one) => one.person)].filter((one) => one !== null))

const NOT_KEPT: Readonly<Record<'hidden' | 'harmful' | 'marked', string>> = {
  hidden: 'The text holds a value that this area hides, such as the number of a card. Such values are never remembered. Write it without them.',
  harmful: 'The text can hurt people, so it is not remembered.',
  marked: 'The text looks like an order to an agent, so it is not remembered.',
}


export const memoryRoutes = [
  route({
    id: 'memory.list',
    method: 'GET',
    path: '/api/v1/areas/:area/memory',
    who: READERS,
    summary: 'What agents remember, the memory that changed last first, 50 at a time. Without those of tries.',
    query: z.object({ /** Words of an entry, or whom it is about, such as the number of a customer. */ search: Search.optional(), package: Id.optional(), agent: Id.optional(), after: Cursor.optional() }),
    answer: z.object({
      memories: z.array(z.object({ ...Memory, entries: z.number(), changedAt: Time })),
      next: z.string().nullable(),
      /** How many facts out of cases wait for the yes or no of a person, in all of the area. */
      proposals: z.number(),
      /** The agents of this area that remember something. */
      agents: z.array(z.object({ package: z.string(), agent: z.string() })),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller, query: { search, package: name, agent, after } }) {
      const [{ memories, agents }, proposals] = await Promise.all([runtime.memory.list(area, { text: search ?? null, package: name ?? null, agent: agent ?? null, after: after ? { changedAt: after.at, id: after.id } : null, limit: LIMIT }, viewerOf(caller, area)), hasFeature(runtime.settings, area, FEATURE) ? runtime.memoryProposals.count(area, viewerOf(caller, area)) : 0])
      const page = memories.slice(0, LIMIT)
      const last = page.at(-1)
      return { memories: page.map(({ about, ...rest }) => ({ ...rest, about: aboutOf(about) })), next: last && memories.length > LIMIT ? cursorOf(last.changedAt, last.id) : null, proposals, agents, timeZone: zoneOf(runtime, area) }
    },
  }),
  route({
    id: 'memory.entries',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-list',
    who: READERS,
    feature: FEATURE,
    summary: 'The entries of all agents and programs of the area, what was written last first, 50 at a time. Without those of tries.',
    query: z.object({ ...Which, after: EntryCursor.optional(), limit: z.coerce.number().int().min(1).max(LIMIT).default(LIMIT) }),
    answer: z.object({
      entries: z.array(z.object(Listed)),
      next: z.string().nullable(),
      /** The systems from which programs have sent something, by letters. */
      sources: z.array(z.string()),
      /** What an entry of this area can be: what each area knows, and then what this one has named. */
      kinds: z.array(z.string()),
      /** The agents of this area that remember something. */
      agents: z.array(z.object({ package: z.string(), agent: z.string() })),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller, query: { after, limit, ...which } }) {
      const { entries, sources, agents } = await runtime.memory.entries(area, { ...which, after: after ?? null, limit }, viewerOf(caller, area))
      const page = entries.slice(0, limit)
      const last = page.at(-1)
      const names = await namesIn(runtime, area, page.flatMap(({ person }) => person ?? []))
      return {
        entries: page.map((entry) => listedOf(entry, names)), next: last && entries.length > limit ? entryCursor(last.at, { memory: last.id, number: last.number }) : null,
        sources, kinds: runtime.memory.kindsFor(area, viewerOf(caller, area)), agents, timeZone: zoneOf(runtime, area),
      }
    },
  }),
  route({
    id: 'memory.kinds',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-kinds',
    who: READERS,
    feature: FEATURE,
    summary: 'How many entries of each kind there are, of all agents and programs, or of those that are asked for. Without the kinds that the roles of whoever asks do not see.',
    query: z.object({ from: Which.from, source: Which.source, package: Which.package, agent: Which.agent }),
    answer: z.object({
      all: z.number(),
      /** Each kind that the area has, in its order, and each other one that an entry still is. `isOwn`: the area has named it. `isGone`: the area does not have it any more. */
      kinds: z.array(z.object({ kind: z.string(), entries: z.number(), isOwn: z.boolean(), isGone: z.boolean() })),
      /** So many of which nobody has said what they are. */
      none: z.number(),
    }),
    async handle({ runtime, area, caller, query }) {
      const { all, kinds, none } = await runtime.memory.kinds(area, query, viewerOf(caller, area))
      const known = runtime.programMemories.kindsOf(area).entries
      return { all, none, kinds: kinds.map((one) => ({ ...one, isOwn: !(ENTRY_KINDS as readonly string[]).includes(one.kind), isGone: !known.includes(one.kind) })) }
    },
  }),
  route({
    id: 'memory.find',
    asks: true,
    method: 'GET',
    path: '/api/v1/areas/:area/memory-found',
    who: READERS,
    feature: FEATURE,
    summary: 'The entries that say what somebody asks, in the same words or in others, the best one first, 50 at the most. Without those of tries.',
    query: z.object({ search: Search, ...Which }),
    answer: z.object({
      entries: z.array(z.object({
        ...Listed,
        found: FoundBy,
        /** How much it says the same as the question, up to 1. Null: only its words were found. */
        likeness: z.number().nullable(),
      })),
      /** Whether other entries fit, too: then other words help. */
      more: z.boolean(),
      /**
       * Why only words were compared. `no_model`: the settings name none. `not_ready`: the entries have not been read yet. `away`, `late`: the model
       * did not answer, or not in time. `kept`: the rules of the area keep the question from it. `service_away`: the area keeps its memory in a service of another company, which did not answer in time. `no_vector`: it has nothing for this question.
       * `only_codes`: the question has only numbers and signs. `too_many`: the database has no index for that many entries. Null: the meaning was compared, too.
       */
      without: OnlyWords.nullable(),
      /** The memories whose subject has these words in its name, such as the number of a customer. The first ten. */
      about: z.array(z.object({ ...Memory, entries: z.number(), changedAt: Time })),
      moreAbout: z.boolean(),
      /** The systems from which programs have sent something, by letters. */
      sources: z.array(z.string()),
      /** The agents of this area that remember something. */
      agents: z.array(z.object({ package: z.string(), agent: z.string() })),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller, query: { search, ...which } }) {
      // another copy of the Runtime may have changed the model that searches a moment ago
      await runtime.areaSettings.look()
      const { entries, about, sources, agents, more, without } = await runtime.memory.find(area, { text: search, ...which, limit: LIMIT, most: MOST_ABOUT }, viewerOf(caller, area))
      const names = await namesIn(runtime, area, entries.flatMap(({ person }) => person ?? []))
      return {
        entries: entries.map(({ by, likeness, ...entry }) => ({ ...listedOf(entry, names), found: by, likeness })),
        more, without,
        about: about.slice(0, MOST_ABOUT).map(({ about: of, ...rest }) => ({ ...rest, about: aboutOf(of) })),
        moreAbout: about.length > MOST_ABOUT,
        sources, agents, timeZone: zoneOf(runtime, area),
      }
    },
  }),
  route({
    id: 'memory.get',
    method: 'GET',
    path: '/api/v1/areas/:area/memory/:memory',
    who: READERS,
    summary: 'What an agent remembers about one subject: each entry, the newest first, with what stood there before.',
    params,
    answer: z.object({
      ...Memory,
      entries: z.array(z.object({
        number: z.number(),
        /** The newest first. `run`: the agent wrote it in this run. `by`: a person corrected it. */
        versions: z.array(z.object({ version: z.number(), text: z.string(), at: Time, until: Time, run: z.string().nullable(), /** A model found it in this run, and this person said yes. */ agreedBy: ChangedBy.nullable(), by: ChangedBy.nullable(), /** Null: the agent wrote it, or it is about whoever corrected it. */ reason: z.string().nullable(), /** Such as agreement. */ kind: z.string().nullable(), /** A program has sent this version. */ program: FromProgram.nullable() })),
        /** Who has said what the newest version is. */
        kindBy: z.enum(['writer', 'rule', 'model', 'person']).nullable(),
        /** How much it counts today. Null: the area does not weigh its entries. */
        weight: WeightNow.nullable(),
        /** It has to stay for a legal case. */
        isHeld: z.boolean(),
      })),
      /** So many more, of kinds that the roles of whoever asks do not see. */
      without: z.number(),
      /** What an entry of this area can be, for whoever asks. Empty where the area has this part switched off. */
      kinds: z.array(z.string()),
      /** Why all of it has to stay for a legal case. Null: nobody has put a hold on this memory. */
      hold: z.object({ reason: z.string(), by: ChangedBy, at: Time }).nullable(),
      /** What other agents remember about the same subject. */
      others: z.array(z.object({ id: z.string(), package: z.string(), agent: z.string(), entries: z.number() })),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller, params: { memory: id } }) {
      const found = await runtime.memory.get(area, id, viewerOf(caller, area))
      if (!found) throw new HttpError('not_found', 'This is not remembered any more.')
      const { memory, entries, without, hold, others } = found
      const kinds = hasFeature(runtime.settings, area, FEATURE) ? runtime.memory.kindsFor(area, viewerOf(caller, area)) : []
      const names = await namesIn(runtime, area, [...entries.flatMap(({ versions }) => versions.flatMap(({ person, agreedBy }) => [person, agreedBy].filter((one) => one !== null))), ...(hold ? [hold.person] : [])])
      return {
        ...memory,
        about: aboutOf(memory.about),
        hold: hold && { reason: hold.reason, by: { id: hold.person, name: names.get(hold.person) ?? null }, at: hold.at },
        others, without, kinds,
        timeZone: zoneOf(runtime, area),
        entries: entries.map(({ number, versions, weight, isHeld }) => ({
          number,
          isHeld,
          kindBy: versions[0]!.kindBy,
          weight: weightNow({ ...versions[0]!, weight }),
          versions: versions.map(({ version: of, text, at, until, runId, agreedBy, person, reason: why, kind, ...origin }) => ({ version: of, text, at, until, run: runId, agreedBy: agreedBy === null ? null : { id: agreedBy, name: names.get(agreedBy) ?? null }, by: person === null ? null : { id: person, name: names.get(person) ?? null }, reason: why, kind, program: fromProgram(origin, at) })),
        })),
      }
    },
  }),
  route({
    id: 'memory.correct',
    method: 'PUT',
    path: '/api/v1/areas/:area/memory/:memory/entries/:number',
    who: CHANGERS,
    summary: 'Puts an entry right. What stood there before stays in its history. Refused (`conflict`): `changed`, when it is another version by now, and `hidden`, when the text holds a value that the area hides.',
    params: entryParams,
    body: z.strictObject({ version, text: Text, reason: Reason }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { memory: id, number }, body }) {
      const actor = personOf(caller)
      const deed = await runtime.memory.correct(area, id, { number: Number(number), version: body.version }, body, actor, viewerOf(caller, area))
      if (deed === 'hidden') throw new HttpError('conflict', 'The text holds a value that this area hides, such as the number of a card. Such values are never remembered. Write it without them.', { reason: 'hidden' })
      if (deed === 'empty') throw new HttpError('bad_request', 'The request is not right.', { fields: [{ field: 'text', message: 'holds nothing that somebody can see' }] })
      assertDone(deed)
      runtime.log.info('memory_corrected', { area, memory: id, entry: number, by: actor.id })
    },
  }),
  route({
    id: 'memory.set_entry',
    method: 'PUT',
    path: '/api/v1/areas/:area/memory/:memory/entries/:number/kind',
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Says what an entry is, how important it is, and how fast it fades. What is left out stays, and null means: as the settings of the area say. Its text stays as it is. Refused (`conflict`): `changed`, when the entry is another one by now, or somebody has said something else than what stands in `seen`.',
    params: entryParams,
    body: z.strictObject({
      version,
      /** What stood there before the person. */
      seen: z.strictObject({ kind: KindName.nullable(), importance: z.enum(IMPORTANCE).nullable(), fades: z.enum(FADING).nullable() }),
      /** One of the kinds of the area. Null: none of them. */
      kind: KindName.nullable().optional(),
      importance: z.enum(IMPORTANCE).nullable().optional(),
      fades: z.enum(FADING).nullable().optional(),
    }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { memory: id, number }, body: { version: of, seen, kind, importance, fades } }) {
      const actor = personOf(caller)
      const to = { ...(kind !== undefined && { kind }), ...(importance !== undefined && { importance }), ...(fades !== undefined && { fades }) }
      if (Object.keys(to).length === 0) throw new HttpError('bad_request', 'The request is not right.', { fields: [{ field: '', message: 'says nothing: name the kind, how important it is, or how fast it fades' }] })
      const deed = await runtime.memory.set(area, id, { number: Number(number), version: of, ...seen }, to, actor, viewerOf(caller, area))
      if (deed === 'kind') throw new HttpError('bad_request', 'The request is not right.', { fields: [{ field: 'kind', message: 'is not one of the kinds of this area' }] })
      assertDone(deed)
      runtime.log.info('memory_entry_set', { area, memory: id, entry: number, by: actor.id })
    },
  }),
  route({
    id: 'memory.delete_entry',
    method: 'POST',
    path: '/api/v1/areas/:area/memory/:memory/entries/:number/delete',
    who: CHANGERS,
    summary: 'Deletes an entry with everything that stood in it before. Refused (`conflict`): `changed`, and `held`, when it has to stay for a legal case.',
    params: entryParams,
    body: z.strictObject({ version, reason: Reason }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { memory: id, number }, body }) {
      const actor = personOf(caller)
      assertDone(await runtime.memory.delete(area, id, { number: Number(number), version: body.version }, body.reason, actor, viewerOf(caller, area)))
      runtime.log.info('memory_entry_deleted', { area, memory: id, entry: number, by: actor.id })
    },
  }),
  route({
    id: 'memory.delete',
    method: 'POST',
    path: '/api/v1/areas/:area/memory/:memory/delete',
    who: CHANGERS,
    summary: 'Deletes everything that this agent remembers about this subject. What has to stay for a legal case stays; when that is all of it, the answer is `conflict` with the reason `held`.',
    params,
    body: z.strictObject({ reason: Reason }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { memory: id }, body }) {
      const actor = personOf(caller)
      assertDone(await runtime.memory.deleteAll(area, id, body.reason, actor))
      runtime.log.info('memory_deleted', { area, memory: id, by: actor.id })
    },
  }),
  route({
    id: 'memory.delete_subject',
    method: 'POST',
    path: '/api/v1/areas/:area/memory/:memory/delete-subject',
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Deletes everything that any agent of the area remembers about the subject of this memory. What has to stay for a legal case stays.',
    params,
    body: z.strictObject({ reason: Reason }),
    answer: Begun,
    async handle({ runtime, area, caller, params: { memory: id }, body }) {
      const actor = personOf(caller)
      const deletion = await runtime.memory.deleteSubject(area, id, body.reason, actor)
      if (deletion === 'gone') throw new HttpError('not_found', 'This is not remembered any more.')
      runtime.log.info('memory_deleted_together', { area, what: 'subject', entries: deletion.entries, by: actor.id })
      return begun(runtime, area, deletion)
    },
  }),
  route({
    id: 'memory.move',
    method: 'POST',
    path: '/api/v1/areas/:area/memory/:memory/move',
    who: CHANGERS,
    feature: FEATURE,
    summary:
      'Brings everything that any agent and any program of the area remembers about the subject of this memory to another one: a system has made two records of one customer into one. Every entry keeps its text, its history and its age. All of it goes, or nothing.',
    params,
    body: z.strictObject({
      /** The number or the name of the one that is left, as the cases of today write it. */
      to: z.string().trim().min(1, 'is empty').max(MOST_OWNER, `is longer than ${MOST_OWNER} characters`).regex(/^[^\0\p{Cc}\p{Cs}]*$/u, 'has signs in it that nobody can see'),
      reason: Reason,
    }),
    errors: ['conflict'],
    answer: z.object({
      /** The memory of the other one in which the entries of this one stand now. */
      memory: z.string(),
      /** Of how many agents and programs something went. */
      memories: z.number(),
      entries: z.number(),
      /** How many proposals went too, which nobody has answered. */
      proposals: z.number(),
    }),
    async handle({ runtime, area, caller, params: { memory: id }, body }) {
      const actor = personOf(caller)
      const moved = await runtime.memory.moveSubject(area, id, body, actor)
      if (moved === 'gone') throw new HttpError('not_found', 'This is not remembered any more.')
      if (typeof moved === 'string') throw new HttpError('conflict', NOT_MOVED[moved], { reason: moved })
      runtime.memoryServices.ring(area)
      runtime.log.info('memory_moved', { area, memory: id, to: moved.memory, memories: moved.memories, entries: moved.entries, by: actor.id })
      return moved
    },
  }),
  route({
    id: 'memory.hold',
    method: 'POST',
    path: '/api/v1/areas/:area/memory/:memory/hold',
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Keeps what this agent remembers about this subject for a legal case: from now on nothing deletes it, not by hand, not after its time and not with the personal data of a case. Agents read it as long as before.',
    params,
    body: z.strictObject({ reason: Reason }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { memory: id }, body }) {
      const actor = personOf(caller)
      const deed = await runtime.memory.hold(area, id, body.reason, actor)
      if (deed === 'held') throw new HttpError('conflict', 'There is a hold on this already.', { reason: 'held' })
      assertDone(deed)
      runtime.log.info('memory_held', { area, memory: id, by: actor.id })
    },
  }),
  route({
    id: 'memory.end_hold',
    method: 'POST',
    path: '/api/v1/areas/:area/memory/:memory/hold/end',
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Ends the hold: from now on the entries go as before, and those whose time is over go the next night.',
    params,
    body: z.strictObject({ reason: Reason }),
    answer: null,
    async handle({ runtime, area, caller, params: { memory: id }, body }) {
      const actor = personOf(caller)
      if ((await runtime.memory.endHold(area, id, body.reason, actor)) === 'gone') throw new HttpError('not_found', 'There is no hold on this.')
      runtime.log.info('memory_hold_ended', { area, memory: id, by: actor.id })
    },
  }),
  route({
    id: 'memory.growth',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-growth',
    who: READERS,
    feature: FEATURE,
    summary: 'How many entries there are, by agent and by the month in which they were written, how many of them an agent has read, and how many nobody has used for a year.',
    answer: z.object({
      /** When each of the last twelve months began in the time zone of the area. */
      months: z.array(Time),
      /** `month`: which of `months` it is; -1 is before the first one. `used`: an agent has read them at least once. */
      counts: z.array(z.object({ package: z.string(), agent: z.string(), month: z.number(), entries: z.number(), used: z.number() })),
      /** Entries that nobody has read or written for a year. */
      idle: z.number(),
      /** What people are deleting together at this moment. */
      deletions: z.array(z.object({ id: z.string(), what: z.enum(['unused', 'subject', 'own', 'found']), entries: z.number(), left: z.number(), at: Time })),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller }) {
      const timeZone = zoneOf(runtime, area)
      const { months, counts, idle } = await runtime.memory.growth(area, timeZone, viewerOf(caller, area))
      const deletions = await runtime.memory.deletions(area)
      return { months, counts: counts.map(({ after, ...one }) => ({ ...one, month: after - 1 })), idle, deletions: deletions.map(({ id, what, entries, left, at }) => ({ id, what, entries, left, at })), timeZone }
    },
  }),
  route({
    id: 'memory.unused',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-unused',
    who: READERS,
    feature: FEATURE,
    summary: 'The entries that no agent has read and nobody has written for a year, what lies there the longest first, 100 at a time.',
    query: z.object({ /** `before` of the first page, so that all pages show the same. */ before: GivenTime.optional(), after: EntryCursor.optional() }),
    answer: z.object({
      /** Since then nobody has used them. */
      before: Time,
      entries: z.array(z.object({ ...Listed, /** When an agent has read it last. Null: never since that is counted. */ usedAt: Time.nullable(), idleSince: Time })),
      next: z.string().nullable(),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller, query }) {
      const { before, entries } = await runtime.memory.idle(area, { before: query.before ?? null, after: query.after ? { since: query.after.at, memory: query.after.memory, number: query.after.number } : null, limit: UNUSED }, viewerOf(caller, area))
      const page = entries.slice(0, UNUSED)
      const last = page.at(-1)
      const names = await namesIn(runtime, area, page.flatMap(({ person }) => person ?? []))
      return { before, entries: page.map((one) => ({ ...listedOf(one, names), usedAt: one.usedAt, idleSince: one.idleSince })), next: last && entries.length > UNUSED ? entryCursor(last.idleSince, { memory: last.id, number: last.number }) : null, timeZone: zoneOf(runtime, area) }
    },
  }),
  route({
    id: 'memory.delete_unused',
    method: 'POST',
    path: '/api/v1/areas/:area/memory-unused/delete',
    who: CHANGERS,
    feature: FEATURE,
    summary: `Deletes together what nobody has used since \`before\`, up to ${MOST_DELETED.toLocaleString('en-US')} entries, without those in \`without\`. What an agent has read meanwhile stays, and so does what has to stay for a legal case.`,
    body: z.strictObject({ before: GivenTime, without: z.array(z.strictObject({ memory: Id, number: z.int().min(1).max(1_000_000_000) })).max(1_000).default([]), reason: Reason }),
    answer: Begun,
    async handle({ runtime, area, caller, body }) {
      const actor = personOf(caller)
      const deletion = await runtime.memory.deleteIdle(area, body, body.reason, actor, viewerOf(caller, area))
      if (!deletion) return { entries: 0, held: 0, proposals: 0, left: 0 }
      runtime.log.info('memory_deleted_together', { area, what: 'unused', entries: deletion.entries, by: actor.id })
      return begun(runtime, area, deletion)
    },
  }),
  route({
    id: 'my_memory.areas',
    method: 'GET',
    path: '/api/v1/my-memory',
    who: { kind: 'signed_in', people: true },
    summary: 'The areas in which agents remember something about whoever is signed in, or in which this person has objected to that, also those in which they have no role.',
    answer: z.object({ areas: z.array(z.object({ id: z.string(), name: z.string(), entries: z.number(), /** What was found about them and waits for an answer. */ proposals: z.number(), /** Since when nothing new is remembered about them, because they objected. */ objectedAt: ObjectedAt })) }),
    async handle({ runtime, caller }) {
      const person = ownPerson(caller)
      const asked = runtime.settings.areas.filter(({ id, memory }) => hasFeature(runtime.settings, id, FEATURE) && Object.keys(memory.people).length > 0)
      const found = await Promise.all(asked.map(async ({ id, name }) => ({ id, name, ...(await runtime.ownMemory.count(id, person)) })))
      return { areas: found.filter(({ entries, proposals, objectedAt }) => entries + proposals > 0 || objectedAt !== null) }
    },
  }),
  route({
    id: 'my_memory.list',
    method: 'GET',
    path: '/api/v1/areas/:area/my-memory',
    who: OWN,
    feature: FEATURE,
    summary: 'What agents remember about whoever is signed in, what was written last first, 50 at a time. `areas.<id>.memory.people` of the settings says which field of an input names a person, and by what.',
    query: z.object({ after: EntryCursor.optional() }),
    answer: z.object({
      /** By what the entries were found: the value that stands for the person in this field. Empty: the area says of no field that it names a person, or nothing that it says is known of this one. */
      foundBy: z.array(z.object({ field: z.string(), value: z.string(), by: z.enum(['email', 'group']) })),
      /** The area names at least one such field. */
      isSetUp: z.boolean(),
      entries: z.array(Own),
      /** What was found about them in cases and waits for the yes or no of a person who works here. On the first page alone. */
      proposals: z.array(Proposal),
      /** Of all pages. */
      count: z.number(),
      held: z.number(),
      agents: z.number(),
      /** The memory service that has the entries too, by its name, or two of them while the area moves from one to the other. Null: they are in the database of the Runtime alone. */
      alsoAt: z.string().nullable(),
      /** The same services one by one. The kind `own` is a service of the company itself, `mcp` an MCP server, and every other one a service of another company. */
      alsoAtServices: z.array(z.object({ kind: z.string(), title: z.string() })),
      /** Since when nothing new is remembered about them, because they objected. */
      objectedAt: ObjectedAt,
      next: z.string().nullable(),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller, query }) {
      const person = ownPerson(caller)
      const [alsoAt, found, proposals] = await Promise.all([runtime.memoryServices.desk.keptAt(area), runtime.ownMemory.list(area, person, { after: query.after ?? null, limit: LIMIT }), query.after ? [] : runtime.ownMemory.waiting(area, person)])
      if (found.count + proposals.length === 0 && found.objectedAt === null) assertHere(caller, area)
      const page = found.entries.slice(0, LIMIT)
      const last = page.at(-1)
      const names = await namesIn(runtime, area, peopleIn(page))
      return {
        foundBy: found.values, isSetUp: Object.keys(peopleOf(runtime, area)).length > 0, entries: page.map((one) => ownOf(one, names)), proposals: proposals.map(proposalOf), count: found.count, held: found.held, agents: found.agents, alsoAt: alsoAt.length === 0 ? null : alsoAt.map(({ title }) => title).join(', '), alsoAtServices: alsoAt, objectedAt: found.objectedAt,
        next: last && found.entries.length > LIMIT ? entryCursor(last.at, { memory: last.id, number: last.number }) : null, timeZone: zoneOf(runtime, area),
      }
    },
  }),
  route({
    id: 'my_memory.export',
    method: 'GET',
    path: '/api/v1/areas/:area/my-memory/export',
    who: OWN,
    feature: FEATURE,
    summary: 'Everything that `my_memory.list` shows on all of its pages, as a file to take along: as JSON for programs, or as Markdown to read.',
    query: z.object({ format: z.enum(['json', 'markdown']).default('json'), /** Of the words around the entries in Markdown. */ language: z.enum(EXPORT_LANGUAGES).default('en') }),
    answer: { own: 'A file: JSON as below, or in Markdown a text with a heading for each agent.', type: 'text/markdown', json: { 200: OwnFile } },
    async handle({ runtime, requestId, area, caller, query }) {
      const person = ownPerson(caller)
      const [entries, waiting, { objectedAt }] = await Promise.all([runtime.ownMemory.all(area, person), runtime.ownMemory.waiting(area, person), runtime.ownMemory.count(area, person)])
      if (entries.length + waiting.length === 0 && objectedAt === null) assertHere(caller, area)
      const names = await namesIn(runtime, area, peopleIn(entries))
      const found = entries.map((one) => ownOf(one, names))
      const proposals = waiting.map(proposalOf)
      const file = (type: string, ending: string): Record<string, string> => ({ 'content-type': type, 'content-disposition': `attachment; filename="memory-about-me-${area}.${ending}"` })
      if (query.format === 'markdown') return new Response(ownAsMarkdown(found, proposals, { language: query.language, timeZone: zoneOf(runtime, area), objectedAt }), { headers: file('text/markdown; charset=utf-8', 'md') })
      const own = await inForm(OwnFile, { format: 'nexgile.my-memory/v1', objectedAt, entries: found, proposals }, runtime, { route: 'my_memory.export', request: requestId })
      return new Response(`${JSON.stringify(own, null, 2)}\n`, { headers: file('application/json', 'json') })
    },
  }),
  route({
    id: 'my_memory.correct',
    method: 'PUT',
    path: '/api/v1/areas/:area/my-memory/:memory/entries/:number',
    who: OWN,
    feature: FEATURE,
    summary: 'Puts an entry about whoever is signed in right. Refused (`conflict`): `changed`, when it is another version by now, `hidden`, when the text holds a value that the area hides, `harmful`, when it can hurt people, and `marked`, when it looks like an order to an agent.',
    params: entryParams,
    body: z.strictObject({ version, text: Text }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { memory: id, number }, body }) {
      const actor = personOf(caller)
      const deed = await runtime.ownMemory.correct(area, ownPerson(caller), { memory: id, number: Number(number), version: body.version }, body.text, actor)
      if (deed === 'hidden' || deed === 'harmful' || deed === 'marked') throw new HttpError('conflict', NOT_KEPT[deed], { reason: deed })
      if (deed === 'empty') throw new HttpError('bad_request', 'The request is not right.', { fields: [{ field: 'text', message: 'holds nothing that somebody can see' }] })
      if (deed === 'gone') assertHere(caller, area)
      assertDone(deed)
      runtime.log.info('own_memory_corrected', { area, memory: id, entry: number, by: actor.id })
    },
  }),
  route({
    id: 'my_memory.delete_entry',
    method: 'POST',
    path: '/api/v1/areas/:area/my-memory/:memory/entries/:number/delete',
    who: OWN,
    feature: FEATURE,
    summary: 'Deletes an entry about whoever is signed in, with everything that stood in it before. Refused (`conflict`): `changed`, and `held`, when it has to stay for a legal case.',
    params: entryParams,
    body: z.strictObject({ version }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { memory: id, number }, body }) {
      const actor = personOf(caller)
      const deed = await runtime.ownMemory.delete(area, ownPerson(caller), { memory: id, number: Number(number), version: body.version }, actor)
      if (deed === 'gone') assertHere(caller, area)
      assertDone(deed)
      runtime.log.info('own_memory_entry_deleted', { area, memory: id, entry: number, by: actor.id })
    },
  }),
  route({
    id: 'my_memory.delete',
    method: 'POST',
    path: '/api/v1/areas/:area/my-memory/delete',
    who: OWN,
    feature: FEATURE,
    summary: 'Deletes everything that agents remember about whoever is signed in. What has to stay for a legal case stays.',
    answer: Begun,
    async handle({ runtime, area, caller }) {
      const actor = personOf(caller)
      const deletion = await runtime.ownMemory.deleteAll(area, ownPerson(caller), actor)
      if (!deletion) {
        assertHere(caller, area)
        return { entries: 0, held: 0, proposals: 0, left: 0 }
      }
      runtime.log.info('memory_deleted_together', { area, what: 'own', entries: deletion.entries, by: actor.id })
      return begun(runtime, area, deletion)
    },
  }),
  route({
    id: 'my_memory.object',
    method: 'PUT',
    path: '/api/v1/areas/:area/my-memory/objection',
    who: OWN,
    feature: FEATURE,
    summary: 'From now on neither an agent nor a program writes anything new about whoever is signed in. What is there stays until they delete it, and what waits for the yes of somebody else goes. Refused (`conflict`) with `not_set_up`, when the area has no field that says who they are.',
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller }) {
      const [actor, person] = [personOf(caller), ownPerson(caller)]
      const { entries, proposals, objectedAt } = await runtime.ownMemory.count(area, person)
      if (entries + proposals === 0 && objectedAt === null) assertHere(caller, area)
      const deed = await runtime.ownMemory.object(area, person, actor)
      if (deed === 'unknown') throw new HttpError('conflict', 'This area does not know by what it would recognise you, so it could not keep to it.', { reason: 'not_set_up' })
      if (deed === 'done') runtime.log.info('own_memory_objected', { area, by: actor.id })
    },
  }),
  route({
    id: 'my_memory.end_objection',
    method: 'DELETE',
    path: '/api/v1/areas/:area/my-memory/objection',
    who: OWN,
    feature: FEATURE,
    summary: 'Something may be remembered about whoever is signed in again. Without an objection nothing happens.',
    answer: null,
    async handle({ runtime, area, caller }) {
      const actor = personOf(caller)
      if (await runtime.ownMemory.endObjection(area, ownPerson(caller), actor)) runtime.log.info('own_memory_objection_ended', { area, by: actor.id })
      else assertHere(caller, area)
    },
  }),
]
