/**
 * For other programs (OPN-2): one answer that stays open for all runs that a key has started, and the addresses that the Runtime calls when a run
 * waits for a person or is over. docs/agents/programs.md is the page.
 */
import { CALLED_FOR, type Changed, type WebhookRefusal, type WebhookRefused } from '@nexgile/agent-runtime/programs'
import type { ListedCall, ListedWebhook } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { wantsStream } from '../http/event-streams.ts'
import { Cursor, cursorOf, Id, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { type AreaFollow, followArea, nextInArea, placeOf, startIn } from '../runs/follow.ts'
import { packagesForTitles } from '../runs/workflow-titles.ts'
import { personOf } from './people.ts'

const FEATURE = { feature: 'programs' } as const
const ADMINISTRATOR = { kind: 'roles', roles: ['administrator'], people: true } as const
/** Those who look after the calls: they send again what did not arrive. */
const KEEPERS = { kind: 'roles', roles: ['administrator', 'operator'], people: true } as const
const SEES = { kind: 'roles', roles: ['administrator', 'operator', 'auditor'] } as const
const AREA = '/api/v1/areas/:area/webhooks'
const CALLS = '/api/v1/areas/:area/webhook-calls'
const HookPath = z.object({ area: z.string(), webhook: Id })
const Why = reason('says why: it stands in the record of the area')
/** The version of what the person has before them. */
const Seen = z.int().min(1)

/** `null`: the Runtime makes one, and its answer shows it this one time. */
const Secret = z.strictObject({ service: z.enum(['vault', 'aws', 'azure']), /** Where it lies there, as for a secret of a connection. */ reference: z.string().min(1).max(1000) }).nullable()
const Address = z.string().trim().min(1).max(2000)
const Events = z.array(z.enum(CALLED_FOR)).min(1).max(CALLED_FOR.length)
/** `refunds.refund`: the package and its workflow. */
const Workflows = z.array(z.string().regex(/^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$/, 'is not a workflow such as refunds.refund').max(200)).min(1).max(200).nullable()
const What = { events: Events, /** Null: all of them. */ workflows: Workflows, /** Also what a run brought out, and the key of its case. */ withOutput: z.boolean() }

const Written = z.object({
  id: Id,
  /** Only now, and only one that the Runtime has made: the receiver needs it to see that a call is ours. */
  secret: z.string().nullable(),
})
const CODES: Record<WebhookRefusal, HttpErrorCode> = {
  address_wrong: 'bad_request', host_wrong: 'bad_request', host_inside: 'bad_request', host_never: 'bad_request', events_wrong: 'bad_request', secret_wrong: 'bad_request', there_already: 'conflict', too_many: 'conflict',
  not_there: 'not_found', changed: 'conflict', not_again: 'conflict',
}
const refusal = ({ reason: why, field, message }: WebhookRefused): HttpError =>
  new HttpError(CODES[why], field === null ? message : `The request is wrong: ${field}: ${message}`, { reason: why, ...(field !== null && { fields: [{ field, message, code: why }] }) })
function written(changed: Changed): z.input<typeof Written> {
  if (changed.kind === 'refused') throw refusal(changed)
  return { id: changed.id, secret: changed.secret }
}

const Outcome = {
  /** What the receiver answered. Null: nobody did, and `code` says why. */
  status: z.int().nullable(),
  /** `answer`, `redirect`, `timeout`, `connection`, `certificate`, `handshake`, `proxy`, `host_refused`, `no_such_host`, `host_inside`, `host_never`, `secret`. Null: it was taken. */
  code: z.string().nullable(),
  tookMs: z.int().nullable(),
}
const Hook = z.object({
  id: Id,
  /** `host`: the start of a run may name an address there. */
  kind: z.enum(['address', 'host']),
  address: z.string(),
  ...What,
  events: z.array(z.string()),
  workflows: z.array(z.string()).nullable(),
  version: z.int(),
  addedAt: Time,
  addedBy: z.string(),
  /** Where its secret lies: in the Runtime (`stored`), or in a key service. */
  secret: z.object({ source: z.enum(['stored', 'vault', 'aws', 'azure']), reference: z.string().nullable(), since: Time, /** Until then a call is signed with the one of before too. */ oldUntil: Time.nullable() }),
  /** Since when nothing is sent. `gone`: the receiver answered 410. `failed`: it took nothing for a day. */
  off: z.object({ since: Time, why: z.enum(['person', 'gone', 'failed']) }).nullable(),
  /** The calls that wait. */
  waiting: z.int(),
  /** The one that was tried last. `again`: when it is tried again. */
  last: z.object({ at: Time, ...Outcome, again: Time.nullable() }).nullable(),
})
const hookView = (row: ListedWebhook): z.input<typeof Hook> => ({
  id: row.id, kind: row.kind, address: row.address, events: row.events, workflows: row.workflows, withOutput: row.withOutput, version: row.version, addedAt: row.createdAt, addedBy: row.createdByName,
  secret: { source: row.secretSource, reference: row.secretReference, since: row.secretAt, oldUntil: row.oldSecretUntil },
  off: row.offAt && { since: row.offAt, why: row.offWhy! },
  waiting: row.waiting,
  last: row.lastAt && { at: row.lastAt, status: row.lastStatus, code: row.lastCode, tookMs: row.lastMs, again: row.offAt ? null : later(row.lastNextAt, row.restUntil) },
})
const later = (one: Date | null, other: Date | null): Date | null => (one && other && other > one ? other : one)

const Call = z.object({
  /** `webhook-id`: the same for every try. */
  id: Id,
  webhook: Id,
  address: z.string(),
  /** One of the four events, or `test`. */
  event: z.string(),
  /** Null: a test. */
  run: Id.nullable(),
  number: z.int().nullable(),
  /** `not_needed`: the address was removed, or the record of the run is gone. */
  state: z.enum(['waits', 'sent', 'given_up', 'not_needed']),
  at: Time,
  tries: z.int(),
  triedAt: Time.nullable(),
  again: Time.nullable(),
  ...Outcome,
  canSendAgain: z.boolean(),
})
const callView = (row: ListedCall): z.input<typeof Call> => ({
  id: row.id, webhook: row.webhookId, address: row.address, event: row.event, run: row.runId, number: row.number, state: row.state, at: row.createdAt, tries: row.tries, triedAt: row.triedAt, again: row.nextAt,
  status: row.status, code: row.code, tookMs: row.tookMs, canSendAgain: row.runId !== null && !row.isOff && (row.state === 'sent' || row.state === 'given_up'),
})

const ONE_CALL = { id: 'call_5b0c', webhook: '01991c1e', address: 'https://erp.acme.test/agents', event: 'run.done', run: '01a2', number: 9, state: 'sent', at: '2026-12-28T09:00:00.000Z', tries: 1, triedAt: '2026-12-28T09:00:00.200Z', again: null, status: 200, code: null, tookMs: 41, canSendAgain: true }

/** A place in the events of an area, as an event has it as its `id`. */
const Place = z.string().max(100).regex(/^[A-Za-z0-9-]+\.\d{1,15}$/, 'is not the id of an event of this area')
const AreaEvent = z.looseObject({
  /** For `after`, and for the header Last-Event-ID. */
  id: z.string(),
  type: z.string(),
  run: Id,
  /** The run with which its work began, when this one goes on with it, repeats it, or is its next try. Left out: it is that one. */
  firstRun: Id.optional(),
  number: z.int(),
  at: Time,
  package: z.string(),
  workflow: z.string(),
})
const Names = z.string().max(1000).transform((text) => text.split(',').map((name) => name.trim()).filter((name) => name !== '')).pipe(z.array(z.string().regex(/^[a-z_]+(\.[a-z_]+)*$/, 'is not the name of an event such as run.done')).min(1).max(50))
const goneAway = (): HttpError =>
  new HttpError('gone', 'The events after this one are not all here any more: it is older than 30 days, or the database came back from a backup. Follow without an id from now on, and look once at the runs of the time between.', { reason: 'events_gone' })

export const programRoutes = [
  route({
    id: 'events.follow',
    method: 'GET',
    path: '/api/v1/areas/:area/events',
    who: { kind: 'any_role' },
    ...FEATURE,
    summary: 'What happens in the runs that the caller has started, or in all runs of the area, as one stream: each event of their records once, in one order. With "Accept: text/event-stream" the answer stays open.',
    query: z.strictObject({
      /** `mine`: the runs that this access key or this person has started, with those that these have started. */
      of: z.enum(['mine', 'all']).default('mine'),
      package: Id.optional(),
      workflow: Id.optional(),
      /** Only these, with commas between them: `run.done,run.failed`. */
      events: Names.optional(),
      /** Also the tries of drafts. */
      tries: z.enum(['yes', 'no']).default('no'),
      /** The `id` of the last event that the caller has. The header Last-Event-ID counts before it. Without both it begins now. */
      after: Place.optional(),
    }),
    answer: {
      own:
        'With "Accept: text/event-stream", a text/event-stream (docs/agents/programs.md): each event has its place in the area as its `id`, a name such as `run.done`, and as its data the JSON of one of the "events" below, without `id` and `type`. An event `alive` comes at once and every 15 seconds, and has an `id` too. The answer ends after some minutes: come again with the last id in the header Last-Event-ID. As JSON, what has happened until now after `after`: ask again with `last` while `more` is true, and later for what is new.',
      type: 'text/event-stream',
      json: { 200: z.object({ events: z.array(AreaEvent), /** For `after` of the next request. */ last: z.string(), more: z.boolean() }) },
    },
    example: { answer: { events: [{ id: 'b41c.7', type: 'run.waits', for: 'approval', role: 'finance-lead', run: '01a2', number: 8, at: '2026-12-28T09:00:00.000Z', package: 'refunds', workflow: 'refund' }], last: 'b41c.7', more: false } },
    errors: ['gone', 'too_many', 'unavailable'],
    async handle({ runtime, request, area, caller, query }) {
      if (caller.kind === 'nobody') throw new HttpError('not_signed_in', 'Sign in first, or send an access key.')
      const from = await startIn(runtime, area, lastPlace(request) ?? query.after ?? null)
      if (from === null) throw new HttpError('unavailable', 'The events of this area are not noted yet. Try again in a moment.', { headers: { 'retry-after': '5' } })
      if (from === 'gone') throw goneAway()
      const what = whatOf(area, caller, query)
      if (wantsStream(request)) return (await runtime.streams.answer(request, caller, async (out) => followArea(runtime, what, from, caller, out), { isOn: () => hasFeature(runtime.settings, area, FEATURE.feature) }))!
      const { events, end } = await nextInArea(runtime, what, from, caller)
      return Response.json({ events: events.map(({ place, type, data }) => AreaEvent.parse({ ...data, id: place, type, at: new Date(data.at) })), last: placeOf(from.state, end), more: end < from.state.last })
    },
  }),
  route({
    id: 'webhooks.list',
    method: 'GET',
    path: AREA,
    who: SEES,
    ...FEATURE,
    summary: 'The addresses that the Runtime calls when a run waits for a person or is over, the hosts at which the start of a run may name one, and how the last call to each went.',
    answer: z.object({
      webhooks: z.array(Hook),
      /** For a choice: those of the packages that are active here, or that still have an open run. */
      workflows: z.array(z.object({ /** `refunds.refund` */ id: z.string(), title: z.string() })),
      /** The key services of this Runtime, where a secret can lie. */
      services: z.array(z.enum(['vault', 'aws', 'azure'])),
    }),
    async handle({ runtime, area }) {
      const [webhooks, packages] = await Promise.all([runtime.programs.webhooks.list(area), packagesForTitles(runtime, area)])
      const workflows = new Map(packages.toReversed().flatMap(({ manifest, workflows: all }) => Object.values(all).map(({ id, title }) => [`${manifest.name}.${id}`, title])))
      const { secrets } = runtime.settings
      return { webhooks: webhooks.map(hookView), workflows: [...workflows].map(([id, title]) => ({ id, title })).sort((a, b) => (a.id < b.id ? -1 : 1)), services: (['vault', 'aws', 'azure'] as const).filter((service) => secrets[service] !== undefined) }
    },
  }),
  route({
    id: 'webhooks.add',
    method: 'POST',
    path: AREA,
    who: ADMINISTRATOR,
    ...FEATURE,
    summary: 'Adds an address that is called from now on. Who did it and why stands in the record of the area.',
    body: z.strictObject({ address: Address, ...What, secret: Secret, reason: Why }),
    answer: Written,
    status: 201,
    example: { body: { address: 'https://erp.acme.test/agents', events: ['run.done', 'run.failed'], workflows: ['refunds.refund'], withOutput: false, secret: null, reason: 'The ERP books what is paid back.' }, answer: { id: '01991c1e', secret: 'whsec_…' } },
    errors: ['conflict'],
    handle: async ({ runtime, area, caller, body }) => written(await runtime.programs.webhooks.add(area, { ...body, actor: personOf(caller) })),
  }),
  route({
    id: 'webhooks.allow_host',
    method: 'POST',
    path: `${AREA}/hosts`,
    who: ADMINISTRATOR,
    ...FEATURE,
    summary: 'Allows that the start of a run names an address at this host. The calls to all addresses there are signed with the secret of the host.',
    body: z.strictObject({ host: z.string().trim().min(1).max(300), secret: Secret, reason: Why }),
    answer: Written,
    status: 201,
    errors: ['conflict'],
    handle: async ({ runtime, area, caller, body }) => written(await runtime.programs.webhooks.allowHost(area, { ...body, actor: personOf(caller) })),
  }),
  route({
    id: 'webhooks.change',
    method: 'PUT',
    path: `${AREA}/:webhook`,
    who: ADMINISTRATOR,
    ...FEATURE,
    summary: 'Changes for what an address is called. Another address is another entry: it gets a secret of its own.',
    params: HookPath,
    body: z.strictObject({ ...What, seen: Seen, reason: Why }),
    answer: Written,
    errors: ['conflict'],
    handle: async ({ runtime, area, caller, params: { webhook }, body }) => written(await runtime.programs.webhooks.change(area, webhook, { ...body, actor: personOf(caller) })),
  }),
  route({
    id: 'webhooks.switch',
    method: 'POST',
    path: `${AREA}/:webhook/switch`,
    who: ADMINISTRATOR,
    ...FEATURE,
    summary: 'Switches an address or a host off or on again. While it is off, nothing new is kept for it. What waited before is sent when it is on again.',
    params: HookPath,
    body: z.strictObject({ on: z.boolean(), seen: Seen, reason: Why }),
    answer: Written,
    errors: ['conflict'],
    handle: async ({ runtime, area, caller, params: { webhook }, body }) => written(await runtime.programs.webhooks.switch(area, webhook, { ...body, actor: personOf(caller) })),
  }),
  route({
    id: 'webhooks.renew_secret',
    method: 'POST',
    path: `${AREA}/:webhook/secret`,
    who: ADMINISTRATOR,
    ...FEATURE,
    summary: 'Gives an address or a host a new secret. For a day, each call is signed with both, so that the receiver has time to change.',
    params: HookPath,
    body: z.strictObject({ secret: Secret, seen: Seen, reason: Why }),
    answer: Written,
    errors: ['conflict'],
    handle: async ({ runtime, area, caller, params: { webhook }, body }) => written(await runtime.programs.webhooks.renew(area, webhook, { ...body, actor: personOf(caller) })),
  }),
  route({
    id: 'webhooks.remove',
    method: 'POST',
    path: `${AREA}/:webhook/remove`,
    who: ADMINISTRATOR,
    ...FEATURE,
    summary: 'Takes an address or a host away, with its secret. What waits for it is not sent.',
    params: HookPath,
    body: z.strictObject({ reason: Why }),
    answer: Written,
    handle: async ({ runtime, area, caller, params: { webhook }, body }) => written(await runtime.programs.webhooks.remove(area, webhook, { ...body, actor: personOf(caller) })),
  }),
  route({
    id: 'webhooks.test',
    method: 'POST',
    path: `${AREA}/:webhook/test`,
    who: KEEPERS,
    ...FEATURE,
    summary: 'Sends a signed test, which has to do with no run, and says what the receiver answered. It is never tried again.',
    params: HookPath,
    body: z.strictObject({ /** For a host: an address there. */ address: Address.optional() }),
    answer: z.object({ taken: z.boolean(), ...Outcome }),
    async handle({ runtime, area, caller, params: { webhook }, body }) {
      const answered = await runtime.programs.webhooks.test(area, webhook, { ...body, actor: personOf(caller) })
      if (answered.kind === 'refused') throw refusal(answered)
      return { taken: answered.isTaken, status: answered.status, code: answered.code, tookMs: answered.tookMs }
    },
  }),
  route({
    id: 'webhook_calls.list',
    method: 'GET',
    path: CALLS,
    who: SEES,
    ...FEATURE,
    summary: 'What was sent in the last 30 days and what waits, the newest first.',
    query: z.object({
      webhook: Id.optional(),
      run: Id.optional(),
      state: z.enum(['waits', 'sent', 'given_up', 'not_needed']).optional(),
      /** `next` of the page before. */
      before: Cursor.optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }),
    answer: z.object({ calls: z.array(Call), next: z.string().nullable() }),
    example: { answer: { calls: [ONE_CALL], next: null } },
    async handle({ runtime, area, query: { webhook, run, state, before, limit } }) {
      const found = await runtime.programs.webhooks.calls(area, { ...(webhook !== undefined && { webhookId: webhook }), ...(run !== undefined && { runId: run }), ...(state && { state }), ...(before && { before }), limit: limit + 1 })
      const calls = found.slice(0, limit)
      return { calls: calls.map(callView), next: found.length > limit ? cursorOf(calls.at(-1)!.createdAt, calls.at(-1)!.id) : null }
    },
  }),
  route({
    id: 'webhook_calls.send_again',
    method: 'POST',
    path: `${CALLS}/:call/again`,
    who: KEEPERS,
    ...FEATURE,
    summary: 'Sends a call once more, with the same number, so that a receiver that has it already knows it again.',
    params: z.object({ area: z.string(), call: Id }),
    body: z.strictObject({}),
    answer: z.object({ id: Id }),
    errors: ['conflict'],
    handle: async ({ runtime, area, caller, params: { call } }) => ({ id: written(await runtime.programs.webhooks.again(area, call, personOf(caller))).id }),
  }),
]

function whatOf(area: string, caller: Exclude<Caller, { kind: 'nobody' }>, { of, package: pack, workflow, events, tries }: { of: 'mine' | 'all'; package?: string | undefined; workflow?: string | undefined; events?: string[] | undefined; tries: 'yes' | 'no' }): AreaFollow {
  return {
    area, names: events ? new Set(events) : null,
    filter: { withTries: tries === 'yes', ...(of === 'mine' && { startedBy: caller.id }), ...(pack !== undefined && { package: pack }), ...(workflow !== undefined && { workflow }) },
  }
}

/** Of a header that is no place of ours, somebody else's number, nobody could say what was missed. */
function lastPlace(request: Request): string | null {
  const sent = request.headers.get('last-event-id')
  if (sent === null || sent === '') return null
  if (!Place.safeParse(sent).success) throw new HttpError('bad_request', 'The header Last-Event-ID is not the id of an event of this area.')
  return sent
}
