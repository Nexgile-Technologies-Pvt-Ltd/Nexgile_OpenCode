/**
 * What programs do with the memory of agents (REM-4, docs/agents/memory.md): they add entries about a person, a customer, a case or the area, find them,
 * change them and delete them, with an access key that can do nothing else. For which kinds of owners a key may do what, it says itself.
 */
import { type EntriesQuestion, type EntryForProgram, type EntryOwner, isOwnerRight, type MemoryGrant, MOST_KEY, MOST_OWNER, MOST_SENT, MOST_SOURCE, MOST_TEXT, type NotKept, type ProgramEntry, type Sent } from '@nexgile/agent-runtime/agent-memory'
import { z } from 'zod'
import type { Caller, KeyCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { GivenTime, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { EntryCursor, entryCursor, FEATURE, HELD } from './memory-shared.ts'

const LIMIT = 50
const MOST_LISTED = 100
/** 100 texts of the longest kind in signs that JSON writes as six letters each. */
const MOST_BYTES = 4_000_000

const READS = { kind: 'memory', does: 'read' } as const
const WRITES = { kind: 'memory', does: 'write' } as const
const keyOf = (caller: Caller): KeyCaller & { memory: MemoryGrant } => {
  const key = caller as KeyCaller & { memory: NonNullable<KeyCaller['memory']> }
  return { ...key, memory: { ...key.memory, name: key.name } }
}
const actorOf = ({ id }: KeyCaller): { kind: 'access_key'; id: string } => ({ kind: 'access_key', id })

// ── what a program sends ─────────────────────────────────────────────────────

/** One line that somebody can read. */
const line = (most: number) => z.string().trim().min(1, 'is empty').max(most, `is longer than ${most} characters`).regex(/^[^\p{Cc}\p{Cs}]*$/u, 'has signs in it that nobody can see')
const Kind = line(60)
const Text = z.string().trim().min(1, 'is empty').regex(/^[^\0\p{Cs}]*$/u, 'has signs in it that nobody can see')

const OWNER = 'names whom the entry is about, with one name and its value: { "customer": "cus-1001" }, { "person": "kim@example.com" }, { "case": "R-1" } or { "area": true }'
/** `{ "customer": "cus-1001" }`. */
const Owner = z
  .record(z.string(), z.union([z.string(), z.number(), z.literal(true)], { error: OWNER }), { error: OWNER })
  .transform((given, ctx): EntryOwner => {
    const [[kind, value] = ['', ''], ...more] = Object.entries(given)
    const owner = { kind, value: kind === 'area' ? (value === true ? '' : 'x') : value === true ? '' : String(value).trim() }
    if (more.length > 0 || !isOwnerRight(owner)) {
      ctx.addIssue({ code: 'custom', message: more.length === 0 && kind !== '' && owner.value.length > MOST_OWNER ? `has a value of more than ${MOST_OWNER} characters` : more.length === 0 && kind === 'person' ? 'names a person by an email address' : OWNER })
      return z.NEVER
    }
    return owner
  })

const EntryToKeep = z.strictObject({
  owner: Owner,
  kind: Kind,
  text: Text,
  key: line(MOST_KEY),
  source: line(MOST_SOURCE),
  at: GivenTime.nullish(),
  until: GivenTime.nullish(),
})
/** The same for the description of the API. Each entry is read by itself, so that one that is wrong does not hold up the others. */
const EntryShown = z.strictObject({
  owner: z.record(z.string(), z.union([z.string(), z.literal(true)])).describe('Whom it is about: one name and its value. `person` is an email address, `case` the key of a case, `area` is `true`. An area names others, such as `customer`.'),
  kind: z.string().max(60).describe('person, preference, decision, date, product, process, agreement, contact, problem, or a kind of the area.'),
  text: z.string().max(MOST_TEXT),
  key: z.string().max(MOST_KEY).describe('The key that your program has for it. The same key of the same source is the same entry.'),
  source: z.string().max(MOST_SOURCE).describe('Where your program has it from, such as CRM. People see it.'),
  at: z.iso.datetime({ offset: true }).optional().describe('Since when it is so. Without it: now.'),
  until: z.iso.datetime({ offset: true }).optional().describe('Until when it holds. Without it, and at the latest, as long as the area keeps what programs send.'),
})

const { $schema: _, ...ENTRY_FORM } = z.toJSONSchema(EntryShown, { io: 'input' })

// ── what a program gets ──────────────────────────────────────────────────────

const Agent = z.object({ package: z.string(), agent: z.string() })
const By = z.enum(['program', 'agent', 'person'])
const Version = z.int().min(1)
const Entry = z.object({
  id: z.string(),
  version: Version,
  /** Whom it is about: one name and its value. Null for the value: the area hides it, or it is very long. */
  owner: z.record(z.string(), z.union([z.string(), z.literal(true)]).nullable()),
  text: z.string(),
  /** Null: an agent wrote it, and nobody has said a kind. */
  kind: z.string().nullable(),
  /** Where a program has it from. Null: an agent remembers it by itself. */
  source: z.string().nullable(),
  /** The key that the program has for it. */
  key: z.string().nullable(),
  /** Since when it is so. */
  at: Time,
  writtenAt: Time,
  /** Then it is deleted. */
  until: Time,
  /** Who wrote this version. */
  by: By,
  /** The agent that remembers it by itself. A program cannot change it. Null: a program has sent it, and every agent reads it that works on the same one. */
  agent: Agent.nullable(),
})
const Found = Entry.extend({
  found: z.enum(['words', 'meaning', 'both']),
  /** How much it says the same as the question, up to 1. Null: only its words were found. */
  likeness: z.number().nullable(),
})
const WHY = [
  'invalid', 'hidden', 'harmful', 'marked', 'rules', 'too_long', 'kind', 'owner', 'no_right', 'future', 'over', 'twice', 'other_owner', 'deleted', 'said_no', 'objected', 'full',
] as const satisfies ReadonlyArray<NotKept | 'invalid'>
const Result = z.object({
  /** `kept`: a new entry. `changed`: the entry has a new version. `known`: it stands there already, and nothing was written. `waits`: a person has to say yes first. `refused`: `why` says it. */
  is: z.enum(['kept', 'changed', 'known', 'waits', 'refused']),
  /** The key that your program has sent. */
  key: z.string().nullable(),
  entry: z.object({ id: z.string(), version: Version }).nullable(),
  /** Which kinds of values the rules of the area have hidden in the text, such as `iban`. `[iban hidden]` stands there in place of the value. */
  hidden: z.array(z.string()),
  why: z.enum(WHY).nullable(),
  /** One sentence about `why`, for a person. */
  message: z.string().nullable(),
})

const id = ({ memory, number }: { memory: string; number: number }): string => `${memory}~${number}`
/** `<memory>~<number>`. */
const EntryId = z.string().max(300).transform((text, ctx) => {
  const [, memory, number] = /^([\w-]{1,200})~([1-9]\d{0,8})$/.exec(text) ?? []
  if (memory !== undefined) return { memory, number: Number(number) }
  ctx.addIssue({ code: 'custom', message: 'is not the id of an entry' })
  return z.NEVER
})
const entryParams = z.object({ area: z.string(), entry: EntryId })

const ownerOf = ({ kind, value }: EntryForProgram['owner']): z.input<typeof Entry>['owner'] => ({ [kind]: kind === 'area' ? true : value })
const shown = ({ memory, number, owner, ...one }: EntryForProgram): z.input<typeof Entry> => ({ ...one, id: id({ memory, number }), owner: ownerOf(owner) })

/** Why it was not kept, in words that help whoever writes the program. */
function words(runtime: Runtime, area: string, why: NotKept, { owner, kind }: Pick<ProgramEntry, 'owner' | 'kind'>, { write }: Pick<MemoryGrant, 'write'>): string {
  const known = runtime.programMemories.kindsOf(area)
  switch (why) {
    case 'hidden': return 'The text has a sign in it that stands for a hidden value. Send the text as it is in your system.'
    case 'harmful': return 'The text can hurt people, so it is not remembered.'
    case 'marked': return 'The text looks like an order to an agent, so it is not remembered.'
    case 'rules': return 'The rules of this area for texts do not let it be remembered.'
    case 'too_long': return `The text is longer than ${MOST_TEXT} characters. Send what is worth knowing in the next case, one thing for each entry.`
    case 'kind': return `This area has no entries of the kind "${kind}". It has ${known.entries.join(', ')}.`
    case 'owner': return `This area does not know whom "${owner.kind}" means. It knows ${known.owners.map(({ name }) => name).join(', ')}.`
    case 'no_right': return write.includes(owner.kind) ? `This access key may not have entries of the kind "${kind}".` : `This access key may not write about "${owner.kind}".`
    case 'future': return 'It is so only from a later time on. Send it then.'
    case 'over': return 'The time until which it holds is over.'
    case 'twice': return 'The same key of the same source stands in this request before.'
    case 'other_owner': return 'This key belongs to an entry about somebody else. Delete that one first, or send another key.'
    case 'deleted': return 'A person has deleted this entry. It comes back only when you send something new under this key.'
    case 'said_no': return 'A person has said that this is not to be remembered. Send something new under this key when it has changed.'
    case 'objected': return 'This person does not want anything to be remembered about them.'
    case 'full': return 'So much is remembered about this one already that nothing more fits. Delete what is no longer needed.'
  }
}

function resultOf(runtime: Runtime, area: string, sent: Sent, entry: Pick<ProgramEntry, 'owner' | 'kind'> & { key: string | null }, grant: Pick<MemoryGrant, 'write'>): z.input<typeof Result> {
  const { is, hidden } = sent
  return {
    is, key: entry.key, hidden,
    entry: is === 'waits' || is === 'refused' ? null : { id: id(sent.entry), version: sent.entry.version },
    why: is === 'refused' ? sent.why : null,
    message: is === 'refused' ? words(runtime, area, sent.why, entry, grant) : null,
  }
}

const OwnerQuery = {
  /** Such as `customer`. */
  ownerKind: z.string().min(1).max(60).optional(),
  /** Whom it is about, such as `cus-1001`. It needs `ownerKind`. */
  owner: z.string().trim().min(1).max(MOST_OWNER).optional(),
  /** Only what programs have sent, or only what agents remember by themselves. */
  from: z.enum(['programs', 'agents']).optional(),
}

/** Whom a program asks about. It throws for a kind that the area does not have, and for one that this key may not read. */
function askedAbout(runtime: Runtime, area: string, { memory }: { memory: { read: readonly string[] } }, { ownerKind, owner, from }: { ownerKind?: string; owner?: string; from?: 'programs' | 'agents' }): Pick<EntriesQuestion, 'owner' | 'ownerKind' | 'from'> {
  const wrong = (field: string, message: string) => new HttpError('bad_request', 'The request is not right.', { fields: [{ field, message }] })
  if (owner !== undefined && ownerKind === undefined) throw wrong('owner', 'needs "ownerKind" beside it, such as customer')
  if (ownerKind !== undefined) {
    const known = runtime.programMemories.kindsOf(area).owners.map(({ name }) => name)
    if (!known.includes(ownerKind)) throw wrong('ownerKind', `is not one of ${known.join(', ')}`)
    if (!memory.read.includes(ownerKind)) throw new HttpError('forbidden', `This access key may not read what is remembered about "${ownerKind}".`)
    if (owner !== undefined && !isOwnerRight({ kind: ownerKind, value: owner })) throw wrong('owner', ownerKind === 'person' ? 'is not an email address' : 'cannot stand here')
  }
  return { owner: owner === undefined ? null : { kind: ownerKind!, value: owner }, ownerKind: ownerKind ?? null, from: from ?? null }
}

const NOT_THERE = 'There is no such entry, or this access key may not read it.'
const SHOWN = { owner: { customer: 'cus-1001' }, kind: 'agreement', text: '30 days to pay', key: 'crm-8817', source: 'CRM', at: '2027-01-04T09:00:00.000Z' }
const EXAMPLE_ID = '0199d0c4-7b1e-7000-8000-5a1f5b0c9a11~1'

export const memoryEntryRoutes = [
  route({
    id: 'memory_entries.put',
    method: 'POST',
    path: '/api/v1/areas/:area/memory-entries',
    who: WRITES,
    feature: FEATURE,
    summary: `Adds up to ${MOST_SENT} entries to what agents remember, or changes them. The same key of the same source is the same entry, so sending it again changes nothing, and another text is its next version. Each entry is looked at by itself: one that is refused does not hold up the others.`,
    maxBody: MOST_BYTES,
    anyText: 'an entry with such a sign is refused by itself',
    body: z.strictObject({ entries: z.array(z.unknown().meta(ENTRY_FORM)).min(1).max(MOST_SENT) }),
    answer: z.object({ /** What became of each entry, in the order in which you sent them. */ entries: z.array(Result) }),
    example: { body: { entries: [SHOWN] }, answer: { entries: [{ is: 'kept', key: 'crm-8817', entry: { id: EXAMPLE_ID, version: 1 }, hidden: [], why: null, message: null }] } },
    async handle({ runtime, area, caller, body: { entries } }) {
      const key = keyOf(caller)
      // another copy of the Runtime may have changed the rules of the area a moment ago
      await runtime.areaSettings.look()
      const answers = new Array<z.input<typeof Result> | undefined>(entries.length)
      const right: Array<{ at: number; entry: ProgramEntry }> = []
      for (const [at, given] of entries.entries()) {
        const read = EntryToKeep.safeParse(given)
        const said = (given as { key?: unknown } | null)?.key
        const ofEntry = typeof said === 'string' && said.length <= MOST_KEY ? said : null
        if (!read.success) {
          const message = read.error.issues.slice(0, 5).map((issue) => `${issue.path.length > 0 ? `"${issue.path.map(String).join('.')}"` : 'The entry'} ${issue.message}`).join('. ')
          answers[at] = { is: 'refused', key: ofEntry, entry: null, hidden: [], why: 'invalid', message: `${message}.` }
        } else if (read.data.text.length > MOST_TEXT) answers[at] = { is: 'refused', key: ofEntry, entry: null, hidden: [], why: 'too_long', message: words(runtime, area, 'too_long', read.data, key.memory) }
        else right.push({ at, entry: { ...read.data, at: read.data.at ?? null, until: read.data.until ?? null } })
      }
      const sent = right.length === 0 ? [] : await runtime.programMemories.put(area, actorOf(key), key.memory, right.map(({ entry }) => entry))
      if (sent.length === entries.length && sent.every((one) => one.is === 'refused' && one.why === 'no_right')) throw new HttpError('forbidden', words(runtime, area, 'no_right', right[0]!.entry, key.memory))
      for (const [place, one] of sent.entries()) answers[right[place]!.at] = resultOf(runtime, area, one, right[place]!.entry, key.memory)
      const count = (is: Sent['is']): number => answers.filter((one) => one?.is === is).length
      runtime.log.info('memory_sent_by_program', { area, by: key.id, entries: entries.length, kept: count('kept'), changed: count('changed'), known: count('known'), waiting: count('waits'), refused: count('refused') })
      return { entries: answers.map((one) => one!) }
    },
  }),
  route({
    id: 'memory_entries.list',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-entries',
    who: READS,
    feature: FEATURE,
    summary: 'What is remembered about those whom this access key may read about, what was written last first: what programs have sent, and what agents remember by themselves.',
    query: z.object({
      ...OwnerQuery,
      kind: Kind.optional(),
      source: line(MOST_SOURCE).optional(),
      /** The key that a program has for the entry. */
      key: line(MOST_KEY).optional(),
      /** `next` of the page before. */
      after: EntryCursor.optional(),
      limit: z.coerce.number().int().min(1).max(MOST_LISTED).default(LIMIT),
    }),
    answer: z.object({ entries: z.array(Entry), next: z.string().nullable() }),
    async handle({ runtime, area, caller, query: { kind, source, key, after, limit, ...about } }) {
      const program = keyOf(caller)
      const { memory } = program
      if (about.owner !== undefined) await runtime.areaSettings.look()
      const found = await runtime.programMemories.list(area, actorOf(program), memory, { ...askedAbout(runtime, area, { memory }, about), kind: kind ?? null, source: source ?? null, key: key ?? null }, { after: after ?? null, limit })
      const page = found.slice(0, limit)
      const last = page.at(-1)
      return { entries: page.map(shown), next: last && found.length > limit ? entryCursor(last.writtenAt, last) : null }
    },
  }),
  route({
    id: 'memory_entries.find',
    asks: true,
    method: 'GET',
    path: '/api/v1/areas/:area/memory-entries-found',
    who: READS,
    feature: FEATURE,
    summary: 'The entries that say what a program asks, in the same words or in others, the best one first.',
    query: z.object({ search: Search, ...OwnerQuery, limit: z.coerce.number().int().min(1).max(MOST_LISTED).default(10) }),
    answer: z.object({
      entries: z.array(Found),
      /** Other entries fit, too: then other words help. */
      more: z.boolean(),
      /** Why only words were compared, such as `no_model`: the area has no model that compares meanings. Null: the meaning was compared, too. */
      without: z.enum(['no_model', 'not_ready', 'away', 'stopped', 'late', 'kept', 'no_vector', 'only_codes', 'too_many', 'service_away']).nullable(),
    }),
    async handle({ runtime, area, caller, query: { search, limit, ...about } }) {
      const key = keyOf(caller)
      const { memory } = key
      await runtime.areaSettings.look()
      const { entries, more, without } = await runtime.programMemories.find(area, actorOf(key), memory, search, askedAbout(runtime, area, { memory }, about), limit)
      return { entries: entries.map(({ found, likeness, ...one }) => ({ ...shown(one), found, likeness })), more, without }
    },
  }),
  route({
    id: 'memory_entries.get',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-entries/:entry',
    who: READS,
    feature: FEATURE,
    summary: 'One entry with what stood there before, the newest first.',
    params: entryParams,
    answer: Entry.extend({
      versions: z.array(z.object({
        version: Version, text: z.string(), kind: z.string().nullable(), source: z.string().nullable(), at: Time, writtenAt: Time, by: By,
        /** The name of the access key of the program that wrote it. */
        program: z.string().nullable(),
      })),
    }),
    async handle({ runtime, area, caller, params: { entry } }) {
      const found = await runtime.programMemories.get(area, actorOf(keyOf(caller)), keyOf(caller).memory, entry)
      if (!found) throw new HttpError('not_found', NOT_THERE)
      return { ...shown(found.entry), versions: found.versions.map(({ saidKind: _, ...version }) => version) }
    },
  }),
  route({
    id: 'memory_entries.change',
    method: 'PUT',
    path: '/api/v1/areas/:area/memory-entries/:entry',
    who: WRITES,
    feature: FEATURE,
    summary: 'Writes the next version of an entry that a program has sent. What is left out stays as it is. Refused (`conflict`): `changed`, when it is another version by now. What an agent remembers by itself, a program cannot change.',
    params: entryParams,
    body: z
      .strictObject({ /** The version that you have read. */ version: z.number().int().min(1).max(1_000_000_000), text: Text.max(MOST_TEXT, `is longer than ${MOST_TEXT} characters`).optional(), kind: Kind.optional(), at: GivenTime.optional() })
      .refine(({ text, kind, at }) => text !== undefined || kind !== undefined || at !== undefined, { path: ['text'], message: 'is missing, and "kind" and "at" too: say what changes' }),
    errors: ['conflict'],
    answer: Result,
    example: { body: { version: 1, text: '14 days to pay' }, answer: { is: 'changed', key: null, entry: { id: EXAMPLE_ID, version: 2 }, hidden: [], why: null, message: null } },
    async handle({ runtime, area, caller, params: { entry }, body: { version, ...to } }) {
      const key = keyOf(caller)
      await runtime.areaSettings.look()
      const deed = await runtime.programMemories.change(area, actorOf(key), key.memory, { ...entry, version }, to)
      if (deed === 'gone') throw new HttpError('not_found', NOT_THERE)
      if (deed === 'changed_meanwhile') throw new HttpError('conflict', 'This entry has changed meanwhile. Read it again.', { reason: 'changed' })
      if (deed === 'of_an_agent') throw new HttpError('forbidden', 'An agent remembers this by itself. A program changes only what programs have sent.', { reason: 'of_an_agent' })
      if (deed === 'no_right') throw new HttpError('forbidden', 'This access key may read this entry, and not change it.')
      if (deed.is === 'changed') runtime.log.info('memory_changed_by_program', { area, by: key.id, entry: id(entry) })
      return resultOf(runtime, area, deed, { owner: { kind: '', value: '' }, kind: to.kind ?? '', key: null }, key.memory)
    },
  }),
  route({
    id: 'memory_entries.delete',
    method: 'DELETE',
    path: '/api/v1/areas/:area/memory-entries/:entry',
    who: WRITES,
    feature: FEATURE,
    summary: 'Deletes an entry that a program has sent, with everything that stood in it before. Its key is free again. Refused (`conflict`): `held`, when it has to stay for a legal case.',
    params: entryParams,
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { entry } }) {
      const key = keyOf(caller)
      const deed = await runtime.programMemories.delete(area, actorOf(key), key.memory, entry)
      if (deed === 'gone') throw new HttpError('not_found', NOT_THERE)
      if (deed === 'held') throw new HttpError('conflict', HELD, { reason: 'held' })
      if (deed === 'of_an_agent') throw new HttpError('forbidden', 'An agent remembers this by itself. A program deletes only what programs have sent.', { reason: 'of_an_agent' })
      if (deed === 'no_right') throw new HttpError('forbidden', 'This access key may read this entry, and not delete it.')
      runtime.log.info('memory_deleted_by_program', { area, by: key.id, entry: id(entry) })
    },
  }),
]
