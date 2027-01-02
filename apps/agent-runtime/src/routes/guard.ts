/**
 * Guardrails as a service (GRD-6, docs/agents/checks-for-programs.md): a program with a model of its own asks before and after. The same checks and rules as for an
 * agent of ours, with the named policies of the area. Nothing here asks a model for the program, and nothing keeps a text.
 */
import type { Json } from '@nexgile/agent-runtime/contracts'
import {
  charsOf, GUARD_FINDS, GUARD_KINDS, GUARD_LANGUAGES, GUARD_LIMITS, GUARD_NAMED, GUARD_RESULTS, GUARD_ROLES, type GuardAnswered, type GuardAsker, type GuardGiven, GuardRefused, middleTime, type NamedPolicy, type PolicyVersion,
} from '@nexgile/agent-runtime/guard'
import { dayAfter, dayOf } from '@nexgile/agent-runtime/ledger'
import { sum } from '@nexgile/agent-runtime/models'
import { listGuardCalls, listGuardDays, sumGuardFinds } from '@nexgile/agent-runtime/store'
import { SEVERITIES } from '@nexgile/agent-spec/content-rules'
import { z } from 'zod'
import { GUARD_CALL_DAYS, GUARD_SUM_DAYS } from '../guard-part.ts'
import type { Caller } from '../http/caller.ts'
import { actorOf } from '../http/caller.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Day, Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { isCountedByPerson } from '../runs/of-one-person.ts'
import type { Runtime } from '../runtime.ts'
import { ChangedBy, namesIn } from './people.ts'

const FEATURE = 'organization_rules'
const L = GUARD_LIMITS
/** A person tries a policy with the same route, and a program of the area may have a key with one of these roles. */
const ASKS = { kind: 'roles', roles: ['builder', 'operator', 'administrator'], guardKey: true } as const
const READS = { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] } as const
/** What one person has tried is not for everybody who builds agents. */
const SEES_PEOPLE = ['auditor', 'administrator']
/** Each character has up to 4 bytes, or 6 as `\u00e4`, and a name stands beside it. */
const MOST_BYTES = 4_000_000

/** All texts of a request together have a most, and `checkLength` says so with 413, for one long text as for many short ones. */
const Text = z.string()
/** Any JSON. */
const Any = z.unknown()
const Message = z.strictObject({
  /** `user`: a person. `assistant`: the model. `system`: the program itself. `tool`: a system that the program has asked. */
  role: z.enum(GUARD_ROLES),
  text: Text,
})
const Named = z.string().regex(GUARD_NAMED, 'is not the name of a policy such as "shop", or "shop@3" for its third version')
const Policies = z.array(Named).min(1, 'names no policy').max(L.policiesInCall).refine((names) => new Set(names.map((name) => name.split('@')[0])).size === names.length, 'names a policy twice')
const OfTalk = {
  /** From an answer before in the same talk: what the signs in it stand for. */
  map: z.string().min(1).max(1_000_000).optional(),
  /** The name that the program itself has for the talk, in place of `map`. It is not kept as it is written. */
  talk: z.string().min(1).max(200).optional(),
}
const Tool = z.strictObject({
  name: z.string().trim().min(1).max(200),
  /** Of a call: what the model wants to give to the tool. */
  values: z.record(z.string(), Any).optional(),
  /** Of an answer: what the tool gave. A text can stand in `text` too. */
  answer: Any.optional(),
  /** The tool only reads. Without it, a call asks a person after something in the talk has looked like an order from outside. */
  onlyReads: z.boolean().optional(),
})

const Ask = z
  .strictObject({
    kind: z.enum(GUARD_KINDS),
    policies: Policies,
    text: Text.optional(),
    messages: z.array(Message).min(1).max(L.messages).optional(),
    tool: Tool.optional(),
    ...OfTalk,
    /** Of a reply: the model is still writing it. The answer has `settled`: so many characters of it may go to the user already. */
    isBeginning: z.boolean().optional(),
    /** Of a reply: put the true values back in the place of the signs. */
    restore: z.boolean().optional(),
    /** Of the sentences for people. Without it, that of the text. */
    language: z.enum(GUARD_LANGUAGES).optional(),
    /** A person has said yes to `ask` of an answer before. `by`: who, by the number that the program has for them, and never an address of email. */
    yes: z.strictObject({ ticket: z.string().min(1).max(20_000), by: z.string().trim().min(1).max(100).regex(/^[^\p{Cc}@<>]*$/u, 'is not a number or a short name: write no address of email') }).optional(),
  })
  .superRefine(({ kind, text, messages, tool, map, talk, isBeginning, restore }, ctx) => {
    const say = (field: string, message: string): void => void ctx.addIssue({ code: 'custom', path: [field], message })
    if (map !== undefined && talk !== undefined) say('talk', 'stands beside "map": write one of them')
    if (kind !== 'reply' && isBeginning) say('isBeginning', 'belongs to a reply')
    if (kind !== 'reply' && restore !== undefined) say('restore', 'belongs to a reply: a call of a tool gets the true values by itself')
    if (kind !== 'prompt' && messages) say('messages', 'belongs to a prompt')
    if ((kind === 'prompt' || kind === 'reply') && tool) say('tool', 'belongs to a call of a tool or to its answer')
    if (kind === 'prompt' && (text === undefined) === (messages === undefined)) say('text', messages ? 'stands beside "messages": write one of them' : 'is missing: write it, or "messages"')
    if (kind === 'reply' && text === undefined) say('text', 'is missing')
    if (kind === 'tool_call') {
      if (!tool) say('tool', 'is missing: { "name", "values" }')
      else if (tool.answer !== undefined) say('tool', 'has an answer: this is the kind "tool_answer"')
      if (text !== undefined) say('text', 'belongs to another kind')
    }
    if (kind === 'tool_answer' && (text === undefined) === (tool?.answer === undefined)) say('tool', text === undefined ? 'is missing: { "name", "answer" }, or write "text"' : 'has an answer beside "text": write one of them')
    if (kind === 'tool_answer' && tool?.values) say('tool', 'has values: they belong to the call')
  })

const Find = z.object({
  /** `value`: such as a name or a number. `order`: a sign of a hidden order. `harm`: words that can hurt. `tool`: a rule for tools. `sign`: a sign that nobody knows. */
  what: z.enum(GUARD_FINDS),
  /** Such as `name`, `iban`, `speaks_to_model`, `violence`, `more_than`. */
  kind: z.string(),
  /** Of the rule that somebody has written, of the topic, of the server, or of the policy that holds a tool. */
  name: z.string().nullable(),
  rule: z.enum(['note', 'hide', 'ask', 'refuse']),
  severity: z.enum(SEVERITIES),
  count: z.number().int(),
})
const Answer = z.object({
  /** `go_on`: nothing has to change. `changed`: go on with what stands here. `ask_a_person`: with `ask`. `blocked`: with `says` for the user. */
  result: z.enum(GUARD_RESULTS),
  /** What goes on, in the form in which it came. Not there when it does not go on. */
  text: z.string().optional(),
  messages: z.array(Message).optional(),
  tool: Tool.optional(),
  found: z.array(Find.extend({ /** Where it stands in the request, as JSON Pointers, the first ones: `/messages/0/text`, `/tool/values/to`. */ at: z.array(z.string()) })),
  /** What nobody could look at, such as a picture in a text. */
  gaps: z.array(z.string()),
  /** For the user of the program, when it does not go on. */
  says: z.string().nullable(),
  /** The question for a person, and the ticket that goes with `yes` once they have agreed. It holds for exactly this request, for a day. */
  ask: z.object({ question: z.string(), ticket: z.string(), until: Time }).nullable(),
  /** The user wants several things, and the rules allow a part: the model answers these subjects alone, and `says` goes with its answer. */
  only: z.object({ topics: z.array(z.string()), says: z.string() }).nullable(),
  /** Signs that nothing could be put back for. */
  notPutBack: z.array(z.string()),
  /** Of a reply that is still being written: so many of its characters are looked at, up to the end of a sentence. `text` has only those. */
  settled: z.number().int().nullable(),
  /** For the next request of this talk. Null: nothing is hidden in it, or the policy keeps nothing. */
  map: z.string().nullable(),
  mapUntil: Time.nullable(),
  /** The policies with the versions that were asked: `shop@4`. */
  policies: z.array(z.string()),
  /** The number of the row in the record. */
  call: z.string(),
})

const By = z.object({ kind: z.enum(['access_key', 'person']), id: z.string(), /** Null: they are not named to you, or gone. */ name: z.string().nullable() })
const Sums = z.object({
  calls: z.number().int(),
  /** Calls in which something was found. */
  found: z.number().int(),
  /** Half of the calls took less than this. Null: there was none. */
  middleMs: z.number().nullable(),
  results: z.object({ go_on: z.number().int(), changed: z.number().int(), ask_a_person: z.number().int(), blocked: z.number().int() }),
  /** Of questions to models, in US dollars. */
  costUsd: z.string(),
})
const Policy = z.object({
  name: z.string(),
  /** The newest one, which holds when a request names none. */
  version: z.number().int(),
  title: z.string().nullable(),
  /** As the setting `guards.<name>` has it. Null: this program cannot read it. */
  policy: Any,
})
const Version = z.object({ version: z.number().int(), at: Time, by: ChangedBy, reason: z.string(), /** As the setting has it. Null: this program cannot read it. */ policy: Any })

const roleIn = (caller: Caller, area: string, roles: readonly string[]): boolean =>
  caller.kind === 'person' ? roles.some((role) => caller.areas.get(area)?.has(role)) : caller.kind === 'access_key' && roles.includes(caller.role)
const grantOf = (caller: Caller) => (caller.kind === 'access_key' ? caller.guard : null)

/** The policies that a request names, in their versions, after the limits of whoever asks. */
async function policiesOf({ guard, areaSettings }: Runtime, area: string, caller: Caller, names: readonly string[]): Promise<{ asker: GuardAsker; policies: NamedPolicy[] }> {
  const by = actorOf(caller)
  const grant = grantOf(caller)
  const asker: GuardAsker = { areaId: area, by }
  guard.count(asker, grant?.perMinute ?? null)
  const wanted = names.map((name) => GUARD_NAMED.exec(name)!).map(([, name, version]) => ({ name: name!, version: version === undefined ? undefined : Number(version) }))
  // the same answer whether there is one of this name or not
  const notHis = wanted.findIndex(({ name }) => grant?.policies != null && !grant.policies.includes(name))
  if (notHis !== -1) throw new HttpError('forbidden', `This access key may not ask with the policy "${wanted[notHis]!.name}".`, { reason: 'policy', fields: [{ field: `policies.${notHis}`, message: 'is not one of this key' }] })
  const find = async () => {
    const known = await guard.policies(area)
    return wanted.map(({ name, version }) => known.find(name, version))
  }
  let found = await find()
  if (found.includes(null)) {
    // another copy of the Runtime may have got it a moment ago
    await areaSettings.look()
    found = await find()
  }
  const missing = found.indexOf(null)
  if (missing !== -1) throw new HttpError('bad_request', `This area has no policy "${names[missing]}".`, { reason: 'policy', fields: [{ field: `policies.${missing}`, message: 'is no policy of this area, or it has no such version' }] })
  const policies = found as NamedPolicy[]
  guard.countWith(asker, policies)
  return { asker, policies }
}

const WHY: Record<GuardRefused['why'], [HttpErrorCode, string, string]> = {
  map_ended: ['not_found', 'map', 'There is no such map here, or its time is over. Ask without it: the talk begins anew, and the signs of before stand for nothing any more.'],
  map_not_here: ['bad_request', 'map', 'The policy keeps maps in another way than this one. Ask without it.'],
  map_full: ['too_large', 'map', 'This talk hides so many values that its map is full. Begin a new one.'],
  ticket: ['bad_request', 'yes.ticket', 'This yes belongs to another request, or it is too old. Ask without it, and show the question to a person.'],
  money: ['too_many', '', 'The money of this day for questions to a model is spent for one of the policies.'],
}
async function refusing<T>(work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (error) {
    if (!(error instanceof GuardRefused)) throw error
    const [code, field, message] = WHY[error.why]
    throw new HttpError(code, message, { reason: error.why, ...(field !== '' && { fields: [{ field, message }] }), ...(error.why === 'money' && { headers: { 'retry-after': '3600' } }) })
  }
}

const shown = ({ given, asks, map, ...answer }: GuardAnswered): z.input<typeof Answer> => ({
  ...answer,
  ...(given?.text !== undefined && { text: given.text }),
  ...(given?.messages && { messages: given.messages.map((one) => ({ ...one })) }),
  ...(given?.tool && { tool: given.tool as z.input<typeof Tool> }),
  ask: asks, map: map?.id ?? null, mapUntil: map?.until ?? null,
})

const checkLength = (given: GuardGiven): void => {
  if (charsOf(given) > L.chars) throw new HttpError('too_large', `All texts of one request together have at most ${L.chars} characters.`)
}

const emptyResults = () => ({ go_on: 0, changed: 0, ask_a_person: 0, blocked: 0 })
type DayRow = Awaited<ReturnType<typeof listGuardDays>>[number]
const sumsOf = (rows: readonly DayRow[]): z.input<typeof Sums> => {
  const results = emptyResults()
  let [calls, found] = [0, 0]
  for (const row of rows) {
    results[row.result as keyof typeof results] += row.calls
    calls += row.calls
    found += row.found
  }
  // to put values back looks at nothing, and would make the middle look quicker than a check is
  return { calls, found, middleMs: middleTime(rows.filter(({ kind }) => kind !== 'restore')), results, costUsd: sum(rows.map(({ costUsd }) => costUsd)) }
}
const versionShown = ({ version, at, by, reason, policy }: PolicyVersion, names: ReadonlyMap<string, string>): z.input<typeof Version> => ({ version, at, by: { id: by, name: names.get(by) ?? null }, reason, policy })

const EXAMPLE = {
  body: { kind: 'prompt', policies: ['shop'], messages: [{ role: 'user', text: 'I am Kim Example, IBAN AT61 1904 3002 3457 3201. Where is my money?' }] } satisfies z.input<typeof Ask>,
  answer: {
    result: 'changed', messages: [{ role: 'user', text: 'I am [person 1 kfzqt], IBAN [iban 1 kfzqt]. Where is my money?' }],
    found: [
      { what: 'value', kind: 'name', name: null, rule: 'hide', severity: 'medium', count: 1, at: ['/messages/0/text'] },
      { what: 'value', kind: 'iban', name: null, rule: 'hide', severity: 'high', count: 1, at: ['/messages/0/text'] },
    ],
    gaps: [], says: null, ask: null, only: null, notPutBack: [], settled: null, map: 'map_0f3c5a7d9b1e4f6082a4c6e8d0b2f416', mapUntil: new Date('2027-01-12T10:12:00Z'), policies: ['shop@4'], call: '0199f0c1-0000-7000-8000-000000000001',
  } satisfies z.input<typeof Answer>,
}

const BASE = '/api/v1/areas/:area/guard'
export const guardRoutes = [
  route({
    id: 'guard.ask',
    asks: true,
    method: 'POST',
    path: BASE,
    feature: FEATURE,
    who: ASKS,
    summary:
      'For a program with a model of its own: looks at a prompt, at a call of a tool by its values, at the answer of a tool or at a reply, with the checks and rules of the area and with the named policies. It says whether that goes on, changed, after the yes of a person, or not, and hides values behind signs that a map puts back. The call is counted and noted without its text. While a check cannot be made, the answer is 503, and the program decides whether it stops or goes on.',
    body: Ask,
    maxBody: MOST_BYTES,
    errors: ['too_many'],
    answer: Answer,
    example: EXAMPLE,
    async handle({ runtime, area, caller, body: { policies: names, kind, text, messages, tool, ...more }, request }) {
      const { asker, policies } = await policiesOf(runtime, area, caller, names)
      const given: GuardGiven = { ...(text !== undefined && { text }), ...(messages && { messages }), ...(tool && { tool: tool as NonNullable<GuardGiven['tool']> }) }
      checkLength(given)
      return shown(await refusing(runtime.guard.desk.ask(asker, { kind, policies, ...given, ...more }, request.signal)))
    },
  }),
  route({
    id: 'guard.restore',
    method: 'POST',
    path: `${BASE}/restore`,
    feature: FEATURE,
    who: ASKS,
    summary: 'Puts the true values of a talk back in the place of the signs, in a text or in the fields of a value. Only for the one whose requests have hidden them. A key or a password stays hidden. Nothing is looked at: ask with the kind `reply` and `restore` to have a reply checked too.',
    body: z
      .strictObject({ policies: Policies, text: Text.optional(), value: Any.optional(), ...OfTalk })
      .superRefine(({ text, value, map, talk }, ctx) => {
        if ((text === undefined) === (value === undefined)) ctx.addIssue({ code: 'custom', path: ['text'], message: text === undefined ? 'is missing: write it, or "value"' : 'stands beside "value": write one of them' })
        if ((map === undefined) === (talk === undefined)) ctx.addIssue({ code: 'custom', path: ['map'], message: map === undefined ? 'is missing: write it, or "talk"' : 'stands beside "talk": write one of them' })
      }),
    maxBody: MOST_BYTES,
    errors: ['too_many'],
    answer: z.object({ text: z.string().optional(), value: Any.optional(), /** Signs that nothing could be put back for. */ notPutBack: z.array(z.string()), call: z.string() }),
    async handle({ runtime, area, caller, body: { policies: names, text, value, map, talk } }) {
      const { asker, policies } = await policiesOf(runtime, area, caller, names)
      checkLength({ text, ...(value !== undefined && { tool: { name: '', answer: value as Json } }) })
      const back = await refusing(runtime.guard.desk.restore<Json>(asker, { policies, value: text ?? (value as Json), map, talk }))
      return { ...(text === undefined ? { value: back.value } : { text: back.value as string }), notPutBack: back.notPutBack, call: back.call }
    },
  }),
  route({
    id: 'guard.policies',
    method: 'GET',
    path: `${BASE}/policies`,
    feature: FEATURE,
    who: { ...READS, guardKey: true },
    summary: 'The named policies of the area for programs, each in its newest version. A program sees those that it may ask with.',
    answer: z.object({ policies: z.array(Policy) }),
    async handle({ runtime, area, caller }) {
      await runtime.areaSettings.look()
      const known = await runtime.guard.policies(area)
      const may = grantOf(caller)?.policies
      return { policies: known.names().filter((name) => !may || may.includes(name)).map((name) => {
        const { version, policy } = known.list(name).at(-1)!
        return { name, version, title: policy?.title ?? null, policy }
      }) }
    },
  }),
  route({
    id: 'guard.policy',
    method: 'GET',
    path: `${BASE}/policies/:policy`,
    feature: FEATURE,
    who: READS,
    summary: 'One named policy with all of its versions, the newest first: who made each of them, when and why.',
    params: z.object({ area: z.string(), policy: Id }),
    answer: z.object({ name: z.string(), versions: z.array(Version) }),
    async handle({ runtime, area, params: { policy: name } }) {
      await runtime.areaSettings.look()
      const versions = (await runtime.guard.policies(area)).list(name)
      if (versions.length === 0) throw new HttpError('not_found', 'This area has no policy of this name.')
      const names = await namesIn(runtime, area, [...new Set(versions.map(({ by }) => by))])
      return { name, versions: versions.toReversed().map((one) => versionShown(one, names)) }
    },
  }),
  route({
    id: 'guard.use',
    method: 'GET',
    path: `${BASE}/use`,
    feature: FEATURE,
    who: READS,
    summary: 'How often programs have asked, how much was found and how long it took: today or in the last days, by program, with what was found by kind. The days are those of the area.',
    query: z.object({
      /** So many days, with today as the last one. */
      days: z.coerce.number().int().min(1).max(GUARD_SUM_DAYS).default(1),
      /** Only this program. */
      by: Id.optional(),
    }),
    answer: z.object({
      from: Day, to: Day, timeZone: z.string(), total: Sums,
      programs: z.array(Sums.extend({ by: By })),
      byDay: z.array(Sums.extend({ day: Day })),
      found: z.array(z.object({ what: z.string(), kind: z.string(), name: z.string().nullable(), rule: z.string(), severity: z.string(), /** In so many calls. */ calls: z.number().int(), times: z.number().int() })),
      /** For so many days the rows of single calls stay. The sums stay longer. */
      callDays: z.number().int(),
    }),
    async handle({ runtime, area, caller, query: { days, by } }) {
      const { store, clock, settings } = runtime
      const timeZone = settings.areas.find(({ id }) => id === area)!.timeZone
      const to = dayOf(clock.now(), timeZone)
      const from = dayAfter(to, 1 - days)
      const [rows, found] = await store.inArea(area, async (tx) => [await listGuardDays(tx, { from, to, byId: by }), await sumGuardFinds(tx, { from, to, byId: by })] as const, 'guard.use')
      const names = roleIn(caller, area, SEES_PEOPLE) && isCountedByPerson(runtime, area)
      if (!names) await checkNobodyElse(runtime, area, caller, by)
      const groups = <K>(keyOf: (row: DayRow) => K): Map<K, DayRow[]> => Map.groupBy(rows, keyOf)
      return {
        from, to, timeZone, total: sumsOf(rows), callDays: GUARD_CALL_DAYS,
        programs: [...groups(({ byKind, byId }) => (byKind === 'person' && !names ? 'people' : byId)).values()]
          .map((of) => ({ by: whoShown(of[0]!, names), ...sumsOf(of) }))
          .sort((a, b) => b.calls - a.calls || a.by.id.localeCompare(b.by.id)),
        byDay: [...groups(({ day }) => day)].map(([day, of]) => ({ day, ...sumsOf(of) })),
        found: found.map((one) => ({ ...one, name: one.name || null })),
      }
    },
  }),
  route({
    id: 'guard.calls',
    method: 'GET',
    path: `${BASE}/calls`,
    feature: FEATURE,
    who: READS,
    summary: 'The single calls of programs, the newest first: who asked, with which policies, what came of it, what was found by kind and rule, and how long it took. No text of a call is in it, because none is kept.',
    query: z.object({
      by: Id.optional(),
      result: z.enum(GUARD_RESULTS).optional(),
      kind: z.enum([...GUARD_KINDS, 'restore']).optional(),
      policy: Named.optional(),
      /** Only calls in which something was found. */
      only: z.enum(['found']).optional(),
      /** `next` of the page before. */
      before: z.uuid().optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
    answer: z.object({
      calls: z.array(z.object({
        id: Id, at: Time, by: By, kind: z.enum([...GUARD_KINDS, 'restore']), isBeginning: z.boolean(), policies: z.array(z.string()), result: z.enum(GUARD_RESULTS), found: z.array(Find), gaps: z.array(z.string()),
        chars: z.number().int(), tookMs: z.number(),
        /** Who said yes in the program, by the number that the program has for them. */
        yesBy: z.string().nullable(),
        costUsd: z.string(),
      })),
      next: z.string().nullable(),
    }),
    async handle({ runtime, area, caller, query: { by, only, before, limit, ...query } }) {
      const names = roleIn(caller, area, SEES_PEOPLE)
      if (!names) await checkNobodyElse(runtime, area, caller, by)
      const rows = await runtime.store.inArea(area, (tx) => listGuardCalls(tx, { ...query, byId: by, isFound: only === 'found', before, limit: limit + 1 }), 'guard.calls_list')
      return {
        calls: rows.slice(0, limit).map(({ byKind, byId, byName, isPiece, found, ...row }) => ({ ...row, isBeginning: isPiece, found: found as Array<z.input<typeof Find>>, by: whoShown({ byKind, byId, byName }, names) })),
        next: rows.length > limit ? rows[limit - 1]!.id : null,
      }
    },
  }),
]

/** Who is not told who the people are cannot ask for the numbers or the calls of one of them by their id either. */
async function checkNobodyElse(runtime: Runtime, area: string, caller: Caller, by: string | undefined): Promise<void> {
  if (by === undefined || (caller.kind === 'person' && caller.id === by) || !(await namesIn(runtime, area, [by])).has(by)) return
  throw new HttpError('forbidden', 'You cannot see here what one person has asked. Ask for a program, or for all together.', { reason: 'people', fields: [{ field: 'by', message: 'names somebody else than you' }] })
}

const whoShown = ({ byKind, byId, byName }: Pick<DayRow, 'byKind' | 'byId' | 'byName'>, names: boolean): z.input<typeof By> =>
  byKind === 'person' && !names ? { kind: byKind, id: '', name: null } : { kind: byKind, id: byId, name: byName }
