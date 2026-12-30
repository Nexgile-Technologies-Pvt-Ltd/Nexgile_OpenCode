/**
 * "Check everything" on the page of a ready connection: the whole round with its account, for an administrator (RDY-3, docs/agents/check-a-connection.md).
 * It only reads, unless somebody lets it change something, which needs an area and a connection for tests. No answer holds an address, a text of the
 * system or a secret, but for what is left over there: whoever wanted the check has to find it.
 */
import { DIFFERENCES, STATES, type Why, WHYS } from '@nexgile/agent-connectors/proof'
import { type CheckNow, CheckRefused, type CheckView, ENDS, type WhyEnded } from '@nexgile/agent-runtime/connection-checks'
import { z } from 'zod'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { notThere } from './connections.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const CHECK = '/api/v1/areas/:area/connections/:connection/check'
const administrator = { who: { kind: 'roles', roles: ['administrator'], people: true }, feature: 'connections', params: z.object({ area: z.string(), connection: Id }) } as const
/** Somebody waits in front of the page. */
const ACCOUNT_MS = 30_000

const Words = z.object({ en: z.string(), de: z.string() })
const Found = z.object({
  kind: z.enum(['account', 'action', 'start', 'choice', 'fields', 'channel']),
  /** Its name in the catalogue. */
  name: z.string(),
  /** `refused`: the system or the settings say no, and that is right. `differs`: the system does something else than its made-up copy. */
  state: z.enum(STATES),
  /** Why it was refused, or not tried. */
  why: z.enum(Object.keys(WHYS) as [Why, ...Why[]]).nullable(),
  about: z.string().nullable(),
  /** In what it is not as the copy: the request, the place in the answer, and what stands there with us and over there. Never a value. */
  differences: z.array(z.object({ what: z.enum(DIFFERENCES), line: z.string().nullable(), at: z.string().nullable(), ours: z.string(), theirs: z.string() })),
  /** Of its slowest answer. */
  ms: z.number().nullable(),
  /** It was asked, and nothing came that it could have told. */
  isOnlyAsked: z.boolean().optional(),
})
const Now = z.object({
  /** It stands behind "Nexgile check", which is the name of everything that this check makes. */
  number: z.number(),
  /** The version of the interface of the system. */
  version: z.string().nullable(),
  ms: z.number(),
  results: z.array(Found),
  made: z.number(),
  takenAway: z.number(),
  /** What it tries at the moment. */
  doing: z.string().nullable(),
  /** Why nothing happens at the moment. `busy`: the system takes no more calls. `away`: it does not answer. `late`: it does not show yet what was done. */
  waits: z.enum(['busy', 'away', 'late']).nullable(),
})
const Last = z.object({
  id: z.uuid(),
  what: z.enum(['reads', 'changes']),
  /** It also makes what nobody can take away again. */
  lasts: z.boolean(),
  by: ChangedBy,
  at: Time,
  endedAt: Time.nullable(),
  /** `leaving`: it only takes away what it has made. */
  state: z.enum(['open', 'leaving', 'done', 'stopped', 'failed']),
  /** Why it ended before its time, or ends. */
  why: z.enum(Object.keys(ENDS) as [WhyEnded, ...WhyEnded[]]).nullable(),
  isStopAsked: z.boolean(),
  /** Whose account it was. Null: the key that encrypts it is not here. */
  account: z.string().nullable(),
  /** Null: it has not begun yet. */
  now: Now.nullable(),
  /** What somebody has to do over there in the middle of it. `isAgreed`: they do it now, and the check looks for it. */
  question: z.object({ number: z.number(), words: Words, link: z.string().nullable(), isAgreed: z.boolean() }).nullable(),
  /** What it could not take away. `at`: what the system calls it. Null: nobody has seen an answer, so nobody knows it. `isForGood`: nobody can take it away. */
  left: z.array(z.object({ action: z.string(), name: z.string(), at: z.string().nullable(), isForGood: z.boolean(), account: z.string() })),
  /** The settings or the secret of the connection are others by now. */
  isOld: z.boolean(),
})
const Look = z.object({
  /** Null: nobody has written yet how this system is checked. */
  can: z.object({
    app: z.string(),
    isMadeUp: z.boolean(),
    /** Each person works with an account of their own, so the check takes that of whoever begins it. */
    isOfPeople: z.boolean(),
    /** Why it may only read. Null: it may change something. */
    whyNoChanges: z.enum(['area_not_for_tests', 'connection_not_for_tests']).nullable(),
    /** What the check may work with. Without one, what needs it is not tried. */
    asks: z.array(z.object({ name: z.string(), title: Words, example: z.string() })),
    /** The actions whose things nobody can take away again. */
    lasts: z.array(z.string()),
  }).nullable(),
  last: Last.nullable(),
  /** When a check came to its end with the connection as it is now. */
  triedAt: Time.nullable(),
  timeZone: z.string(),
})
const lookOf = (view: CheckView, names: ReadonlyMap<string, string>): z.input<typeof Last> => ({ ...view, now: view.now && nowOf(view.now), by: { id: view.by, name: names.get(view.by) ?? null } })
const nowOf = ({ results, ...now }: CheckNow): z.input<typeof Now> => ({ ...now, results: results.map(({ times: _, ...one }) => one) })

const CODES: Partial<Record<CheckRefused['code'], HttpErrorCode>> = { not_its_name: 'bad_request', given_wrong: 'bad_request' }
const FIELD: Partial<Record<CheckRefused['code'], string>> = { not_its_name: 'account' }
/** The refusals of the module as those of a request. False: there is no such connection, or no such check. */
async function orRefused<T>(work: Promise<T | false | null>, gone = notThere): Promise<T> {
  const answer = await work.catch((err: unknown) => {
    if (!(err instanceof CheckRefused)) throw err
    const fields = [...(FIELD[err.code] === undefined ? [] : [FIELD[err.code]!]), ...err.fields.map((name) => `given.${name}`)]
    throw new HttpError(CODES[err.code] ?? 'conflict', err.message, { reason: err.code, ...(fields.length > 0 && { fields: fields.map((field) => ({ field, message: err.message, code: err.code })) }) })
  })
  if (answer === false || answer === null) throw gone()
  return answer
}
const noSuchCheck = (): HttpError => new HttpError('not_found', 'The connection has no such check. Another one may have begun since.')

export const connectionCheckRoutes = [
  route({
    ...administrator,
    id: 'connections.check.look',
    method: 'GET',
    path: CHECK,
    summary: 'What a check of this ready connection could do, and how the last one stands: it tries each action and each start with the account of the connection.',
    answer: Look,
    async handle({ runtime, area, params: { connection } }) {
      const { can, last, triedAt } = await orRefused(runtime.connectionChecks.look(area, connection))
      return { can, last: last && lookOf(last, await namesIn(runtime, area, [last.by])), triedAt, timeZone: zoneOf(runtime, area) }
    },
  }),
  route({
    ...administrator,
    id: 'connections.check.account',
    method: 'POST',
    path: `${CHECK}/account`,
    summary: 'Asks the system whose account a check would work with. Whoever lets a check change something types this name.',
    answer: z.object({ name: z.string() }),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { connection } }) {
      const { name } = await orRefused(runtime.connectionChecks.account(area, connection, personOf(caller).id, AbortSignal.timeout(ACCOUNT_MS)))
      return { name }
    },
  }),
  route({
    ...administrator,
    id: 'connections.check.begin',
    method: 'POST',
    path: CHECK,
    summary: 'Begins a check, and answers before it is done. It only reads, unless `what` says otherwise: that needs an area and a connection for tests, and the name of the account. The same id once more is the same check.',
    body: z.strictObject({
      /** Made by whoever asks. */
      id: z.uuid(),
      what: z.enum(['reads', 'changes']),
      /** Also what nobody can take away again. */
      lasts: z.boolean().default(false),
      /** What it may work with, by the names of `asks`. */
      given: z.record(z.string().max(100), z.string().trim().min(1).max(500)).default({}),
      /** The name of the account, typed by whoever says that it is there for tests. Only what changes something needs it. */
      account: z.string().max(500).nullable().default(null),
    }),
    answer: z.object({ id: z.uuid() }),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { connection }, body }) {
      const by = personOf(caller).id
      await orRefused(runtime.connectionChecks.begin(area, connection, body, by, AbortSignal.timeout(ACCOUNT_MS)))
      runtime.log.info('connection_check_began', { area, connection, what: body.what, by })
      return { id: body.id }
    },
  }),
  route({
    ...administrator,
    id: 'connections.check.stop',
    method: 'POST',
    path: `${CHECK}/stop`,
    summary: 'Stops a check after the call that runs. What it has made is taken away.',
    body: z.strictObject({ id: z.uuid() }),
    answer: null,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { connection }, body: { id } }) {
      const by = personOf(caller).id
      await orRefused(runtime.connectionChecks.stop(area, connection, id, by), noSuchCheck)
      runtime.log.info('connection_check_stopped', { area, connection, by })
    },
  }),
  route({
    ...administrator,
    id: 'connections.check.answer',
    method: 'POST',
    path: `${CHECK}/answer`,
    summary: 'Says whether somebody does what a check needs from a person over there. Without an answer within ten minutes, the check goes on without it.',
    body: z.strictObject({ id: z.uuid(), question: z.int().min(1).max(1_000), does: z.boolean() }),
    answer: null,
    errors: ['conflict'],
    async handle({ runtime, area, params: { connection }, body: { id, question, does } }) {
      await orRefused(runtime.connectionChecks.answer(area, connection, id, { question, does }), noSuchCheck)
    },
  }),
  route({
    ...administrator,
    id: 'connections.check.clean_up',
    method: 'POST',
    path: `${CHECK}/clean-up`,
    summary: 'Tries once more to take away what a check has left.',
    body: z.strictObject({ id: z.uuid() }),
    answer: null,
    errors: ['conflict'],
    async handle({ runtime, area, params: { connection }, body: { id } }) {
      await orRefused(runtime.connectionChecks.cleanUp(area, connection, id), noSuchCheck)
    },
  }),
  route({
    ...administrator,
    id: 'connections.check.files',
    method: 'GET',
    path: `${CHECK}/:check/files`,
    summary: 'What a check has found, as a text for an issue, and a test that shows what differs from our copy. Neither holds anything of the account.',
    params: administrator.params.extend({ check: z.uuid() }),
    answer: z.object({ report: z.object({ name: z.string(), text: z.string() }), test: z.object({ name: z.string(), text: z.string() }).nullable() }),
    async handle({ runtime, area, params: { connection, check } }) {
      return orRefused(runtime.connectionChecks.files(area, connection, check), noSuchCheck)
    },
  }),
]

const zoneOf = ({ settings }: Runtime, area: string): string => settings.areas.find(({ id }) => id === area)!.timeZone
