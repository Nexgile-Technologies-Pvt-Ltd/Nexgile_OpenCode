/** USE-3 (#2467): the CRM and the ERP of `acrossWorld`, a page over both of them, and the clock: what the service does at a time is done here by hand. */
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import type { DataAnswerLook, DataPage, DataSchedule, DataScheduleBody } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { askByTheClock, CLOCK_JOB } from '../../../data-connections/clock.ts'
import type { DataEnv } from '../../../data-connections/env.ts'
import { type AcrossWorld, acrossWorld, euros, INVOICES } from '../../across/__tests__/across-world.ts'

/** The map of the world is approved on this day. */
const WEDNESDAY = '2026-12-30T12:00:00.000Z'
export const THURSDAY = '2026-12-31T12:00:00.000Z'
export const MONDAY = '2027-01-04T07:00:00.000Z'
export const NEXT_MONDAY = '2027-01-11T07:00:00.000Z'
export const LOOK: DataAnswerLook = { question: 'What was the turnover of the regions last month?', unit: 'EUR', period: null, dataUntil: null, why: null, valueColumn: 'turnover', labelColumn: null, seriesColumn: null, row: 'last', checkColumn: null, checkedHow: null, because: 'The number is approved.' }
/** Two sources: the region stands in the CRM, and the invoices in the ERP. */
const REGIONS = "region IN ('North', 'South''s')"
export const LAST_MONTH = `SELECT turnover FROM customer WHERE ${REGIONS} AND during('last month')`
/** The invoices of a month of 2026 (1 is January). */
export const turnoverOf = (month: number, times = 1): string => euros(INVOICES.filter(({ no }) => 1 + (no % 12) === month).reduce((sum, { cents }) => sum + cents, 0) * times)
export const BY_MONTH = `SELECT date_trunc('month') AS month, turnover FROM customer WHERE ${REGIONS} AND during('2026') GROUP BY 1 ORDER BY 1`

export interface Told { type: string; who: string; payload: Record<string, unknown> }
export async function keptWorld(more?: Parameters<typeof acrossWorld>[0], routes?: Parameters<typeof acrossWorld>[1]) {
  const a: AcrossWorld = await acrossWorld(more, routes, { at: WEDNESDAY })
  const { x, editor } = a
  const at = (id = '', rest = '') => `/api/v1/orgs/${x.A}/data-pages${id && `/${id}`}${rest}`
  const status = async (who: Person, method: string, path: string, body?: unknown) => { const { status: code, body: said, text } = await x.api.call(who, method, path, body); return { code, said, text } }
  const pageOf = async (id: string, who: Person = editor): Promise<DataPage> => (await x.call(who, 'GET', at(id), undefined, 200)).page
  const world = {
    a, at, status, pageOf,
    /** Somebody more of this organisation. */
    async person(email: string, role: 'admin' | 'editor' | 'viewer' = 'editor'): Promise<Person> { const one = await x.w.signIn(email); await addMember(x.w, x.A, one, role); return one },
    async keep({ who = editor, question = LAST_MONTH, look = LOOK, title = 'Turnover of the regions', ...more }: { who?: Person; question?: string; look?: DataAnswerLook; title?: string; opensWith?: 'again' | 'kept' } = {}): Promise<DataPage> {
      const asked = await a.ask(question, { who })
      if (asked.question.state !== 'ok') throw new Error(`It was not asked: ${asked.question.message}`)
      const { page, no } = await x.call(who, 'POST', at(), { id: Bun.randomUUIDv7(), title, look, asked: asked.question.id, checked: null, ...more }, 200)
      if (!page) throw new Error(`It was not kept: ${JSON.stringify(no)}`)
      return page
    },
    open: async (id: string, who: Person = editor, body: object = {}) => x.call(who, 'POST', at(id, '/answers'), body, 200),
    async order(page: Pick<DataPage, 'id'>, more: Partial<DataScheduleBody> = {}, who: Person = editor): Promise<DataSchedule> {
      const id = Bun.randomUUIDv7()
      const { page: said } = await x.call(who, 'POST', at(page.id, '/schedules'), { id, when: { days: [1] }, time: '08:00', timeZone: 'Europe/Berlin', goesTo: { to: 'me' }, whenAway: 'later', ...more }, 201)
      return (said as DataPage).mySchedules.find((one) => one.id === id)!
    },
    schedule: async (page: Pick<DataPage, 'id'>, id: string, who: Person = editor): Promise<DataSchedule> => (await pageOf(page.id, who)).mySchedules.find((one) => one.id === id)!,
    /** Nobody has to sign in again after the days that go by here. */
    async to(iso: string, moreMs = 0): Promise<void> {
      x.w.clock.now = Date.parse(iso) + moreMs
      await x.w.t.admin`update user_sessions set idle_expires_at = '2029-01-01', absolute_expires_at = '2029-01-01'`
      await x.halfAMinute()
    },
    /** What the workers do until nothing is left. Answers how many questions they had. */
    async work(env: DataEnv = x.env): Promise<number> {
      await x.due()
      const jobs = (await x.w.t.admin`update jobs set status = 'done', finished_at = now() where kind = ${CLOCK_JOB} and status = 'queued' returning payload`) as Array<{ payload: { runId: string } }>
      for (const { payload } of jobs) await askByTheClock(env, x.A, payload.runId, new AbortController().signal)
      return jobs.length
    },
    told: async (): Promise<Told[]> => ((await x.w.t.admin`select type, user_id as who, payload from notifications where type like 'data.%' order by created_at, id`) as Told[]).map((row) => ({ ...row })),
    said: async (): Promise<Array<{ place: string; text: string }>> => ((await x.w.t.admin`select place, content->>'text' as text from cowork_chat_messages order by position`) as Array<{ place: string; text: string }>).map((row) => ({ ...row })),
    /** The same service while one of the sources does not answer. */
    away: ({ id }: { id: string }): DataEnv => ({ ...x.env, sessions: new Proxy(x.env.sessions, { get: (target, key) => (key === 'read' ? (connection: { id: string }, ...rest: unknown[]) => (connection.id === id ? Promise.reject(new SqlFailure('not_sent', 'not_reachable', 'The database did not answer.', false)) : (Reflect.get(target, key) as (...args: unknown[]) => unknown).call(target, connection, ...rest)) : typeof Reflect.get(target, key) === 'function' ? (Reflect.get(target, key) as () => unknown).bind(target) : Reflect.get(target, key)) }) }),
    /** What counts from the next morning on, with a word about it. */
    async changeAt(iso: string, key: string, content: Record<string, unknown>, note = ''): Promise<void> {
      await world.to(iso)
      const now = await a.map(editor, 'GET', `/entries/${key}`)
      await a.map(editor, 'PUT', `/entries/${key}`, { revision: now.revision, content: { ...now.content, ...content } })
      const { digest: seen, revision } = await a.map(a.admin, 'GET', `/entries/${key}`)
      await a.map(a.admin, 'POST', `/entries/${key}`, { decision: 'approve', seen, revision, note })
    },
    async clean(): Promise<void> {
      await a.reset()
      for (const table of ['data_pages', 'notifications', 'email_outbox', 'cowork_chat_messages', 'jobs', 'company_map_uses']) await x.w.t.admin.unsafe(`delete from ${table}`)
      await world.to(THURSDAY)
    },
  }
  return world
}
export type KeptWorld = Awaited<ReturnType<typeof keptWorld>>
