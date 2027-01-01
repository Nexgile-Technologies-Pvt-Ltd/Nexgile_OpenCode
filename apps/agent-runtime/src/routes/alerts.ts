/**
 * The alerts of an area (OBS-4, #2050): what is asked, who is told and by which way, what was told in the last time, and who has taken it. An alert is a
 * setting, `alerts.<name>`: it is taken away with the routes of the settings. docs/agents/alerts.md is the page.
 */
import { ALERT_ID, ALERT_KINDS, type AlertRule, alertSchema, NOT_SENT, OF_CALLS, OF_LIMIT, OF_TRIES, reasonOf } from '@nexgile/agent-runtime/alerts'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { type AlertTimeRow, countRoles, getPersonInArea, listConnections, listLastAlerts, listToldAlerts, listTroubles, namesOfIds, pageOf, type PersonInArea, type ToldAlertRow } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { addressProblems } from '../alert-problems.ts'
import { hasFeature } from '../features.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, reason, Search, Time } from '../http/fields.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { rolesOf } from '../runs/may-see.ts'
import { subjectGone, thereNow, whyGone } from '../names-gone.ts'
import { packagesForTitles, titledAs, titlesIn } from '../runs/workflow-titles.ts'
import type { Runtime } from '../runtime.ts'
import type { AlertAnswer, WrongSecret } from '../saved-alerts.ts'
import { settingRefusal } from './area-settings.ts'
import { ChangedBy, personOf } from './people.ts'

const AREA = '/api/v1/areas/:area'
/** Whoever sees all alerts of the area. Everybody else sees those of which they were told. */
const SEE_ALL = ['administrator', 'operator', 'builder', 'auditor'] as const
export const seesAllAlerts = (roles: Iterable<string>): boolean => [...roles].some((role) => (SEE_ALL as readonly string[]).includes(role))
const CHANGES = { kind: 'roles', roles: ['administrator'], people: true } as const
const PAGE = 50

const AlertName = z.string().regex(ALERT_ID, 'is not a name: small letters, digits and "-", at most 64')
/** Of what was told, a budget that tells somebody has a name too, `limit:` and its own, and so has what the operators hear of runs that are tried again: `tries:operators`. */
const ToldName = z.string().refine((name) => ALERT_ID.test([OF_LIMIT, OF_TRIES, OF_CALLS].reduce((left, start) => (left === name && name.startsWith(start) ? name.slice(start.length) : left), name)), 'is not a name: small letters, digits and "-", at most 64')
/** What it asks, whom it tells and when, as the settings file writes it. */
const Rule = z.record(z.string(), z.unknown())
/** By the place of the way in `tell`. */
const Secrets = z.record(z.string().regex(/^\d$/, 'is not the place of a way'), z.string().max(10_000)).default({})
const Names = z.record(z.string(), z.string())

/** One time at which there was a cause. */
const Told = z.object({
  id: Id,
  alert: z.string(),
  /** What it is about: `connection`, `package`, `agent`, `workflow`, `budget`, `role`, `schedule`, `run`. With `several`, about many things together. */
  about: Names,
  /** The titles of `package`, `agent`, `workflow` and `tool`, where a release in use has them. */
  titles: Names,
  /** The question of the alert when it was told, as the settings file writes it. */
  asked: z.object({ when: Rule, forMinutes: z.number() }),
  /** The numbers, such as `percent` and `failed`. Never a text of a case. */
  found: Rule,
  since: Time,
  openedAt: Time,
  /** Who has said "I take it". */
  taken: z.object({ by: ChangedBy, at: Time }).nullable(),
  overAt: Time.nullable(),
  /** `fine`: the cause is gone. `off`, `removed`: somebody switched the alert off or took it away. */
  overWhy: z.enum(['fine', 'off', 'removed']).nullable(),
  /** When it is told again, if nobody takes it. */
  againAt: Time.nullable(),
  /** Whom it has reached, the first message first. */
  messages: z.array(z.object({
    /** `last`: the email to the administrators, because no way of the alert worked. */
    kind: z.enum(['open', 'again', 'over']),
    isLast: z.boolean(),
    by: z.enum(['email', 'teams', 'slack', 'webhook']),
    /** The person, the address of an email, the name of the chat or the address of the webhook. */
    to: z.string(),
    state: z.enum(['waits', 'sent', 'failed', 'not_needed']),
    tries: z.int(),
    /** What the other side answered. */
    status: z.int().nullable(),
    /** Why it did not arrive, as one word for a program and in words. */
    code: z.string().nullable(),
    problem: z.string().nullable(),
    at: Time,
    endedAt: Time.nullable(),
  })),
})

const NotNow = z.object({ id: Id, /** When it began, before somebody was told. */ since: Time, openedAt: Time, overAt: Time.nullable(), about: Names, isTaken: z.boolean() })

type Titles = ReturnType<typeof titlesIn>
function titlesOf(titles: Titles, { package: name, agent, workflow, tool }: { package?: string | undefined; agent?: string | undefined; workflow?: string | undefined; tool?: string | undefined }): Record<string, string> {
  const title = { package: name && titles.package(name), agent: name && agent && titles.agent(name, agent), workflow: name && workflow && titles.workflow(name, workflow), tool: name && tool && titles.tool(name, tool.slice(tool.indexOf(':') + 1)) }
  return Object.fromEntries(Object.entries(title).filter((one): one is [string, string] => Boolean(one[1])))
}
function shownTold(row: ToldAlertRow, titles: Titles): z.input<typeof Told> {
  const { id, alert, about, asked, found, since, openedAt, takenBy, takenByName, takenAt, overAt, overWhy, againAt, messages } = row
  return {
    id, alert, about, titles: titlesOf(titles, about), asked: asked as z.input<typeof Told>['asked'], found, since, openedAt: openedAt!, overAt, overWhy,
    againAt: overAt === null && takenBy === null ? againAt : null,
    taken: takenBy === null ? null : { by: { id: takenBy, name: takenByName }, at: takenAt! },
    messages: messages.map(({ kind, way, by, target, personId, personName, state, tries, status, code, at, endedAt }) => ({
      kind, isLast: way === 'last', by, to: personName ?? personId ?? target, state, tries, status, code, problem: code === null ? null : reasonOf({ status, code }), at, endedAt,
    })),
  }
}

type Context = Pick<RouteContext, 'runtime' | 'area' | 'caller'>
const zoneOf = ({ settings }: Runtime, area: string): string => settings.areas.find(({ id }) => id === area)!.timeZone
const seesAll = (caller: Caller, area: string): boolean => seesAllAlerts(rolesOf(caller, area))
/** What a question about told alerts is held to. A program with a key and none of these roles was told of nothing. */
const heldTo = ({ caller, area }: Context): { forPerson?: string } => (seesAll(caller, area) ? {} : { forPerson: caller.kind === 'person' ? caller.id : '' })

const nothing = (): HttpError => new HttpError('not_found', 'There is no such alert, or it is not for you.')

async function oneTold(context: Context, id: string): Promise<z.input<typeof Told>> {
  const { runtime, area } = context
  const [[row], packages] = await Promise.all([runtime.store.inArea(area, (tx) => listToldAlerts(tx, { id, ...heldTo(context), limit: 1 }), 'alerts.told_one'), packagesForTitles(runtime, area)])
  if (!row) throw nothing()
  return shownTold(row, titlesIn(packages))
}

async function personIn({ runtime, area, caller }: Context): Promise<PersonInArea> {
  const person = await runtime.store.inArea(area, (tx) => getPersonInArea(tx, personOf(caller).id), 'alerts.person')
  if (!person) throw new HttpError('forbidden', 'There is no such person here any more.')
  return person
}

/** Whoever looks after the runs of the area takes every alert, and everybody those of which they were told. */
function assertMayTake({ caller, area }: Context, { messages }: { messages: ToldAlertRow['messages'] }): void {
  const roles = rolesOf(caller, area)
  if (!roles.has('operator') && !roles.has('administrator') && !messages.some(({ personId }) => personId === personOf(caller).id)) throw new HttpError('forbidden', 'Operators, administrators and those who were told take an alert.')
}

const wrongSecret = ({ place, message }: WrongSecret): HttpError => new HttpError('bad_request', `The address or the secret of way ${place + 1} ${message}.`, { reason: 'wrong_secret', fields: [{ field: `secrets.${place}`, message }] })
/** A setting calls the whole of it "value". */
function refusalOf(answer: AlertAnswer & { kind: 'refused' | 'wrong_secret' }): HttpError {
  if (answer.kind === 'wrong_secret') return wrongSecret(answer)
  const { code, message, more } = settingRefusal(answer)
  return new HttpError(code, message, { ...more, ...(more.fields && { fields: more.fields.map((one) => ({ ...one, field: one.field.replace(/^value(?=\.|$)/, 'rule') })) }) })
}
function assertPages(runtime: Runtime, area: string): void {
  if (!hasFeature(runtime.settings, area, 'settings')) throw new HttpError('conflict', 'In this area only the settings file of the installation sets up alerts: the part "settings" is off.', { reason: 'only_in_file' })
}
/** What a test goes to, by the same rules as what is kept: no secret goes out without encryption. */
function readTell({ settings }: Runtime, tell: unknown): AlertRule['tell'] {
  const plain = settings.development !== null
  const read = alertSchema.shape.tell.safeParse(tell)
  const problems = read.success ? addressProblems(read.data, { plain }) : read.error.issues.map(({ path, message }) => ({ path: ['tell', ...path], message }))
  if (read.success && problems.length === 0) return read.data
  const fields = problems.map(({ path, message }) => ({ field: path.join('.'), message }))
  throw new HttpError('bad_request', `The field "${fields[0]!.field}" ${fields[0]!.message}.`, { fields })
}

export const alertRoutes = [
  route({
    id: 'alerts.list',
    method: 'GET',
    path: `${AREA}/alerts`,
    feature: 'alerts',
    who: { kind: 'any_role' },
    summary: 'The alerts of the area: when somebody is told, who, by which way, and when that was the last time. A person without the role of an administrator, operator, builder or auditor gets an empty list: they see the alerts of which they were told. No secret is in the answer.',
    answer: z.object({
      timeZone: z.string(),
      /** Whether you see all alerts of the area, or those of which you were told. */
      seesAll: z.boolean(),
      /** The installation has a mail server. Without one, every alert needs another way. */
      sendsMail: z.boolean(),
      /** You can change alerts here. */
      canChange: z.boolean(),
      /** The settings file locks the alerts, or no page changes a setting of this area. */
      locked: z.boolean(),
      twoPeople: z.boolean(),
      /** The roles that people have in this area, and how many have each: an email goes to all of them. */
      roles: z.array(z.object({ role: z.string(), people: z.int() })),
      /** What an alert can ask about here: the others belong to parts that are off. */
      kinds: z.array(z.enum(ALERT_KINDS as [string, ...string[]])),
      alerts: z.array(z.object({
        alert: z.string(),
        /** With everything that goes without saying. */
        rule: Rule,
        /** The titles of the package and the agent that it names, where a release in use has them. */
        titles: Names,
        /** In the order of the ways of the rule. Null: this way needs none. `missing`: nothing can go this way until an administrator gives it. */
        secrets: z.array(z.object({ state: z.enum(['kept', 'missing']), changedBy: ChangedBy.nullable(), changedAt: Time.nullable(), /** The one of before signs too until then. */ oldUntil: Time.nullable() }).nullable()),
        from: z.enum(['file', 'page']),
        /** The number of its newest change on a page. The next one names it. */
        change: z.int().nullable(),
        locked: z.boolean(),
        twoPeople: z.boolean(),
        /** The budget, the connection, the agent or the package that it names is not there any more, so it never comes. */
        isGone: z.boolean(),
        /** One of its ways did not work the last time. The page Problems says why. */
        isFailing: z.boolean(),
        last: NotNow.nullable(),
        /** What there is a cause for now. */
        now: z.array(NotNow),
      })),
      /** For a new area: those of the proposals that it does not have yet. */
      proposals: z.array(z.object({ alert: z.string(), rule: Rule })),
    }),
    async handle(context) {
      const { runtime, area, caller } = context
      const { areaSettings, savedAlerts, settingsDesk, settings, store } = runtime
      const hasPages = hasFeature(settings, area, 'settings')
      const all = seesAll(caller, area)
      // another copy of the Runtime may have changed one a moment ago
      await areaSettings.look()
      const rules = all ? areaSettings.of(area, 'alerts') : {}
      const [secrets, { lasts, connections, failing, roles }, packages] = await Promise.all([
        savedAlerts.secretsOf(area, rules),
        store.inArea(area, async (tx) => ({
          lasts: await listLastAlerts(tx),
          connections: new Set((await listConnections(tx)).map(({ name }) => name)),
          failing: new Set((await listTroubles(tx, { limit: 200 })).filter(({ code }) => code === NOT_SENT).map(({ about }) => about.alert)),
          roles: all ? await countRoles(tx) : [],
        }), 'alerts.list'),
        packagesForTitles(runtime, area),
      ])
      const titles = titlesIn(packages)
      const budgets = areaSettings.of(area, 'budgets')
      const there = Object.values(rules).some(({ when }) => 'package' in when && when.package !== undefined) ? await thereNow(runtime.releases, store, area) : null
      const isGone = ({ when }: AlertRule): boolean => ('package' in when && when.package !== undefined && whyGone({ package: when.package, agent: when.agent }, there!) !== null) || subjectGone({ when }, { connections, budgets }) !== null
      const short = ({ id, since, openedAt, overAt, about, takenBy }: AlertTimeRow) => ({ id, since, openedAt: openedAt!, overAt, about, isTaken: takenBy !== null })
      const fresh = settingsDesk.one(area, 'alerts.new')
      return {
        timeZone: zoneOf(runtime, area), seesAll: all, sendsMail: settings.mail !== null, canChange: hasPages && !fresh.isLocked && rolesOf(caller, area).has('administrator') && caller.kind === 'person', locked: fresh.isLocked || !hasPages, twoPeople: fresh.second !== 'never',
        roles, kinds: ALERT_KINDS.filter((kind) => savedAlerts.isThere(area, kind)),
        alerts: Object.entries(rules).map(([alert, rule]) => {
          const { isLocked, second, change } = settingsDesk.one(area, `alerts.${alert}`)
          const isSet = change !== null && change.not === null && change.row.value !== null
          return {
            alert, rule: rule as unknown as Record<string, unknown>, titles: titlesOf(titles, 'package' in rule.when ? rule.when : {}), from: isSet ? ('page' as const) : ('file' as const), change: change?.row.number ?? null, locked: isLocked || !hasPages, twoPeople: second !== 'never',
            secrets: secrets.get(alert)!.map((one) => (one === undefined ? null : one === null ? { state: 'missing' as const, changedBy: null, changedAt: null, oldUntil: null } : { state: 'kept' as const, changedBy: { id: one.changedBy, name: one.changedByName }, changedAt: one.changedAt, oldUntil: one.oldUntil })),
            isGone: isGone(rule), isFailing: failing.has(alert), last: lasts.has(alert) ? short(lasts.get(alert)!.last) : null, now: (lasts.get(alert)?.now ?? []).map(short),
          }
        }).toSorted((a, b) => a.alert.localeCompare(b.alert, 'en')),
        proposals: all ? savedAlerts.proposals(area).map(({ alert, rule }) => ({ alert, rule: rule as unknown as Record<string, unknown> })) : [],
      }
    },
  }),
  route({
    id: 'alerts.save',
    method: 'PUT',
    path: `${AREA}/alerts/:alert`,
    feature: 'alerts',
    who: CHANGES,
    summary: 'Makes an alert, changes it or switches it off, with what its ways need in the same step: the secret that signs the calls of a webhook, or the address that a chat has given. Both are stored encrypted, and nobody can read them back. A new secret of a webhook holds at once, and the one before it for a day more. An alert is taken away as every setting is.',
    params: z.object({ area: z.string(), alert: AlertName }),
    body: z.strictObject({
      rule: Rule,
      /** What is not here stays as it is. */
      secrets: Secrets,
      /** The number of its newest change. Null: there was none. */
      replaces: z.int().min(1).max(2_147_483_647).nullable(),
      reason: reason('says nothing: write why, for the record'),
    }),
    errors: ['conflict', 'too_large'],
    answer: z.object({
      /** `waits`: another administrator has to agree first. The secrets are given when somebody has. */
      state: z.enum(['changed', 'waits']),
      number: z.int().nullable(),
      proposal: Id.nullable(),
    }),
    async handle({ runtime, area, caller, params: { alert }, body: { rule, ...given } }) {
      assertPages(runtime, area)
      const by = personOf(caller).id
      const answer = await runtime.savedAlerts.save(area, { ...given, alert, rule: rule as Json, by })
      if (answer.kind !== 'saved') throw refusalOf(answer)
      runtime.log.info('alert_saved', { area, alert, by, waits: answer.proposal !== null })
      return { state: answer.proposal === null ? ('changed' as const) : ('waits' as const), number: answer.number, proposal: answer.proposal }
    },
  }),
  route({
    id: 'alerts.test',
    method: 'POST',
    path: `${AREA}/alerts/:alert/test`,
    feature: 'alerts',
    who: CHANGES,
    summary: 'Sends a test by each of these ways and waits for the answers, also of an alert that nobody has saved yet. The test of an email goes to whoever asks for it, and to nobody else. What is not in `secrets` is taken from what is kept.',
    params: z.object({ area: z.string(), alert: AlertName }),
    body: z.strictObject({ /** As in the rule. */ tell: z.array(z.unknown()).min(1).max(5), secrets: Secrets }),
    errors: [],
    answer: z.object({
      /** In the order of `tell`. */
      ways: z.array(z.object({ by: z.enum(['email', 'teams', 'slack', 'webhook']), ok: z.boolean(), /** What the other side answered. */ status: z.int().nullable(), /** Why it did not arrive, as one word for a program and in words. */ code: z.string().nullable(), problem: z.string().nullable() })),
    }),
    async handle(context) {
      const { runtime, area, params: { alert }, body } = context
      const tell = readTell(runtime, body.tell)
      const by = await personIn(context)
      const tested = await runtime.savedAlerts.test(area, alert, tell, body.secrets, by)
      if ('kind' in tested) throw wrongSecret(tested)
      runtime.log.info('alert_tested', { area, alert, by: by.id, ok: tested.every(({ ok }) => ok) })
      return { ways: tested.map(({ ok, status, code }, place) => ({ by: tell[place]!.by, ok, status, code: ok ? null : code, problem: ok ? null : reasonOf({ status, code }) })) }
    },
  }),
  route({
    id: 'alerts.turn_on',
    method: 'POST',
    path: `${AREA}/alert-proposals`,
    feature: 'alerts',
    who: CHANGES,
    summary: 'Turns on all alerts that are proposed for this area and that it does not have yet. They tell the operators and the administrators, the owner of an agent and the group of an approval by email. Where the installation sends no emails, `instead` says where all of them go.',
    body: z.strictObject({
      instead: z.strictObject({ way: z.unknown(), secret: z.string().max(10_000) }).nullable().default(null),
      reason: reason('says nothing: write why, for the record'),
    }),
    errors: ['conflict'],
    answer: z.object({ /** Those that are on now. */ made: z.array(z.string()), /** Those that wait for a second administrator. */ waits: z.array(z.string()) }),
    async handle({ runtime, area, caller, body: { instead, reason: why } }) {
      assertPages(runtime, area)
      const by = personOf(caller).id
      const [way] = instead ? readTell(runtime, [instead.way]) : []
      if (!way && runtime.settings.mail === null) throw new HttpError('bad_request', 'This installation sends no emails. Say where these alerts go.', { fields: [{ field: 'instead', message: 'is missing: this installation sends no emails' }] })
      const { made, waits, refused } = await runtime.savedAlerts.turnOn(area, { instead: way && instead ? { way, secret: instead.secret } : null, reason: why, by })
      runtime.log.info('alerts_turned_on', { area, by, made: made.length, waits: waits.length })
      if (refused) throw refusalOf(refused)
      return { made, waits }
    },
  }),
  route({
    id: 'alerts.told',
    method: 'GET',
    path: `${AREA}/told-alerts`,
    feature: 'alerts',
    who: { kind: 'any_role' },
    summary: 'What was told in the last ninety days, the newest first: what it was about, whom it has reached, who has taken it, and when it was over. An administrator, operator, builder or auditor sees everything, everybody else that of which they were told.',
    query: z.object({
      alert: ToldName.optional(),
      /** `now`: what is not over. */
      state: z.enum(['now', 'over']).optional(),
      /** Only what was told in so many days, and what is not over yet. */
      days: z.coerce.number().int().min(1).max(90).optional(),
      /** A part of the name of the alert, or of the name or the title of what it was about. */
      search: Search.optional(),
      after: Cursor.optional(),
      limit: z.coerce.number().int().min(1).max(100).default(PAGE),
    }),
    answer: z.object({ timeZone: z.string(), entries: z.array(Told), next: z.string().nullable() }),
    async handle(context) {
      const { runtime, area, query: { after, days, limit, ...query } } = context
      const since = days === undefined ? {} : { since: new Date(runtime.clock.now().getTime() - days * 24 * 60 * 60_000) }
      const packages = await packagesForTitles(runtime, area)
      const titled = query.search === undefined ? {} : { titled: titledAs(packages, query.search) }
      const found = await runtime.store.inArea(area, (tx) => listToldAlerts(tx, { ...query, ...titled, limit: limit + 1, ...since, before: after, ...heldTo(context) }), 'alerts.told')
      const titles = titlesIn(packages)
      const { page: rows, last } = pageOf(found, limit)
      return { timeZone: zoneOf(runtime, area), entries: rows.map((row) => shownTold(row, titles)), next: last ? cursorOf(last.openedAt!, last.id) : null }
    },
  }),
  route({
    id: 'alerts.told_one',
    method: 'GET',
    path: `${AREA}/told-alerts/:id`,
    feature: 'alerts',
    who: { kind: 'any_role' },
    summary: 'One alert that was told: the page behind the link of its messages.',
    params: z.object({ area: z.string(), id: Id }),
    errors: ['not_found'],
    answer: Told.extend({ timeZone: z.string(), /** You can take it, or give it back. */ mayTake: z.boolean() }),
    async handle(context) {
      const { runtime, area, caller, params: { id } } = context
      const told = await oneTold(context, id)
      const roles = rolesOf(caller, area)
      return { ...told, timeZone: zoneOf(runtime, area), mayTake: caller.kind === 'person' && told.overAt === null && (roles.has('operator') || roles.has('administrator') || !seesAll(caller, area)) }
    },
  }),
  route({
    id: 'alerts.take',
    method: 'PUT',
    path: `${AREA}/told-alerts/:id/taker`,
    feature: 'alerts',
    who: { kind: 'any_role', people: true },
    summary: '"I take it": from now on nobody hears of this alert again before it is over, and everybody sees who looks after it. When somebody was faster, the answer names them, and nothing changes.',
    params: z.object({ area: z.string(), id: Id }),
    errors: ['not_found', 'conflict'],
    answer: z.object({ /** Whoever has it now. */ by: ChangedBy, isYou: z.boolean() }),
    async handle(context) {
      const { runtime, area, params: { id } } = context
      const [person, row] = [await personIn(context), await rowOf(context, id)]
      assertMayTake(context, row)
      const taken = await runtime.alerts.take(area, id, person)
      if (!taken) throw new HttpError('conflict', 'It is over already, so nobody has to take it.', { reason: 'over' })
      const name = (await runtime.store.inArea(area, (tx) => namesOfIds(tx, { people: [taken.by] }), 'alerts.taker')).people[taken.by] ?? null
      if (taken.isNew) runtime.log.info('alert_taken', { area, alert: row.alert, by: person.id })
      return { by: { id: taken.by, name }, isYou: taken.by === person.id }
    },
  }),
  route({
    id: 'alerts.give_back',
    method: 'DELETE',
    path: `${AREA}/told-alerts/:id/taker`,
    feature: 'alerts',
    who: { kind: 'any_role', people: true },
    summary: 'Nobody looks after this alert any more: it is told again as before, as long as it lasts.',
    params: z.object({ area: z.string(), id: Id }),
    errors: ['not_found', 'conflict'],
    answer: null,
    async handle(context) {
      const { runtime, area, params: { id } } = context
      const [person, row] = [await personIn(context), await rowOf(context, id)]
      assertMayTake(context, row)
      if (!(await runtime.alerts.giveBack(area, id, person))) throw new HttpError('conflict', 'Nobody has taken it, or it is over already.', { reason: 'not_taken' })
      runtime.log.info('alert_given_back', { area, alert: row.alert, by: person.id })
    },
  }),
]

async function rowOf(context: Context, id: string): Promise<ToldAlertRow> {
  const [row] = await context.runtime.store.inArea(context.area, (tx) => listToldAlerts(tx, { id, ...heldTo(context), limit: 1 }), 'alerts.row')
  if (!row) throw nothing()
  return row
}
