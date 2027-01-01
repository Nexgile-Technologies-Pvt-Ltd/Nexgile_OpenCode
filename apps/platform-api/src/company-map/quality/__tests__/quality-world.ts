/** The service of `askWorld` with a second source, questions whose answer somebody knows, and the jobs, which run when a test says so (PRV-2). */
import type { MapKnownNew, MapMeasure, MapQuality, MapQuestion } from '@nexgile/platform-client'
import type { GotByModel, ModelSays } from '../../../../test/helpers/scripted-chat.ts'
import { addMember, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { openShop } from '../../../data-connections/__tests__/data-world.ts'
import { askWorld, CHECK, COUNT, count, type Call } from '../../ask/__tests__/ask-world.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { qualityEnv, type QualityEnv } from '../env.ts'
import { lookForMeasures, workOnMeasure } from '../work.ts'

export { CHECK, COUNT, count }
export type Sent = { status: number; body: any; text: string }

export async function qualityWorld() {
  const w = await askWorld()
  const second = await openShop()
  const fiona = await w.w.signIn('fiona@a.test')
  await addMember(w.w, w.A, fiona, 'editor')
  // only one of the editors may ask it, beside those who look after the databases
  const finance = await w.x.connected(second.body({ name: 'finance', about: 'Invoices' }), { seen: { schemas: ['sales'], tables: [] }, audience: { of: 'people', people: [fiona.userId] } })
  await takeInWhatIsNew(sourcesEnv(w.app.deps))
  const at = (rest = '', orgId = w.A) => `/api/v1/orgs/${orgId}/company-map/quality${rest}`
  const send = (who: Person, method: string, rest: string, body?: unknown, { orgId = w.A, by = w.app }: { orgId?: string; by?: WorldApp } = {}): Promise<Sent> => by.call(who, method, at(rest, orgId), body)
  const ok = async <T>(answer: Promise<Sent>, status = 200): Promise<T> => {
    const got = await answer
    if (got.status !== status) throw new Error(`answered ${got.status} ${got.text.slice(0, 800)}`)
    return got.body as T
  }
  const env = (over: Partial<QualityEnv> = {}): QualityEnv => ({ ...qualityEnv(w.app.deps), ...over })
  const quality = (who = w.P.editor) => ok<MapQuality>(send(who, 'GET', ''))
  const questions = async (who = w.P.editor, query = '') => ok<{ items: MapQuestion[]; nextCursor: string | null }>(send(who, 'GET', `/questions?${query}`))
  const add = (question: string, known: MapKnownNew, { who = w.P.editor, sources = ['shop'], id = Bun.randomUUIDv7() as string } = {}) => ok<MapQuestion>(send(who, 'POST', '/questions', { id, question, known, sources }))
  const order = (who = w.P.editor, id = Bun.randomUUIDv7() as string) => ok<MapMeasure>(send(who, 'POST', '/measures', { id }))
  /** Everything that is ordered, until nothing waits any more. */
  async function work(over: Partial<QualityEnv> = {}): Promise<string[]> {
    const states: string[] = []
    for (let n = 0; n < 50; n++) {
      const [row] = (await w.w.t.admin`select org_id, id from company_map_measures where state = 'waiting' and next_try_at <= ${new Date(w.w.clock.now)} order by created_at limit 1`) as unknown as Array<{ org_id: string; id: string }>
      if (!row) return states
      states.push(await workOnMeasure(env(over), row.org_id, row.id, new AbortController().signal))
    }
    throw new Error(`It finds no end: ${states.join(', ')}`)
  }
  /** What the model does, by the words of the question. Another question gets no answer. */
  const answers = (by: Record<string, Call[] | ModelSays | ((got: GotByModel) => ModelSays)>) => w.model.reset((got) => {
    const question = got.talk.find((one) => one.startsWith('user: '))?.slice(6) ?? ''
    const says = by[question]
    if (says === undefined) return { calls: [['cannot_answer', { reasons: [{ why: 'missing', of: null }], closest: [] }]] }
    return typeof says === 'function' ? says(got) : Array.isArray(says) ? { calls: says } : says
  })
  const clean = async () => {
    w.model.reset()
    w.w.clock.now += 61_000
    for (const table of ['company_map_questions', 'company_map_measures', 'company_map_asked', 'data_pages', 'data_notes']) await w.w.t.admin.unsafe(`delete from ${table}`)
  }
  return {
    ...w, w, fiona, finance, second, at, send, ok, env, quality, questions, add, order, work, answers, clean, clock: (at?: Date) => lookForMeasures({ ...env(), ...(at && { now: () => at.getTime() }) }),
    table: async (name: 'company_map_questions' | 'company_map_measures' | 'company_map_measured' | 'company_map_asked') => (await w.w.t.admin.unsafe(`select * from ${name}`)).map((row: Record<string, unknown>) => ({ ...row })) as Array<Record<string, any>>,
    close: async () => { await w.close(); await second.close() },
  }
}
export type QualityWorld = Awaited<ReturnType<typeof qualityWorld>>
