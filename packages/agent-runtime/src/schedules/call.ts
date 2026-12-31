/**
 * One call of a web address by a schedule, without a workflow of a package (STP-6, #2174). The connection of the area holds the host, the sign-in and the
 * secret: here stands what is asked behind that address, which answer is expected and when the operators hear of a failure. docs/agents/schedules.md
 */
import { HeaderNameSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import type { JsonObject } from '../contracts/json.ts'
import { isHeaderValue } from '../contracts/tools.ts'
import { TIME_VALUES, type TimeValue, valuesOfTime } from './time-values.ts'

export const CALL_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
export type CallMethod = (typeof CALL_METHODS)[number]
/** Whether the method may change something over there. */
export const changes = (method: CallMethod): boolean => method !== 'GET' && method !== 'HEAD'

/** Its name as a setting: `schedules.call__k3f9a2xy`. No workflow of a package can have it. */
const KEY = /^call__[a-z0-9]{8}$/
const ID = /^call\._[a-z0-9]{8}$/
export const isCallKey = (key: string): boolean => KEY.test(key)
/** As the start of a run has it: `call._k3f9a2xy`. */
export const isCallId = (id: string): boolean => ID.test(id)
/** What stands in the place of a package and of a workflow. No file of a package can have these names. */
export const CALL_PACKAGE = 'call._'
export const CALL_WORKFLOW = 'call:address'
/** How a list names them, where it has no words of its own language for it. */
export const CALL_TITLES = { package: 'Calls of schedules', workflow: 'Call an address' }

/** As much of an answer is looked at, for a word in it and for its beginning. */
export const LOOKED_AT_BYTES = 100_000
/** Without a word: so many seconds, and so many calls one after the other. */
export const USUAL_WITHIN = 30
export const USUAL_FAILED = 3
export const USUAL_KEY_HEADER = 'Idempotency-Key'
const MOST_BODY = 100_000
const MOST_HEADERS = 30

/** `{{day_before}}`, wherever it stands in the path, in a header or in the body. */
const PLACE = /\{\{\s*([A-Za-z][\w-]{0,60})\s*\}\}/g
const isTimeValue = (name: string): name is TimeValue => (TIME_VALUES as readonly string[]).includes(name)
const unknownIn = (text: string): string | undefined => [...text.matchAll(PLACE)].map(([, name]) => name!).find((name) => !isTimeValue(name))
export const filled = (text: string, values: Readonly<Record<TimeValue, string>>): string => text.replace(PLACE, (_, name: string) => values[name as TimeValue])
const withTimes = (value: string, ctx: z.RefinementCtx): void => {
  const name = unknownIn(value)
  if (name !== undefined) ctx.addIssue({ code: 'custom', message: `has "{{${name}}}", and there is no such value of the time. There are ${TIME_VALUES.join(', ')}` })
}

/** Any time, to see what an address becomes. */
const SOME = valuesOfTime(new Date(0), 'UTC')
function pathProblem(path: string): string | null {
  if (path === '') return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('//')) return 'is a whole address. Write only what comes behind the address of the connection, such as "/stock/export"'
  if (!path.startsWith('/')) return 'has to begin with "/", such as "/stock/export"'
  if (/[#\\]|\p{Cc}/u.test(path)) return 'holds a sign that cannot stand in an address: "#", "\\" or a line break'
  // whatever it is filled with, it stays behind the address of the connection
  return URL.parse(`https://example.com/in${filled(path, SOME)}`)?.pathname.startsWith('/in/') ? null : 'leads out of the address of the connection'
}

/** The sign-in belongs to the connection. In a setting, each administrator could read it, and it would stand in the record. */
const OF_THE_SIGN_IN = /^(x-)?(api-?key|apikey|auth(entication|orization)?(-.*)?|access-?token|.*-?(secret|password|passwd|token))$/i

export const callSchema = z.strictObject({
  connection: z.string().regex(/^[a-z][a-z0-9-]{0,62}$/, 'is not the name of a connection').describe('A connection of the area of the kind "http". It holds the host, the sign-in and the secret.'),
  method: z.enum(CALL_METHODS).describe('GET and HEAD read. The others can change something, and need a role that the area names for it.'),
  path: z.string().max(2000).superRefine((value, ctx) => {
    const problem = pathProblem(value)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
    else withTimes(value, ctx)
  }).describe('What comes behind the address of the connection, with "?" and what follows it: "/stock/export?day={{day_before}}". Empty for the address itself.'),
  headers: z
    .record(HeaderNameSchema.refine((name) => !OF_THE_SIGN_IN.test(name), 'is part of the sign-in, which belongs to the connection'), z.string().max(2000).superRefine(withTimes).refine((value) => isHeaderValue(filled(value, SOME)), 'has a sign in it that cannot be sent in a header'))
    .refine((all) => Object.keys(all).length <= MOST_HEADERS, `are more than ${MOST_HEADERS}`)
    .refine((all) => new Set(Object.keys(all).map((name) => name.toLowerCase())).size === Object.keys(all).length, 'name a header twice')
    .describe('Headers beside those of the connection. No secret belongs here.')
    .optional(),
  body: z.string().max(MOST_BODY).superRefine(withTimes).describe('What is sent, as a text: JSON mostly. {{day_before}} and the other values of the time are filled in for each call.').optional(),
  expects: z
    .strictObject({
      from: z.int().min(200).max(599).describe('The smallest status of a good answer.'),
      to: z.int().min(200).max(599).describe('The largest one.'),
      contains: z.string().trim().min(1).max(500).describe(`Words that have to stand in the first ${LOOKED_AT_BYTES / 1000} KB of the answer.`).optional(),
    })
    .refine(({ from, to }) => from <= to, 'begins behind its end')
    .describe('Which answer is a good one. Without it, every status from 200 to 299.')
    .optional(),
  within: z.int().min(1).max(300).describe(`So many seconds a call may take. Without it, ${USUAL_WITHIN}.`).optional(),
  sameTwice: z
    .strictObject({ header: HeaderNameSchema.describe(`The header with the key of the call, the same one for each repeat. Without it, ${USUAL_KEY_HEADER}.`).optional() })
    .describe('The service can get the same call twice and does the work once, or doing it twice does no harm. Then a call without a clear answer is tried again too. Without it, a person looks first whether it happened.')
    .optional(),
  tell: z
    .strictObject({
      failed: z.int().min(0).max(100).describe(`After so many calls one after the other that went wrong. 0: never. Without it, ${USUAL_FAILED}.`).optional(),
      slowerThan: z.int().min(1).max(300).describe('When a call took longer than so many seconds. Without it, never.').optional(),
    })
    .describe('When the operators hear of it.')
    .optional(),
}).superRefine((all, ctx) => {
  if (!changes(all.method) && all.body !== undefined) ctx.addIssue({ code: 'custom', path: ['body'], message: `cannot be sent with ${all.method}. Take POST, or leave it out` })
  if (!changes(all.method) && all.sameTwice) ctx.addIssue({ code: 'custom', path: ['sameTwice'], message: `says nothing for ${all.method}: reading twice changes nothing` })
  if (all.method === 'HEAD' && all.expects?.contains !== undefined) ctx.addIssue({ code: 'custom', path: ['expects', 'contains'], message: 'cannot be found: an answer to HEAD has no text' })
  if (all.sameTwice && all.headers && Object.keys(all.headers).some((name) => name.toLowerCase() === (all.sameTwice!.header ?? USUAL_KEY_HEADER).toLowerCase())) ctx.addIssue({ code: 'custom', path: ['headers'], message: 'has the header that carries the key of the call. Leave it out: the Runtime makes the key' })
  if (all.tell?.slowerThan !== undefined && all.tell.slowerThan >= (all.within ?? USUAL_WITHIN)) ctx.addIssue({ code: 'custom', path: ['tell', 'slowerThan'], message: 'is never reached: the call ends before that. Take less than its longest time' })
})
export type ScheduleCall = z.output<typeof callSchema>

/** What a call may change, for how long it may take and how it says that it is the same one again: these make its release (`call-release.ts`). */
export interface CallWay {
  connection: string
  changes: boolean
  /** Seconds. */
  within: number
  /** The header with its key. Null: it sends none, and no call without a clear answer goes again by itself. */
  keyHeader: string | null
}
export const wayOfCall = ({ connection, method, within = USUAL_WITHIN, sameTwice }: ScheduleCall): CallWay => ({ connection, changes: changes(method), within, keyHeader: sameTwice ? (sameTwice.header ?? USUAL_KEY_HEADER) : null })

/** What one call sends and what it expects, with the values of its time: the input of its run. */
export function inputOfCall({ method, path, headers = {}, body, expects }: ScheduleCall, at: Date, timeZone: string): JsonObject {
  const values = valuesOfTime(at, timeZone)
  return {
    method, path: filled(path, values), headers: Object.entries(headers).map(([name, value]) => ({ name, value: filled(value, values) })), ...(body !== undefined && { body: filled(body, values) }),
    good_from: expects?.from ?? 200, good_to: expects?.to ?? 299, ...(expects?.contains !== undefined && { contains: expects.contains }),
  }
}

export const tellsAfter = ({ tell }: ScheduleCall): { failed: number; slowerThanMs: number | null } => ({ failed: tell?.failed ?? USUAL_FAILED, slowerThanMs: tell?.slowerThan === undefined ? null : tell.slowerThan * 1000 })

/** Why a schedule cannot call over a connection now. `gone`: the area has none of this name. `of_people`: it signs in as the person who works with it, and the clock is nobody. `in_message`: its sign-in stands inside of a SOAP message. */
export type CallTrouble = 'gone' | 'other_kind' | 'of_people' | 'in_message'
export function whyNoCall(connection: { kind: string; settings: JsonObject } | undefined): CallTrouble | null {
  if (!connection) return 'gone'
  if (connection.kind !== 'http') return 'other_kind'
  const { sign_in: signIn } = connection.settings
  if (typeof signIn !== 'object' || signIn === null) return null
  return 'person' in signIn ? 'of_people' : 'soap_header' in signIn ? 'in_message' : null
}
/** In English, for the page Problems and for a program that asks. The Console has its own words. */
export const troubleInWords = (connection: string, trouble: CallTrouble): string => ({
  gone: `the area has no connection "${connection}" any more`,
  other_kind: `the connection "${connection}" is not of the kind "http" any more`,
  of_people: `the connection "${connection}" signs in as the person who works with it, and nobody is there when the clock calls`,
  in_message: `the sign-in of the connection "${connection}" stands inside of a SOAP message, and a call of a schedule has none`,
})[trouble]
