/**
 * USE-6 (#2470): the routes of the numbers that somebody watches (`COMPANY_MAP_WATCHED_ROUTES`; docs/cloud/company-map-watched-numbers.md).
 *
 * A watch is its person's alone: for everybody else it is not there, whoever they are. Who makes one may ask for its number, and that is looked at again at each look (clock.ts). Whoever lost
 * that right still sees what they have, and can pause it or take it out.
 */
import type { OrgTx } from '@nexgile/db'
import { type COMPANY_MAP_WATCHED_ROUTES, NUMBER_WATCH_LIMITS as L, type NumberWatch, type NumberWatchBody, type NumberWatchLook, type NumberWatchRule, type NumberWatchTried } from '@nexgile/platform-client'
import type { AuditAction } from '../../audit/catalogue.ts'
import { auditActor } from '../../audit/route-hook.ts'
import type { AuditEventInput } from '../../audit/sink.ts'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { removeTrigger } from '../../cowork/task-triggers/change.ts'
import { type TaskStartsEnv, taskStartsEnvOf } from '../../cowork/task-starts/env.ts'
import { actorOf } from '../../cowork/task-starts/routes.ts'
import { dataEnv } from '../../data-connections/env.ts'
import { minuteOf, roomsFor, timeOf } from '../../data-connections/pages.ts'
import { like } from '../../data-connections/store.ts'
import { actingPerson } from '../../http/acting.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { textArray } from '../../modules/directory/store.ts'
import { giveNumber, NoValue } from '../numbers/give.ts'
import type { NumberOffer } from '../numbers/offers.ts'
import { endUse, reportUse } from '../versions/uses.ts'
import { lookNow, ownRowsIn, type WatchEnv, whyNothing } from './clock.ts'
import { goalsOfNumber } from './goals.ts'
import { type Hearing, hearingOf } from './hearing.ts'
import { holds, quietUntil } from './judge.ts'
import * as store from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each one asks sources. */
const ASKS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const NOW: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
/** Less than the route has, so that whoever tries hears why. */
const TRY_MS = 90_000

const ASK = { action: 'data.ask', orgFrom: 'params.orgId' } as const
/** Whose it is, is looked at below. */
const OWN = { action: 'org.read', orgFrom: 'params.orgId' } as const
const WRITTEN = { none: 'the handler writes the audit row in the transaction of the change' } as const

const notThere = () => new ApiError('not_found', 'You have no such watch.')
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message }] })
const full = () => new ApiError('limit_reached', `One person can watch at most ${L.ofPerson} numbers. Take one out that you do not need.`, { details: { limit: 'watched_numbers', max: L.ofPerson } })
const isSame = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other)

// ── how it is shown ──────────────────────────────────────────────────────────

const lookView = ({ id, dueAt, state, from, to, value, before, rows, sources, message, endedAt, nextTryAt }: store.LookRow, { ruleAt }: Pick<store.WatchRow, 'ruleAt'>): NumberWatchLook => ({
  id, dueAt: dueAt.toISOString(), state, from, to, value, before, rows, sources, message, endedAt: endedAt && endedAt.toISOString(), nextTryAt: nextTryAt && nextTryAt.toISOString(),
  isOld: endedAt !== null && ruleAt !== null && endedAt < ruleAt,
})
const ruleOf = ({ is, limit }: Pick<store.WatchRow, 'is' | 'limit'>): NumberWatchRule => (is === 'no_value' ? { is } : is === 'changes' ? { is, percent: Number(limit) } : { is, limit: limit! })
const limitOf = (rule: NumberWatchRule): string | null => (rule.is === 'no_value' ? null : rule.is === 'changes' ? String(rule.percent) : rule.limit)

/** What these people are called, and who of them may ask for each number. Somebody who is not in the organisation any more is not among them. */
async function peopleAs(env: WatchEnv, tx: OrgTx, ids: readonly string[]): Promise<(ids: readonly string[], numberId: string) => Promise<NumberWatch['people']>> {
  const rows = ids.length === 0 ? [] : await tx.named('company_map.watched_names')<{ id: string; name: string }>`
    select u.id, left(coalesce(nullif(u.display_name, ''), u.primary_email::text, ''), 300) as name from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.user_id = any(${textArray(ids)}::uuid[])`
  const names = new Map(rows.map(({ id, name }) => [id, name]))
  const known = new Map<string, Promise<Hearing | null>>()
  return async (of, numberId) => {
    const all: NumberWatch['people'] = []
    for (const id of of) {
      if (!names.has(id)) continue
      const key = `${id}/${numberId}`
      if (!known.has(key)) known.set(key, hearingOf(env, tx, id, numberId))
      all.push({ id, name: names.get(id)!, mayAsk: (await known.get(key)!) !== null })
    }
    return all.sort((a, b) => (a.name < b.name ? -1 : 1))
  }
}

async function viewsOf(env: WatchEnv, tx: OrgTx, userId: string, rows: readonly store.WatchRow[]): Promise<NumberWatch[]> {
  const ids = rows.map(({ id }) => id)
  const hearers = await store.hearersOf(tx, ids)
  const tasks = Map.groupBy(await store.tasksOf(tx, ids), ({ watchId }) => watchId)
  const lasts = await store.looksOf(tx, ids, 1)
  const people = await peopleAs(env, tx, [...new Set([...hearers.values()].flatMap((one) => one.people))])
  const offers = new Map<string, NumberOffer | null>()
  const rooms = new Map<string, NumberWatch['rooms'][number]>()
  const wanted = [...new Set([...hearers.values()].flatMap((one) => one.rooms))]
  if (wanted.length > 0) {
    // also one that a message cannot go to any more: whoever chose it sees that it is there
    for (const room of await tx.named('company_map.watched_rooms')<NumberWatch['rooms'][number]>`
      select r.id, left(r.name, 300) as name, left(p.name, 300) as program from cowork_chat_rooms r join cowork_chat_programs p on p.org_id = r.org_id and p.id = r.program_id where r.org_id = ${tx.orgId} and r.id = any(${textArray(wanted)}::uuid[])`) rooms.set(room.id, { ...room })
  }
  const views: NumberWatch[] = []
  for (const row of rows) {
    if (!offers.has(row.numberId)) offers.set(row.numberId, (await hearingOf(env, tx, userId, row.numberId))?.offer ?? null)
    const offer = offers.get(row.numberId)!
    const last = lasts.get(row.id)?.[0]
    views.push({
      id: row.id, number: { id: row.numberId, title: offer && offer.title, unit: offer && offer.unit, noDays: offer && offer.noDays, hasRows: offer !== null && offer.table !== null },
      days: row.days, rule: ruleOf(row), leastRows: row.leastRows, twice: row.twice, quietDays: row.quietDays, when: store.whenOf(row), time: timeOf(row.minute), timeZone: row.timeZone,
      me: row.me, people: await people(hearers.get(row.id)!.people, row.numberId), rooms: hearers.get(row.id)!.rooms.flatMap((id) => rooms.get(id) ?? []),
      tasks: (tasks.get(row.id) ?? []).slice(0, 100).map(({ watchId: _, workspace, name, ...task }) => ({ ...task, workspace: workspace.slice(0, 300), name: name.slice(0, 300) })),
      paused: row.paused, nextAt: row.nextAt && row.nextAt.toISOString(), toldAt: row.toldAt && row.toldAt.toISOString(),
      quietUntil: row.toldDue && quietUntil(row.toldDue, row.quietDays).toISOString(),
      // what its value was is for whoever may ask for it
      last: last && offer ? lookView(last, row) : null, version: row.version, createdAt: row.createdAt.toISOString(),
    })
  }
  return views
}

// ── what can be watched ──────────────────────────────────────────────────────

type Settings = Pick<store.WatchRow, 'days' | 'is' | 'leastRows' | 'twice'>
/** What this number cannot be watched with. */
function checkSettings({ offer: { noDays, table } }: Hearing, { days, is, leastRows, twice }: Settings): void {
  if (days !== null && noDays !== null) throw invalid('days', `cannot be chosen for this number. ${noDays}`)
  if (leastRows !== null && table === null) throw invalid('leastRows', 'is not possible for this number: it is worked out over several tables, and has no rows of its own')
  if (twice && is === 'changes') throw invalid('twice', 'is not possible for a change: it is held against the value before, which is another one each time')
}

async function checkHearers(env: WatchEnv, ctx: RequestContext, tx: OrgTx, userId: string, hearing: Hearing, { people, rooms }: store.Hearers): Promise<void> {
  if (people.includes(userId)) throw invalid('people', 'are the others: you have a field of your own')
  const there = people.length === 0 ? [] : await tx.named('company_map.watched_members')<{ id: string }>`select user_id as id from memberships where org_id = ${tx.orgId} and user_id = any(${textArray(people)}::uuid[])`
  const gone = people.findIndex((id) => !there.some((one) => one.id === id))
  if (gone >= 0) throw invalid(`people.${gone}`, 'is nobody in this organisation')
  const seesPrivate = memberAllows(orgScope(ctx).standing, 'knowledge.connect')
  for (const [index, id] of rooms.entries()) {
    const [room] = env.chatsOn(tx.orgId) ? await roomsFor(tx, { seesPrivate, id, limit: 1 }) : []
    if (!room) throw invalid(`rooms.${index}`, 'is no channel that a message can be sent to')
  }
  if (people.length + rooms.length === 0) return
  const ownRows = await ownRowsIn(env, tx, hearing)
  if (ownRows !== null) throw invalid(people.length > 0 ? 'people' : 'rooms', `cannot hear this number. ${NOT_FOR_OTHERS} ${ownRows}`)
}
const NOT_FOR_OTHERS = 'Its value is another one for each person, so only you can be told.'

const settingsOf = (body: Omit<NumberWatchBody, 'id' | 'numberId'>): store.WatchSettings => ({
  days: body.days, is: body.rule.is, limit: limitOf(body.rule as NumberWatchRule), leastRows: body.leastRows, twice: body.twice, quietDays: body.quietDays, ...store.timesOf(body.when), minute: minuteOf(body.time), timeZone: body.timeZone, me: body.me,
})

export function companyMapWatchedHandlers(deps: AppDeps, env: WatchEnv = dataEnv(deps), tasks: TaskStartsEnv = taskStartsEnvOf(deps)): Handlers<typeof COMPANY_MAP_WATCHED_ROUTES> {
  const now = (): Date => new Date(env.now())
  const inOrg = <T>(ctx: RequestContext, work: (tx: OrgTx, userId: string) => Promise<T>): Promise<T> => {
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return work(orgScope(ctx).tx, actingPerson(ctx))
  }
  type Notes = Extract<AuditAction, 'company_map.watch_added' | 'company_map.watch_changed' | 'company_map.watch_removed'>
  const noted = <A extends Notes>(ctx: RequestContext, tx: OrgTx, action: A, numberId: string, details: AuditEventInput<A>['details']): Promise<void> => {
    const { actorType: type, actorId: id } = auditActor(ctx.principal)
    return env.audit.record({ action, orgId: tx.orgId, actor: { type, id }, target: { type: 'company_map_entry', id: `number/${numberId}` }, outcome: 'success', details, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent') } as AuditEventInput<A>, tx)
  }
  /** That somebody else has one is nobody's business. */
  const mine = async (tx: OrgTx, userId: string, id: string, o?: { lock: boolean }): Promise<store.WatchRow> => {
    const row = await store.watchById(tx, id, o)
    if (!row || row.personId !== userId) throw notThere()
    return row
  }
  const answer = async (tx: OrgTx, userId: string, id: string) => {
    const row = await mine(tx, userId, id)
    const [watch] = await viewsOf(env, tx, userId, [row])
    const looks = (await store.looksOf(tx, [id], L.looks)).get(id) ?? []
    return { watch: watch!, looks: watch!.number.title === null ? [] : looks.map((look) => lookView(look, row)) }
  }

  return {
    'companyMapWatched.list': {
      authz: OWN, rateLimit: READS, audit: null,
      handle: (ctx, { query: { numberId, after } }) => inOrg(ctx, async (tx, userId) => {
        const rows = await store.watchesOf(tx, userId, { numberId, after, limit: L.page + 1 })
        const page = rows.slice(0, L.page)
        return { watches: await viewsOf(env, tx, userId, page), next: rows.length > L.page ? page.at(-1)!.id : null, total: await store.countWatches(tx, userId, { numberId }) }
      }),
    },
    'companyMapWatched.people': {
      authz: ASK, rateLimit: READS, audit: null,
      handle: (ctx, { query: { numberId, search } }) => inOrg(ctx, async (tx, userId) => {
        const words = search.split(/\s+/).filter(Boolean).slice(0, 10).map(like)
        const rows = await tx.named('company_map.watched_find')<{ id: string }>`
          select m.user_id as id from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.user_id <> ${userId} and u.disabled_at is null
            and (coalesce(u.display_name, '') || ' ' || coalesce(u.primary_email::text, '')) ilike all (${textArray(words)}::text[])
          order by lower(coalesce(nullif(u.display_name, ''), u.primary_email::text)) collate "C", m.user_id limit ${L.peopleFound + 1}`
        const ids = rows.slice(0, L.peopleFound).map(({ id }) => id)
        return { people: await (await peopleAs(env, tx, ids))(ids, numberId), isMore: rows.length > L.peopleFound }
      }),
    },
    'companyMapWatched.try': {
      // the sources are asked between two transactions, and none is open meanwhile
      authz: { ...ASK, transaction: 'authz-only' }, rateLimit: ASKS, audit: { none: 'each question to a source is written there with what became of it (data.asked), and the whole one as data.asked_across' },
      async handle(ctx, { params: { orgId }, body: { numberId, days, rule, leastRows, isHourly, timeZone, hasOthers: isForOthers } }) {
        const userId = actingPerson(ctx)
        const at = now()
        const over = store.daysOf({ days, hourly: isHourly, timeZone }, at)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { unit, whyNot } = await env.db.withOrg(orgId, async (tx) => {
          const hearing = await hearingOf(env, tx, userId, numberId)
          if (!hearing) throw invalid('numberId', NOT_YOURS)
          checkSettings(hearing, { days, is: rule.is, leastRows, twice: false })
          return { unit: hearing.offer.unit, whyNot: isForOthers ? await ownRowsIn(env, tx, hearing) : null }
        }, { name: 'company_map.watched_try', userId })
        const none = { value: null, rows: null, unit, from: over?.from ?? null, to: over?.to ?? null, sources: [], notes: [], holds: null, isFew: false, askedAt: at.toISOString() } satisfies Omit<NumberWatchTried, 'no'>
        if (whyNot !== null) return { ...none, no: { isAway: false, message: `${NOT_FOR_OTHERS} ${whyNot}` } }
        try {
          const { given, rows } = await giveNumber(env, { orgId, userId, token: null, isForOthers }, numberId, { ...(over && { from: over.from, to: over.to }), by: [], withRows: leastRows !== null }, ctx.signal, async () => {}, TRY_MS)
          const isFew = leastRows !== null && rows !== null && rows < leastRows
          return {
            value: given.value, rows, unit, from: given.from, to: given.to, sources: given.sources, notes: given.notes, isFew,
            holds: rule.is === 'changes' || isFew ? null : holds({ is: rule.is, limit: limitOf(rule) }, given.value, null), askedAt: given.askedAt, no: null,
          }
        } catch (error) {
          if (!(error instanceof NoValue)) throw error
          return { ...none, no: { isAway: error.reason === 'away' || error.reason === 'limit' || error.reason === 'changed', message: error.message.slice(0, 2_000) } }
        }
      },
    },
    'companyMapWatched.goals': {
      authz: ASK, rateLimit: READS, audit: null,
      handle: (ctx, { params: { numberId } }) => inOrg(ctx, async (tx, userId) => {
        // one that gives no answer at the moment is still theirs, and its goals say why they have no value
        const mayRead = (await hearingOf(env, tx, userId, numberId)) !== null || (await whyNothing(tx, userId, numberId)) === 'no_answer'
        return { goals: mayRead ? await goalsOfNumber(tx, userId, numberId, L.goals) : [] }
      }),
    },
    'companyMapWatched.add': {
      authz: ASK, rateLimit: CHANGES, audit: WRITTEN,
      handle: (ctx, { body }) => inOrg(ctx, async (tx, userId) => {
        const count = await store.countWatches(tx, userId, { lock: true })
        const before = await store.watchById(tx, body.id)
        // the same one once more, after a line that broke
        if (before) { if (before.personId === userId && before.numberId === body.numberId) return answer(tx, userId, body.id); throw new ApiError('conflict', 'Another watch has this id.') }
        if (count >= L.ofPerson) throw full()
        const hearing = await hearingOf(env, tx, userId, body.numberId)
        const meaning = hearing && (await store.meaningOf(tx, body.numberId))
        if (!hearing || meaning === null) throw invalid('numberId', NOT_YOURS)
        const settings = settingsOf(body)
        const hears = { people: body.people, rooms: body.rooms }
        checkSettings(hearing, settings)
        await checkHearers(env, ctx, tx, userId, hearing, hears)
        await store.insertWatch(tx, { id: body.id, personId: userId, numberId: body.numberId, ...settings, meaning: meaning!, nextAt: store.nextLook(settings, now()) }, now())
        await store.setHearers(tx, body.id, hears)
        await reportUse(tx, { part: 'watch', id: body.id, entries: [{ kind: 'number', id: body.numberId }], version: null, at: now() })
        await noted(ctx, tx, 'company_map.watch_added', body.numberId, { watch: body.id, rule: settings.is, people: body.people, rooms: body.rooms })
        return answer(tx, userId, body.id)
      }),
    },
    'companyMapWatched.one': { authz: OWN, rateLimit: READS, audit: null, handle: (ctx, { params }) => inOrg(ctx, (tx, userId) => answer(tx, userId, params.watchId)) },
    'companyMapWatched.change': {
      authz: OWN, rateLimit: CHANGES, audit: WRITTEN,
      handle: (ctx, { params, body: { expectedVersion, isPaused: pause, isRight, ...body } }) => inOrg(ctx, async (tx, userId) => {
        const row = await mine(tx, userId, params.watchId, { lock: true })
        if (row.version !== expectedVersion) throw new ApiError('conflict', undefined, { details: { reason: 'version_conflict', currentVersion: row.version } })
        const heard = (await store.hearersOf(tx, [row.id])).get(row.id)!
        const before = { days: row.days, rule: ruleOf(row), leastRows: row.leastRows, twice: row.twice, quietDays: row.quietDays, when: store.whenOf(row), time: timeOf(row.minute), timeZone: row.timeZone, me: row.me, ...heard }
        const given = Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined)) as Partial<typeof before>
        const next = { ...before, ...given }
        const settings = settingsOf(next)
        // whoever sets another limit has looked at the number as it is now
        const isLooked = isRight === true || (row.paused === 'meaning' && given.rule !== undefined)
        const isPaused = pause ?? (row.paused !== null && !(row.paused === 'meaning' && isLooked))
        const fields = WATCH_FIELDS.filter((field) => (field === 'paused' ? isPaused !== (row.paused !== null) : field === 'meaning' ? isLooked : !isSame(sorted(next[field]), sorted(before[field]))))
        if (fields.length === 0) return answer(tx, userId, row.id)
        let { meaning } = row
        // it can always be paused, also by whoever may not ask any more
        if (fields.some((field) => field !== 'paused') || !isPaused) {
          const hearing = await hearingOf(env, tx, userId, row.numberId)
          const today = hearing && (await store.meaningOf(tx, row.numberId))
          if (!hearing || today === null) throw invalid(isPaused ? 'rule' : 'isPaused', `cannot be changed now. The number ${NOT_YOURS}`)
          checkSettings(hearing, settings)
          await checkHearers(env, ctx, tx, userId, hearing, { people: next.people, rooms: next.rooms })
          if (isLooked) meaning = today!
          else if (!isPaused && meaning !== today) throw invalid('isRight', 'is needed: the number means something else since its limit was set, so look at the limit first')
        }
        const isMoved = fields.some((field) => field === 'when' || field === 'time' || field === 'timeZone')
        const paused = isPaused ? (row.paused ?? 'person') : null
        // what was seen with another limit, over other days, or before a break says nothing about the next look
        const isOther = isLooked || settings.hourly !== row.hourly || fields.some((field) => field === 'rule' || field === 'days' || field === 'leastRows')
        const isNew = isOther || (row.paused !== null && !isPaused)
        await store.updateWatch(tx, { id: row.id, ...settings, meaning, paused, nextAt: paused ? null : isMoved || row.nextAt === null ? store.nextLook(settings, now()) : row.nextAt }, { isNew, isOther, at: now() })
        if (fields.includes('people') || fields.includes('rooms')) await store.setHearers(tx, row.id, { people: next.people, rooms: next.rooms })
        if (paused && row.paused === null) await store.leaveOutWaiting(tx, row.id, now())
        await noted(ctx, tx, 'company_map.watch_changed', row.numberId, { watch: row.id, fields, rule: settings.is, people: next.people, rooms: next.rooms })
        return answer(tx, userId, row.id)
      }),
    },
    'companyMapWatched.remove': {
      authz: OWN, rateLimit: CHANGES, audit: WRITTEN,
      handle: (ctx, { params }) => inOrg(ctx, async (tx, userId) => {
        const row = await mine(tx, userId, params.watchId, { lock: true })
        // a start that waits for a watch which is not there would never start anything
        const starts = await store.tasksOf(tx, [row.id])
        for (const { workspaceId, taskId, triggerId } of starts.sort((a, b) => (`${a.workspaceId}:${a.taskId}` < `${b.workspaceId}:${b.taskId}` ? -1 : 1))) await removeTrigger(tx, tasks, actorOf(ctx), { workspaceId, taskId }, triggerId)
        await store.deleteWatch(tx, row.id)
        await endUse(tx, 'watch', row.id)
        await noted(ctx, tx, 'company_map.watch_removed', row.numberId, { watch: row.id, tasks: starts.length })
        return { ok: true as const }
      }),
    },
    'companyMapWatched.lookNow': {
      authz: ASK, rateLimit: NOW, audit: { none: 'what is asked and what is told are written there (data.asked, company_map.watch_told)' },
      handle: (ctx, { params }) => inOrg(ctx, async (tx, userId) => {
        const row = await mine(tx, userId, params.watchId, { lock: true })
        if (row.paused !== null) throw new ApiError('conflict', 'This watch is paused. Let it go on first.', { details: { reason: 'paused' } })
        await lookNow(env, tx, row.id)
        return answer(tx, userId, row.id)
      }),
    },
  }
}
const NOT_YOURS = 'is no number that counts in the company map and that you may ask'
export const WATCH_FIELDS = ['rule', 'days', 'leastRows', 'twice', 'quietDays', 'when', 'time', 'timeZone', 'me', 'people', 'rooms', 'paused', 'meaning'] as const
const sorted = (value: unknown): unknown => (Array.isArray(value) ? [...value].sort() : value)
