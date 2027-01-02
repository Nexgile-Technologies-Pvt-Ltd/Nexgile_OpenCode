/** Two real databases, a company map over both, and numbers that somebody watches (USE-6): `acrossWorld` with a table whose days a test sets, and the clock that looks. */
import type { NumberWatch, NumberWatchBody, NumberWatchLook, NumberWatchPatch } from '@nexgile/platform-client'
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { DataEnv } from '../../../data-connections/env.ts'
import { apiTokenHandlers } from '../../../modules/api-tokens/handlers.ts'
import { acrossWorld } from '../../across/__tests__/across-world.ts'
import { companyMapVersionHandlers } from '../../versions/routes.ts'
import { LOOK_JOB, lookAtNumber, type LookedState, numbersDue } from '../clock.ts'
import { goalRunnerHandlers } from '../goal-runner.ts'
import { companyMapWatchedHandlers } from '../routes.ts'

export const DAY = 86_400_000
export const HOUR = 3_600_000
/** A Friday, before seven in Berlin. */
export const START = '2027-01-01T05:00:00.000Z'
export const SEVEN = '2027-01-01T06:00:00.000Z'
export const plus = (iso: string, ms: number): string => new Date(Date.parse(iso) + ms).toISOString()
export const dayOf = (iso: string, by = 0): string => plus(iso, by * DAY).slice(0, 10)

export async function watchedWorld() {
  const m = await acrossWorld(
    async ({ erpShop, crmShop }) => {
      await erpShop.admin.query(`create table sales.deliveries (no int generated always as identity primary key, done_on date, state text, pieces numeric(20, 2)); grant select on sales.deliveries to ${erpShop.reader}`)
      await crmShop.admin.query(`create table sales.calls (no int generated always as identity primary key, held_on date, agent text); grant select on sales.calls to ${crmShop.reader}`)
    },
    (deps, env) => ({ ...apiTokenHandlers(deps), ...companyMapVersionHandlers(deps), ...companyMapWatchedHandlers(deps, env), ...goalRunnerHandlers(deps, env) }),
    // the sources are looked at on that day as well, and not today: who looks at one later than the clock of a test says looks at it still
    { at: START },
  )
  const { x, sql } = m
  const may = (...agents_may: string[]) => ({ agents_may })
  const questions = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })
  await m.write('object/delivery', {
    title: 'Delivery', table: 'sales.deliveries', key: ['no'], questions: questions('erp'),
    fields: {
      no: { type: 'integer', description: 'Its number.', ...may('show', 'group') }, done_on: { type: 'string', format: 'date', description: 'The day.', ...may('show', 'group') },
      state: { type: 'string', description: 'How it went.', ...may('show', 'group') }, pieces: { type: 'string', format: 'decimal', description: 'How many.', ...may('show', 'add_up') },
    },
  })
  await m.approve('object/delivery')
  for (const [key, content] of Object.entries({
    'number/on-time': { title: 'Delivered on time', object: 'delivery', formula: '100 * count(state == "on time") / count()', unit: '%', day: 'done_on' },
    'number/pieces': { title: 'Pieces', object: 'delivery', formula: 'sum(pieces)', unit: 'pieces', day: 'done_on' },
    'number/complaints': { title: 'Complaints', object: 'complaint', formula: 'count()' },
  })) { await m.write(key, content); await m.approve(key) }

  const at = (rest = '', orgId = x.A) => `/api/v1/orgs/${orgId}/company-map/watched-numbers${rest}`
  const call = async (who: Person | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => { const { status, body: said, text } = await x.api.call(who, method, path, body, headers); return { status, body: said as any, text } }
  const must = async (who: Person, method: string, path: string, body?: unknown, status = 200) => {
    const answer = await call(who, method, path, body)
    if (answer.status !== status) throw new Error(`${method} ${path} answered ${answer.status} ${answer.text.slice(0, 1_000)}`)
    return answer.body
  }
  const body = (more: Partial<NumberWatchBody> = {}): NumberWatchBody => ({
    id: Bun.randomUUIDv7(), numberId: 'on-time', days: 1, rule: { is: 'under', limit: '95' }, leastRows: null, twice: false, quietDays: 3, when: { days: [1, 2, 3, 4, 5, 6, 7] }, time: '07:00', timeZone: 'Europe/Berlin', me: true, people: [], rooms: [], ...more,
  })
  const world = {
    ...m, at, call, must, body,
    /** The time of the service, from now on. Nobody has to sign in again after the days that go by. */
    async to(iso: string, moreMs = 0): Promise<void> {
      x.w.clock.now = Date.parse(iso) + moreMs
      // for a source too: whoever asks it then is not told any more that it was away a moment ago (ACR-9)
      await sql`delete from data_source_load`
      await sql`update user_sessions set idle_expires_at = '2029-01-01', absolute_expires_at = '2029-01-01' where idle_expires_at < '2028-12-31'`
    },
    /** So many deliveries of a day, and so many of them on time. */
    async day(day: string, all: number, onTime: number): Promise<void> {
      await m.erpShop.admin.query('delete from sales.deliveries where done_on = $1::date', [day])
      if (all > 0) await m.erpShop.admin.query(`insert into sales.deliveries (done_on, state, pieces) select $1::date, case when n <= $3::int then 'on time' else 'late' end, 1 from generate_series(1, $2::int) n`, [day, all, onTime])
    },
    async watch(more: Partial<NumberWatchBody> = {}, who: Person = m.editor): Promise<NumberWatch> { return (await must(who, 'POST', at(), body(more), 201)).watch },
    async one(id: string, who: Person = m.editor): Promise<{ watch: NumberWatch; looks: NumberWatchLook[] }> { return must(who, 'GET', at(`/${id}`)) },
    async changeWatch(id: string, patch: Omit<NumberWatchPatch, 'expectedVersion'>, who: Person = m.editor): Promise<NumberWatch> {
      const { watch } = await world.one(id, who)
      return (await must(who, 'PATCH', at(`/${id}`), { expectedVersion: watch.version, ...patch })).watch
    },
    /** What the workers do until nothing is left that is due now. Answers what became of each look. */
    async work(env: DataEnv = x.env): Promise<LookedState[]> {
      await numbersDue(env)
      const states: LookedState[] = []
      for (;;) {
        const jobs = (await sql`update jobs set status = 'done', finished_at = now() where kind = ${LOOK_JOB} and status = 'queued' returning org_id as "orgId", payload`) as unknown as Array<{ orgId: string; payload: { lookId: string } }>
        if (jobs.length === 0) return states
        for (const { orgId, payload } of jobs) states.push(await lookAtNumber(env, orgId, payload.lookId, new AbortController().signal))
      }
    },
    /** The same service while the sources are away, or say something else. */
    away: (error = () => new SqlFailure('not_sent', 'not_reachable', 'The database did not answer.', false)): DataEnv => ({
      ...x.env, sessions: new Proxy(x.env.sessions, { get: (target, key) => (key === 'read' || key === 'estimate' ? async () => { throw error() } : Reflect.get(target, key)) }),
    }),
    states: async (id: string, who: Person = m.editor): Promise<string[]> => (await world.one(id, who)).looks.map(({ state }) => state),
    told: async (): Promise<Array<{ type: string; who: string; payload: Record<string, any> }>> => ((await sql`
      select type, user_id as who, payload from notifications where type in ('company_map.number_told', 'company_map.watch_stopped') order by created_at, id`) as unknown as Array<{ type: string; who: string; payload: Record<string, any> }>).map((row) => ({ ...row })),
    audits: async (): Promise<Array<{ action: string; actor: string; target: string; details: Record<string, any> }>> => ((await sql`
      select action, actor_type as actor, target_id as target, details from audit_events where action like 'company_map.watch%' order by occurred_at, id`) as unknown as Array<{ action: string; actor: string; target: string; details: Record<string, any> }>).map((row) => ({ ...row })),
    /** Nobody watches anything, and it is the first morning again. */
    async clear(): Promise<void> {
      for (const table of ['company_map_number_watches', 'company_map_number_goals', 'company_map_uses', 'notifications', 'email_outbox', 'cowork_chat_messages', 'jobs', 'data_questions_across', 'data_questions']) await sql.unsafe(`delete from ${table}`)
      await m.erpShop.admin.query('truncate sales.deliveries')
      await m.reset()
      await world.to(START)
    },
  }
  return world
}
export type WatchedWorld = Awaited<ReturnType<typeof watchedWorld>>
