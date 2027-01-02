/**
 * Two real databases and a company map (`acrossWorld`), with letters about claims in the CRM, and a model that does what each test says (DRF-5). What is right is worked out here from the same
 * list, so that a test never takes an answer of the product for the truth.
 */
import type { MapAnswer, MapAskLine, MapKnownNew, MapRightNumber, MapWrong, MapWrongSaid } from '@nexgile/platform-client'
import { type GotByModel, type ModelSays, ScriptedChat } from '../../../../test/helpers/scripted-chat.ts'
import type { Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { accountNo, type AcrossWorld, acrossWorld, CUSTOMERS, euros, regionOf } from '../../across/__tests__/across-world.ts'
import { askTheMap } from '../../ask/answer.ts'
import { type Call, MODEL } from '../../ask/__tests__/ask-world.ts'
import { lookForMeasures, workOnMeasure } from '../../quality/work.ts'
import { type WrongEnv, wrongEnv } from '../env.ts'
import { lookForWrong, workOnWrong } from '../work.ts'

/** 300 claims; every third customer wrote a second time. */
export const CLAIMS = 300
export const LETTERS = Array.from({ length: CLAIMS }, (_, at) => at + 1).flatMap((claim) => (claim % 3 === 0 ? [1, 2] : [1]).map((letter) => ({
  claim: `K-${String(claim).padStart(4, '0')}`, customer: (claim % CUSTOMERS) + 1, other: ((claim * (claim % 3 === 0 ? 4 : 7)) % CUSTOMERS) + 1, cameOn: `2026-${claim % 2 === 0 ? '10' : '11'}-${String((claim % 27) + 1).padStart(2, '0')}`, readOn: `2026-${claim % 5 === 0 ? '12' : '11'}-15`,
  closedOn: claim % 4 === 0 ? '2026-12-01' : null, isTest: claim % 17 === 0, site: claim % 5 < 2 ? 'HAM' : 'LYS', cost: letter * 1_000 + claim, gross: letter * 1_190 + claim,
})))
type Letter = (typeof LETTERS)[number]
const claimsOf = (fits: (one: Letter) => boolean): number => new Set(LETTERS.filter((one) => !one.isTest && fits(one)).map(({ claim }) => claim)).size
export const RIGHT = {
  open: String(claimsOf(({ closedOn }) => closedOn === null)), claims: String(claimsOf(() => true)), ofHamburg: String(claimsOf(({ site }) => site === 'HAM')),
  ofNorth: String(new Set(LETTERS.filter(({ isTest, customer }) => !isTest && regionOf(customer) === 'North').map(({ claim }) => claim)).size),
  cost: euros(LETTERS.filter(({ isTest }) => !isTest).reduce((sum, { cost }) => sum + cost, 0)),
  costInNovember: euros(LETTERS.filter(({ isTest, cameOn }) => !isTest && cameOn.startsWith('2026-11')).reduce((sum, { cost }) => sum + cost, 0)),
  closed: String(Number(((100 * LETTERS.filter(({ isTest, closedOn }) => !isTest && closedOn !== null).length) / LETTERS.filter(({ isTest }) => !isTest).length).toFixed(4))),
}

const may = (...agents_may: string[]) => ({ agents_may })
const TEXT = { type: 'string', description: 'A text.', ...may('show', 'group', 'join') }
const DAY = { type: 'string', format: 'date', description: 'A day.', ...may('show', 'group') }
const MONEY = { type: 'string', format: 'decimal', currency: 'EUR', description: 'An amount.', ...may('show', 'add_up') }
const SITES = [{ word: 'Hamburg', values: ['HAM'] }, { word: 'Lyon', values: ['LYS'] }]
/** What is right. */
export const ENTRIES: Record<string, Record<string, unknown>> = {
  'object/claim-letter': {
    title: 'Claim letter', table: 'sales.letters', key: ['letter_no'], questions: { connection: 'crm', time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] },
    fields: {
      letter_no: { type: 'integer', description: 'Its number.', ...may('show', 'group') }, claim_no: { ...TEXT, title: 'Claim' }, account_no: TEXT, other_no: TEXT, came_on: DAY, read_on: DAY, closed_on: { ...DAY, nullable: true },
      is_test: { type: 'boolean', description: 'Written by ourselves to try it.', ...may('show') }, site: { ...TEXT, value_words: SITES }, cost: MONEY, cost_gross: { ...MONEY, description: 'With tax.' },
    },
  },
  'link/letter-account': { title: 'came from', from: { object: 'claim-letter', fields: ['account_no'] }, to: { object: 'account', fields: ['account_no'] }, many: 'from' },
  'number/open-claims': { title: 'Open claims', object: 'claim-letter', formula: 'count_different(claim_no)', where: 'is_missing(closed_on) and not is_test', day: 'came_on' },
  'number/all-claims': { title: 'Claims', object: 'claim-letter', formula: 'count_different(claim_no)', where: 'not is_test', day: 'came_on' },
  'number/claim-cost': { title: 'Cost of claims', object: 'claim-letter', formula: 'sum(cost)', where: 'not is_test', unit: 'EUR', day: 'came_on' },
  'number/share-closed': { title: 'Closed claim letters', object: 'claim-letter', formula: '100 * count(not is_missing(closed_on)) / count()', where: 'not is_test', unit: '%', day: 'came_on' },
}

export const withMap = (query: string, args: object = {}): Call => ['count_with_map', { query, row: 'last', no_check: 'There is only one table of them.', ...args }] as Call
type Does = Call[] | ModelSays | ((got: GotByModel) => ModelSays | Promise<ModelSays>)
/** Calls of any shape, as a model can write them. */
export const calls = (...all: Array<[name: string, args: object]>): ModelSays => ({ calls: all as never })
/** How a question that looks why an answer is wrong begins. */
export const LOOKS = 'The question was: '

export async function wrongWorld() {
  const w: AcrossWorld = await acrossWorld(async ({ crmShop }) => {
    await crmShop.admin.query(`
      create table sales.letters (letter_no int primary key, claim_no text, account_no text, other_no text, came_on date, read_on date, closed_on date, is_test boolean, site text, cost numeric(20, 2), cost_gross numeric(20, 2));
      grant select on sales.letters to ${crmShop.reader};`)
    const of = <T>(what: (one: Letter) => T): T[] => LETTERS.map(what)
    await crmShop.admin.query('insert into sales.letters select * from unnest($1::int[], $2::text[], $3::text[], $4::text[], $5::date[], $6::date[], $7::date[], $8::boolean[], $9::text[], $10::numeric[], $11::numeric[])', [
      LETTERS.map((_, at) => at + 1), of(({ claim }) => claim), of(({ customer }) => accountNo(customer)), of(({ other }) => accountNo(other)), of(({ cameOn }) => cameOn), of(({ readOn }) => readOn), of(({ closedOn }) => closedOn), of(({ isTest }) => isTest), of(({ site }) => site),
      of(({ cost }) => euros(cost)), of(({ gross }) => euros(gross)),
    ])
  })
  const model = new ScriptedChat()
  const app: WorldApp = w.x.w.app({ deps: { flags: w.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  const base = wrongEnv(app.deps)
  const env = (over: Partial<WrongEnv> = {}): WrongEnv => ({ ...base, againMs: [], ...over })
  const made = await app.call(w.admin, 'POST', `/api/v1/orgs/${w.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up-key-0001' })
  if (made.status !== 201) throw new Error(`The connection was not made: ${made.status} ${made.text}`)
  for (const [key, content] of Object.entries(ENTRIES)) { await w.write(key, content); await w.approve(key) }

  const at = (rest = '', orgId = w.x.A) => `/api/v1/orgs/${orgId}/company-map${rest}`
  const send = (who: Person, method: string, rest: string, body?: unknown, orgId = w.x.A) => app.call(who, method, at(rest, orgId), body)
  const ok = async <T>(answer: ReturnType<typeof send>, status = 200): Promise<T> => {
    const got = await answer
    if (got.status !== status) throw new Error(`answered ${got.status} ${got.text.slice(0, 800)}`)
    return got.body as T
  }
  /** What the model does, by the words of the question. `looks`: what it does when it looks why an answer is wrong. Another question gets no answer. */
  const answers = (by: Record<string, Does>, looks?: Does) => model.reset((got) => {
    const question = got.talk.find((one) => one.startsWith('user: '))?.slice(6) ?? ''
    const says = question.startsWith(LOOKS) ? looks : by[question]
    if (says === undefined) return question.startsWith(LOOKS) ? { calls: [['finish', { verdict: 'unknown' }]] } : { calls: [['cannot_answer', { reasons: [{ why: 'missing', of: null }], closest: [] }]] }
    return typeof says === 'function' ? says(got) : Array.isArray(says) ? { calls: says } : says
  })
  async function ask(question: string, { who = w.editor }: { who?: Person } = {}): Promise<MapAnswer & { id: string }> {
    const lines: MapAskLine[] = []
    const id = Bun.randomUUIDv7()
    await askTheMap(app.deps, env(), {
      orgId: w.x.A, userId: who.userId, manages: who === w.admin || who === w.owner, id, question, follows: null, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) },
    })
    const answer = lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0]
    if (!answer) throw new Error(`no answer: ${JSON.stringify(lines)}`)
    return { ...answer, id }
  }
  const say = (about: string, { who = w.editor, kind = 'asked', id = Bun.randomUUIDv7() as string, said = null, right = null }: { who?: Person; kind?: string; id?: string; said?: string | null; right?: string | MapRightNumber | null } = {}) =>
    send(who, 'POST', '/wrong-answers', { id, about: { kind, id: about }, said, right: typeof right === 'string' ? { is: right, row: null } : right })
  /** Everything that waits is looked at, until nothing waits any more. */
  async function work(over: Partial<WrongEnv> = {}): Promise<string[]> {
    const states: string[] = []
    for (let n = 0; n < 30; n++) {
      const [row] = (await w.sql`select org_id, id from company_wrong_answers where state = 'looking' and next_try_at <= ${new Date(w.x.w.clock.now)} and (held_until is null or held_until < ${new Date(w.x.w.clock.now)}) order by created_at limit 1`) as unknown as Array<{ org_id: string; id: string }>
      if (!row) return states
      states.push(await workOnWrong(env(over), row.org_id, row.id, new AbortController().signal))
    }
    throw new Error(`It finds no end: ${states.join(', ')}`)
  }
  /** The questions with known answers are asked, and a new version counts when none of them is worse. */
  async function measured(): Promise<string[]> {
    const states: string[] = []
    w.x.w.clock.now += 61_000
    await lookForMeasures(env())
    for (let n = 0; n < 20; n++) {
      const [row] = (await w.sql`select org_id, id from company_map_measures where state = 'waiting' order by created_at limit 1`) as unknown as Array<{ org_id: string; id: string }>
      if (!row) return states
      states.push(await workOnMeasure(env(), row.org_id, row.id, new AbortController().signal))
    }
    throw new Error('It is measured without an end')
  }
  const wrong = (id: string, who: Person = w.admin) => ok<MapWrong>(send(who, 'GET', `/wrong-answers/${id}`))
  return {
    ...w, w, model, app, env, at, send, ok, answers, ask, say, work, measured, wrong,
    said: async (...args: Parameters<typeof say>) => ok<MapWrongSaid>(say(...args)),
    saids: async (who: Person = w.editor, query = '') => (await ok<{ items: MapWrongSaid[] }>(send(who, 'GET', `/wrong-answers/said?${query}`))).items,
    wrongs: async (who: Person = w.admin, query = '') => (await ok<{ items: MapWrong[] }>(send(who, 'GET', `/wrong-answers?${query}`))).items,
    known: (question: string, known: MapKnownNew, sources = ['crm']) => ok(send(w.editor, 'POST', '/quality/questions', { id: Bun.randomUUIDv7(), question, known, sources })),
    measure: () => ok(send(w.editor, 'POST', '/quality/measures', { id: Bun.randomUUIDv7() })),
    propose: (id: string, who: Person = w.editor) => ok<MapWrong>(send(who, 'POST', `/wrong-answers/${id}/propose`, {})),
    refuse: (id: string, who: Person = w.admin) => ok<MapWrong>(send(who, 'POST', `/wrong-answers/${id}/refuse`, {})),
    clock: () => lookForWrong(env()),
    /** Somebody writes a mistake in the map, and somebody approves it. */
    async plant(key: string, content: Record<string, unknown>): Promise<void> {
      const now = await w.map(w.editor, 'GET', `/entries/${key}`)
      const next = { ...now.content, ...content }
      for (const [name, value] of Object.entries(next)) if (value === null) delete next[name]
      await w.map(w.editor, 'PUT', `/entries/${key}`, { revision: now.revision, content: next })
      await w.approve(key)
    },
    /** Every entry as it is right, and nothing that was said or asked. */
    async right(): Promise<void> {
      for (const table of ['company_wrong_answers', 'company_map_questions', 'company_map_measures', 'company_map_asked', 'company_map_gates', 'notifications']) await w.sql.unsafe(`delete from ${table}`)
      await w.sql`update company_map_entries set about = (about::jsonb - 'proposals' - 'putBy' - 'turnedDown')::json where about::text ~ '"(proposals|turnedDown)"'`
      for (const [key, content] of Object.entries(ENTRIES)) {
        const now = await w.map(w.admin, 'GET', `/entries/${key}`)
        const isSame = Object.entries(content).every(([name, value]) => Bun.deepEquals(now.content[name], value))
        if (!isSame) await this.plant(key, { ...Object.fromEntries(Object.keys(now.content).filter((name) => name === 'also' && !(name in content)).map((name) => [name, null])), ...content })
      }
      model.reset()
      await w.reset()
      w.x.w.clock.now += 61_000
    },
    notes: async () => ((await w.sql`select type, user_id as who, payload from notifications where type like 'company_map.wrong%' order by created_at, id`) as unknown as Array<{ type: string; who: string; payload: { what: string } }>).map(({ type, who, payload }) => `${type.slice(12)} ${payload.what} ${who}`),
    close: async () => { model.close(); base.sessions.close(); await w.close() },
  }
}
export type WrongWorld = Awaited<ReturnType<typeof wrongWorld>>
