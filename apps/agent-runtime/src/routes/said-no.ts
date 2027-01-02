/**
 * Who has said no to what agents do with them (docs/agents/said-no.md). Operators note it, and programs of the company tell it with an access key. Nobody reads
 * here who it is: whoever has an address or a number in front of them asks whether it stands in the list.
 */
import { MOST_MARKS, type SaidNoRefusal, SaidNoRefused } from '@nexgile/agent-runtime/said-no'
import { MARK_KINDS, SAID_NO_TO, type SaidNoRow } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { actorOf } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const FEATURE = 'organization_rules'
const LIMIT = 50
const READERS = { kind: 'roles', roles: ['operator', 'auditor'] } as const
const NUMBER = z.coerce.number().int().min(1).max(1_000_000_000)

const What = z.enum(SAID_NO_TO)
const SaidNo = {
  number: z.number().int(),
  /** `decide`: no program decides about them alone, so a person looks first. `write`: no agent writes to them. `use`: no agent does anything about them. `died`: they have died, and no agent writes to them any more. */
  what: What,
  /** By what they are known here. Empty when it was taken back: then nothing of it is left. */
  marks: z.array(z.enum(MARK_KINDS)),
  /** The request of this person behind it. */
  request: z.number().int().nullable(),
  /** A person, or `key:<id>` of the program that has told it. */
  notedBy: ChangedBy,
  notedAt: Time,
  endedBy: ChangedBy.nullable(),
  /** Null: it holds. */
  endedAt: Time.nullable(),
}
const shown = ({ kinds, notedBy, endedBy, ...rest }: SaidNoRow, names: ReadonlyMap<string, string>) => {
  const who = (id: string) => ({ id, name: names.get(id) ?? null })
  return { ...rest, marks: kinds, notedBy: who(notedBy), endedBy: endedBy === null ? null : who(endedBy) }
}

const CODES: Readonly<Record<SaidNoRefusal, 'not_found' | 'conflict' | 'bad_request'>> = {
  not_there: 'not_found', over: 'conflict', no_request: 'bad_request', ask_over: 'conflict', not_this: 'bad_request', no_marks: 'bad_request', not_one: 'bad_request', no_country: 'bad_request', too_short: 'bad_request',
}
async function asked<T>(work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (err) {
    if (!(err instanceof SaidNoRefused)) throw err
    const { code, message, place } = err
    const field = place !== null ? `marks.${place}.is` : code === 'no_marks' ? 'marks' : code === 'no_request' ? 'request' : code === 'not_this' ? 'ask' : null
    throw new HttpError(CODES[code], message, { reason: code, ...(field !== null && { fields: [{ field, message }] }) })
  }
}
const ALL = '/api/v1/areas/:area/said-no'

export const saidNoRoutes = [
  route({
    id: 'said_no.list',
    method: 'GET',
    path: ALL,
    who: READERS,
    feature: FEATURE,
    summary: 'Who has said no to what agents do with them, without a name, the newest in front, 50 at a time. With `search`, only what holds for whoever this is.',
    query: z.object({
      state: z.enum(['open', 'over']).default('open'), what: What.optional(), request: NUMBER.optional(),
      /** The whole address, telephone number or number of a customer: no part of it is found. */
      search: Search.optional(),
      /** The number of the last one of the page before. */
      after: NUMBER.optional(),
    }),
    answer: z.object({ list: z.array(z.object(SaidNo)), next: z.number().int().nullable(), counts: z.object({ open: z.number().int(), over: z.number().int() }) }),
    async handle({ runtime, area, query: { state, what, request, search, after } }) {
      const { list, counts } = await runtime.saidNo.list(area, { state, what: what ?? null, request: request ?? null, text: search ?? null, after: after ?? null, limit: LIMIT })
      const page = list.slice(0, LIMIT)
      const names = await namesIn(runtime, area, page.flatMap(({ notedBy, endedBy }) => [notedBy, ...(endedBy === null ? [] : [endedBy])]))
      return { list: page.map((one) => shown(one, names)), next: list.length > LIMIT ? page.at(-1)!.number : null, counts }
    },
  }),
  route({
    id: 'said_no.add',
    method: 'POST',
    path: ALL,
    who: { kind: 'roles', roles: ['operator'] },
    feature: FEATURE,
    summary: 'Somebody has said no. From now on, what an agent wants to do with them waits for a person or is refused. When the same holds for them already, the answer names it, so a program can tell all it knows every night.',
    body: z.strictObject({
      what: What,
      marks: z.array(z.strictObject({ kind: z.enum(MARK_KINDS), /** A telephone number with its country, such as `+49 170 1234567`. */ is: z.string().trim().min(1, 'is empty').max(320, 'is longer than 320 characters') })).min(1, 'is empty').max(MOST_MARKS, `has more than ${MOST_MARKS} entries`),
      /** The number of the request of this person. */
      request: z.number().int().min(1).max(1_000_000_000).nullable().default(null),
      /** With `died`: the letter that says it, of `person_asks.list`. So somebody has looked at it. */
      ask: z.uuid().nullable().default(null),
    }),
    errors: ['bad_request', 'conflict'],
    status: 201,
    answer: z.object({ number: z.number().int(), /** False: it was there already. */ isNew: z.boolean() }),
    handle: ({ runtime, area, caller, body }) => asked(runtime.saidNo.add(area, body, actorOf(caller))),
  }),
  route({
    id: 'said_no.end',
    method: 'POST',
    path: `${ALL}/:number/end`,
    who: { kind: 'roles', roles: ['operator'], people: true },
    feature: FEATURE,
    summary: 'They have taken it back. By what they were known is deleted, and that there was a no stays for three years.',
    params: z.object({ area: z.string(), number: NUMBER }),
    errors: ['conflict'],
    answer: null,
    handle: async ({ runtime, area, caller, params: { number } }) => void (await asked(runtime.saidNo.end(area, number, personOf(caller)))),
  }),
]
