/**
 * "Check everything" of a database, an index, a model or a service that looks at texts, for an administrator (RDY-4, docs/agents/check-a-connection.md),
 * and what is known of each kind: how it was tried, when, and with which version. No answer holds a value of a row, a text of the company or a secret.
 */
import { isApp } from '@nexgile/agent-runtime/connectors/sql'
import { type CanProve, PROOF_ENDS, type ProofEnded, ProofRefused, type ProofView } from '@nexgile/agent-runtime/connection-proofs'
import { APARTS, MORE_WHYS, PROOF_KINDS, type ProofKind, type ProofWhy, STEPS, type StepName, TRIED, TRIED_WITH } from '@nexgile/agent-runtime/proof'
import { STATES, WHYS } from '@nexgile/agent-connectors/proof'
import { z } from 'zod'
import { PART_OF } from '../connection-proofs-part.ts'
import { hasFeature } from '../features.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const ALL = '/api/v1/areas/:area/checks-of-everything'
const ONE = `${ALL}/:kind/:name`
const Area = z.object({ area: z.string() })
const Place = Area.extend({ kind: z.enum(PROOF_KINDS), name: z.string().min(1).max(200) })
const administrator = { who: { kind: 'roles', roles: ['administrator'], people: true } } as const

const Step = z.enum([...new Set(Object.values(STEPS).flat())] as [StepName, ...StepName[]])
const Result = z.object({
  step: Step,
  /** Which one of several: a type, a rule, a language. Null: there is only one. */
  about: z.string().nullable(),
  /** `refused`: the system says no. `differs`: it is not as it should be. */
  state: z.enum(STATES),
  why: z.enum([...Object.keys(WHYS), ...Object.keys(MORE_WHYS)] as [ProofWhy, ...ProofWhy[]]).nullable(),
  /** Beside `why`: the step that did not work, a day or a code. */
  because: z.string().nullable(),
  /** In what it is not as it should be: a kind and a length, a number or a code. Never a value. */
  differs: z.array(z.object({ what: z.enum(APARTS), at: z.string().nullable(), ours: z.string(), theirs: z.string() })),
  /** What it has measured, such as `rows`, or the tokens as we count them (`ours`) and as the vendor does (`theirs`). */
  facts: z.record(z.string(), z.number()),
  /** Of its slowest answer. */
  ms: z.number().nullable(),
})
const Now = z.object({
  kind: z.enum(PROOF_KINDS),
  system: z.string(),
  title: z.string(),
  version: z.string().nullable(),
  day: z.string(),
  ms: z.number(),
  isWhole: z.boolean(),
  isStopped: z.boolean(),
  results: z.array(Result),
  made: z.number(),
  takenAway: z.number(),
  /** What it tries at the moment. */
  doing: z.object({ step: Step, about: z.string().nullable() }).nullable(),
  /** Why nothing happens at the moment. `busy`: the system takes no more calls. `away`: it does not answer. */
  waits: z.enum(['busy', 'away']).nullable(),
})
const Given = z.strictObject({
  /** It makes something of its own there, and takes it away again. */
  makes: z.boolean().default(false),
  /** Of a model: also its longest text, and questions until it takes no more. */
  costs: z.boolean().default(false),
  /** Of a database: the schema that an administrator of it has made with the script. */
  schema: z.string().max(41).nullable().default(null),
})
const Last = z.object({
  id: z.uuid(),
  given: Given,
  by: ChangedBy,
  at: Time,
  endedAt: Time.nullable(),
  /** `leaving`: it only takes away what it has made. */
  state: z.enum(['open', 'leaving', 'done', 'stopped', 'failed']),
  /** Why it ended before its time, or ends. */
  why: z.enum(Object.keys(PROOF_ENDS) as [ProofEnded, ...ProofEnded[]]).nullable(),
  isStopAsked: z.boolean(),
  /** Null: it has not begun yet. */
  now: Now.nullable(),
  /** What it could not take away. The check has made up these names. */
  left: z.array(z.string()),
  /** The settings are others by now. */
  isOld: z.boolean(),
})
const Look = z.object({
  can: z.object({
    system: z.string(),
    title: z.string(),
    /** Whoever lets a check make something there types this. */
    place: z.string(),
    /** The connection of a model. Null: a service of the settings file has none. */
    connection: z.string().nullable(),
    /** Why it only reads. Null: it can make something of its own. */
    whyOnlyReads: z.enum(['only_reads', 'area_not_for_tests', 'connection_not_for_tests']).nullable(),
    /** Some of its questions cost more than others. */
    hasDear: z.boolean(),
    /** What an administrator of the database runs, so that the check has tables. Null: there is nothing to run. `isReaderKnown`: false when somebody has to write the account into it. */
    script: z.object({ schema: z.string(), make: z.array(z.string()), drop: z.array(z.string()), isReaderKnown: z.boolean() }).nullable(),
  }),
  last: Last.nullable(),
  /** When a check came to its end with the settings as they are now. */
  triedAt: Time.nullable(),
  timeZone: z.string(),
})
const Tried = z.object({
  kind: z.enum(PROOF_KINDS), system: z.string(), title: z.string(),
  /** `program`: the same program on one machine. `made_up`: our copy of a service that is only in the cloud. */
  with: z.enum(TRIED_WITH),
  on: z.string(), version: z.string().nullable(), works: z.number(), without: z.array(z.string()),
})

const CODES: Partial<Record<ProofRefused['code'], HttpErrorCode>> = { not_its_place: 'bad_request', bad_schema: 'bad_request' }
const FIELD: Partial<Record<ProofRefused['code'], string>> = { not_its_place: 'place', bad_schema: 'given.schema' }
const NOTHING = 'This area has nothing of this name that can be checked.'
const NO_CHECK = 'There is no such check. Another one may have begun since.'
/** The refusals of the module as those of a request. */
async function orRefused<T>(work: Promise<T | false | null>, gone: string): Promise<T> {
  const answer = await work.catch((err: unknown) => {
    if (!(err instanceof ProofRefused)) throw err
    const field = FIELD[err.code]
    throw new HttpError(CODES[err.code] ?? 'conflict', err.message, { reason: err.code, ...(field !== undefined && { fields: [{ field, message: err.message, code: err.code }] }) })
  })
  if (answer === false || answer === null) throw new HttpError('not_found', gone)
  return answer
}
const lookOf = (view: ProofView, names: ReadonlyMap<string, string>): z.input<typeof Last> => ({ ...view, by: { id: view.by, name: names.get(view.by) ?? null }, now: view.now && { ...view.now, results: view.now.results } })
const canOf = (can: CanProve): z.input<typeof Look>['can'] => can
const isOn = ({ settings }: Runtime, area: string, kind: ProofKind): boolean => hasFeature(settings, area, PART_OF[kind])
/** A business system that is asked like a database has a part of its own. An area without it hears nothing of these systems. */
const canBe = (runtime: Runtime, area: string, { kind, system }: { kind: ProofKind; system: string }): boolean =>
  isOn(runtime, area, kind) && (kind !== 'database' || !isApp(system) || hasFeature(runtime.settings, area, 'app_sources'))

export const connectionProofRoutes = [
  route({
    ...administrator,
    id: 'proofs.list',
    method: 'GET',
    path: ALL,
    summary: 'Which databases, indexes, models and services that look at texts this area can have checked, and how the program knows that each kind works: tried how, when, and with which version.',
    params: Area,
    answer: z.object({
      /** What this area has, by the kinds whose part is switched on. */
      here: z.array(z.object({ kind: z.enum(PROOF_KINDS), name: z.string(), system: z.string(), title: z.string(), checkedAt: Time.nullable() })),
      tried: z.array(Tried),
      timeZone: z.string(),
    }),
    async handle({ runtime, area }) {
      // what there is and what it is called says a setting, and it can have been changed at another copy
      await runtime.areaSettings.look()
      return { here: await runtime.connectionProofs.all(area), tried: TRIED.filter((one) => canBe(runtime, area, one)).map((one) => ({ ...one })), timeZone: zoneOf(runtime, area) }
    },
  }),
  route({
    ...administrator,
    id: 'proofs.look',
    method: 'GET',
    path: ONE,
    summary: 'What a check of this database, index, model or service could do, and how the last one stands. `name`: of a connection, of the role of a model, or of a service of the settings file.',
    params: Place,
    answer: Look,
    async handle({ runtime, area, params: { kind, name } }) {
      await runtime.areaSettings.look()
      const { can, last, triedAt } = await orRefused(runtime.connectionProofs.look(area, { kind, name }), NOTHING)
      return { can: canOf(can), last: last && lookOf(last, await namesIn(runtime, area, [last.by])), triedAt, timeZone: zoneOf(runtime, area) }
    },
  }),
  route({
    ...administrator,
    id: 'proofs.begin',
    method: 'POST',
    path: ONE,
    summary: 'Begins a check, and answers before it is done. It only reads, unless `given.makes` says otherwise: that needs an area and a connection for tests, and its place. The same id once more is the same check.',
    params: Place,
    body: z.strictObject({
      /** Made by whoever asks. */
      id: z.uuid(),
      given: Given.prefault({}),
      /** Where it is, typed by whoever says that it is there for tests. Only what makes something needs it. */
      place: z.string().max(500).nullable().default(null),
    }),
    answer: z.object({ id: z.uuid() }),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { kind, name }, body }) {
      const by = personOf(caller).id
      await orRefused(runtime.connectionProofs.begin(area, { kind, name }, body, by), NOTHING)
      runtime.log.info('connection_proof_began', { area, kind, name, makes: body.given.makes, by })
      return { id: body.id }
    },
  }),
  route({
    ...administrator,
    id: 'proofs.stop',
    method: 'POST',
    path: `${ONE}/stop`,
    summary: 'Stops a check. What it has made is taken away.',
    params: Place,
    body: z.strictObject({ id: z.uuid() }),
    answer: null,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { kind, name }, body: { id } }) {
      const by = personOf(caller).id
      await orRefused(runtime.connectionProofs.stop(area, { kind, name }, id, by), NO_CHECK)
      runtime.log.info('connection_proof_stopped', { area, kind, name, by })
    },
  }),
  route({
    ...administrator,
    id: 'proofs.clean_up',
    method: 'POST',
    path: `${ONE}/clean-up`,
    summary: 'Tries once more to take away what a check has left.',
    params: Place,
    body: z.strictObject({ id: z.uuid() }),
    answer: null,
    errors: ['conflict'],
    async handle({ runtime, area, params: { kind, name }, body: { id } }) {
      await orRefused(runtime.connectionProofs.cleanUp(area, { kind, name }, id), NO_CHECK)
    },
  }),
  route({
    ...administrator,
    id: 'proofs.file',
    method: 'GET',
    path: `${ONE}/:check/file`,
    summary: 'What a check has found, as a text for an issue. It holds nothing of the company.',
    params: Place.extend({ check: z.uuid() }),
    answer: z.object({ name: z.string(), text: z.string() }),
    async handle({ runtime, area, params: { kind, name, check } }) {
      return orRefused(runtime.connectionProofs.file(area, { kind, name }, check), NO_CHECK)
    },
  }),
]

const zoneOf = ({ settings }: Runtime, area: string): string => settings.areas.find(({ id }) => id === area)!.timeZone
