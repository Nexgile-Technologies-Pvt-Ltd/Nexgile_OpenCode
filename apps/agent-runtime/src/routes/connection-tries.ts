/**
 * "Try it" on the page of a system: one action of a ready connection, which a person tries before a package has it. It is a run like every try of a
 * draft (docs/agents/try-a-draft.md): only in an area for tests, only with a connection that is there for tests, with the limits of the connection, the
 * content checks and the record. Where the system asks a person first, whoever tries it is asked.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { searchOfConnection } from '@nexgile/agent-runtime/connectors/web'
import { getConnection } from '@nexgile/agent-runtime/store'
import { OrderFailed } from '@nexgile/agent-runtime/studio-link'
import { type CallLook, type CallToTry, packageOfCall, packageOfWebTry, WEB_TRIES } from '@nexgile/agent-runtime/tries'
import { checkData, type ObjectData, plainData } from '@nexgile/agent-spec/schema'
import { ShownBeforeView } from '@nexgile/agent-spec/shown-before'
import { putFilesIn, StudioLinkFile, TRY_LIMITS } from '@nexgile/agent-spec/studio-link'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Id } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { notThere } from './connections.ts'
import { personOf } from './people.ts'

const TRIES = '/api/v1/areas/:area/connections/:connection/tries'
const who = { kind: 'roles', roles: ['builder', 'operator', 'administrator'], people: true } as const
const one = z.object({ area: z.string(), connection: Id, try: z.uuid() })

/** `value`: as it is. `cut`: a long one is only the beginning of its JSON, and `bytes` says how long it is. */
const Shown = z.union([z.object({ cut: z.string(), bytes: z.number() }), z.object({ value: z.unknown() })])
const Look = z.object({
  /** `waits`: for the yes of whoever tries it (`asks`), or, without `asks`, until their own account works again. `stopped`: nobody looked at it for five minutes. */
  state: z.enum(['works', 'waits', 'done', 'failed', 'stopped']),
  /** What the system gave. Null: nothing yet, or nothing at all. */
  output: Shown.nullable(),
  /** Why it was not done, or why nobody knows. While it waits for its connection, what the system said last. */
  problem: z.object({ code: z.string(), message: z.string() }).nullable(),
  /** What somebody has to say yes to before it goes to the system. `shows`: what would come of a yes, as the system says it. */
  asks: z.object({ id: Id, title: z.string(), input: Shown, shows: ShownBeforeView.nullable() }).nullable(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
})
const STATES: Record<CallLook['state'], z.infer<typeof Look>['state']> = {
  queued: 'works', running: 'works', waiting: 'waits', paused: 'waits', done: 'done', failed: 'failed', overdue: 'stopped', canceled: 'stopped',
}
const lookOf = ({ state, asks, ...look }: CallLook): z.input<typeof Look> => ({
  ...look,
  state: STATES[state],
  asks: asks?.about.kind === 'approval' ? { id: asks.id, title: asks.title, input: asks.about.input, shows: asks.about.shows ?? null } : null,
})
const noSuchTry = (): HttpError => new HttpError('not_found', 'The connection has no such try. One that is older than 30 days is deleted.')

/** The words of a try that could not begin, as a refusal of a request. */
const CODES: Readonly<Record<string, HttpErrorCode>> = { area_not_for_tests: 'conflict', input_refused: 'bad_request', could_not_run: 'conflict' }
const refusalOf = (error: unknown): unknown => (error instanceof OrderFailed && Object.hasOwn(CODES, error.code) ? new HttpError(CODES[error.code]!, error.message, { reason: error.code }) : error)

/** What is wrong with the input, each at its field of the form. */
function checkInput(shape: ObjectData, input: JsonObject, files: readonly StudioLinkFile[]): void {
  const put = putFilesIn(shape, input, files.map(({ path }) => ({ path, file: '01991c1e-0000-7000-8000-000000000000' })))
  const problems = put.ok ? checkData(shape, plainData(shape, put.value)) : [{ path: [...put.path], code: 'wrong_type', message: 'takes no file' }]
  if (problems.length === 0) return
  throw new HttpError('bad_request', `The input does not fit: ${problems[0]!.message}`, { reason: 'input_refused', fields: problems.map(({ path, message, code }) => ({ field: ['input', ...path].join('.'), message, code })) })
}

/** The call that this action is, when it can be tried here. */
async function callToTry({ settings, store, readyConnections, personAccess }: Runtime, { area, connection, action, by }: { area: string; connection: string; action: string; by: string }): Promise<CallToTry> {
  const row = await store.inArea(area, (tx) => getConnection(tx, connection), 'connections.to_try')
  const search = row?.kind === 'web' && hasFeature(settings, area, 'web') ? searchOfConnection(row.settings) : null
  const standing = row && row.kind !== 'web' && hasFeature(settings, area, 'connections') ? (await readyConnections.list(area)).find((found) => found.connection === connection) : undefined
  if (!row || (!standing && !search)) throw notThere()
  // the gateway asks both once more before anything leaves
  if (!settings.areas.some(({ id, forTests }) => id === area && forTests)) throw new HttpError('conflict', 'This area is for real work. Try an action in an area for tests.', { reason: 'area_not_for_tests' })
  if (!row.forTests) throw new HttpError('conflict', `The connection "${connection}" is for real work. Mark one for tests in its settings, and try the action with that one.`, { reason: 'connection_not_for_tests' })
  if (search) {
    const tried = WEB_TRIES.find((one) => one === action)
    if (!tried || !(tried === 'answer' ? search.answers : search.finds.includes(tried))) throw new HttpError('not_found', `${search.name} does not do "${action}".`)
    return packageOfWebTry(connection, tried)
  }
  const { app, way } = standing!
  if (way === 'person' && (await personAccess.look(area, connection, by)) !== 'ready') throw new HttpError('conflict', `With "${connection}" each person works with an account of their own. Connect yours first.`, { reason: 'own_account_missing' })
  const call = packageOfCall({ app, action, connection, isOfPeople: way === 'person' })
  if (!call) throw new HttpError('not_found', `The system has no action "${action}".`)
  return call
}

export const connectionTryRoutes = [
  route({
    id: 'connections.tries.start',
    method: 'POST',
    path: TRIES,
    who,
    feature: ['connections', 'web'],
    summary: 'Tries one action of a ready connection, or a search with a connection to the web, and answers before it is done. Only in an area for tests, and with a connection that is there for tests. The same id once more is the same try.',
    params: one.omit({ try: true }),
    body: z.strictObject({
      /** Made by whoever asks. */
      id: z.uuid(),
      /** Its name in the catalogue. The newest version of it is tried. With a connection to the web: `pages`, `news`, `pictures`, `videos`, or `answer` for a question that the service answers itself. */
      action: Id,
      input: z.record(z.string(), z.unknown()),
      /** Made-up files with a name and a text, for the fields that take one. Their places are empty in `input`. */
      files: z.array(StudioLinkFile.omit({ kept: true }).strict()).max(TRY_LIMITS.files).optional(),
    }),
    anyText: 'the input goes to the system as it came, as that of a run does, and what it says is looked at like that of every run',
    answer: z.object({ id: z.uuid() }),
    errors: ['conflict', 'unprocessable'],
    async handle({ runtime, area, caller, params: { connection }, body: { id, action, input, files = [] } }) {
      const by = personOf(caller).id
      const call = await callToTry(runtime, { area, connection, action, by })
      if (files.length > 0 && !runtime.files.isOn(area)) throw new HttpError('conflict', 'This area takes no files yet: the settings of the installation do not switch on "files" there.', { reason: 'no_files' })
      checkInput(call.input, input as JsonObject, files)
      try {
        await runtime.tries.start({ id, area, call, input: input as JsonObject, files, by })
      } catch (error) {
        throw refusalOf(error)
      }
      runtime.log.info('connection_action_tried', { area, connection, action, by })
      return { id }
    },
  }),
  route({
    id: 'connections.tries.look',
    method: 'GET',
    path: `${TRIES}/:try`,
    who,
    feature: ['connections', 'web'],
    summary: 'How a try of an action stands, and what came back. Five minutes after nobody has asked this any more, a try that still waits is ended.',
    params: one,
    answer: Look,
    async handle({ runtime, area, params }) {
      const look = await runtime.tries.look(area, params.connection, params.try)
      if (!look) throw noSuchTry()
      return lookOf(look)
    },
  }),
  route({
    id: 'connections.tries.answer',
    method: 'POST',
    path: `${TRIES}/:try/answer`,
    who,
    feature: ['connections', 'web'],
    summary: 'Says yes or no to what a try asks before it goes to the system. Only whoever began the try can say it. In real work a person whom the package names is asked.',
    params: one,
    body: z.strictObject({ ask: Id, answer: z.enum(['yes', 'no']) }),
    answer: z.object({}),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params, body: { ask, answer } }) {
      const { isThere, problem } = await runtime.tries.say(area, params.connection, params.try, { do: 'decide', ask, answer, reason: answer === 'no' ? 'Whoever tried it said no.' : null }, personOf(caller).id)
      if (!isThere) throw noSuchTry()
      if (problem !== null) throw new HttpError('conflict', problem, { reason: 'not_taken' })
      return {}
    },
  }),
]
