/** The service with a shop that can be asked, people of two organisations, and a model that says what a test says (USE-10). */
import { MapAnswer, type MapAskBody, MapAskLine } from '@nexgile/platform-client'
import { ScriptedChat, type GotByModel, type ModelSays } from '../../../../test/helpers/scripted-chat.ts'
import type { Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { dataWorld, HERE, openShop } from '../../../data-connections/__tests__/data-world.ts'
import { type DataEnv, dataEnv } from '../../../data-connections/env.ts'

export const MODEL = 'deepseek-flash'
export type Call = NonNullable<Extract<ModelSays, { calls?: unknown }>['calls']>[number]
/** One after the other: what the model does at its nth question. Text alone when nothing is left. */
export const first = (...steps: Array<Call[] | ModelSays>) => (_: GotByModel, n: number): ModelSays => { const step = steps[n - 1]; return step === undefined ? { text: 'I have nothing more to say.' } : Array.isArray(step) ? { calls: step } : step }

export const COUNT = 'select count(*) as n from sales.customers'
export const CHECK = 'select sum(n) as n from (select city, count(*) as n from sales.customers group by city) by_city'
export const count = (args: object = {}): Call => ['count', { source: 'shop', sql: COUNT, check_sql: CHECK, row: 'last', unit: 'customers', checked_how: 'As the sum of its cities', ...args }]

export interface Got {
  status: number
  lines: MapAskLine[]
  steps: string[]
  answer: MapAnswer | undefined
  error: string | undefined
  body: string
  id: string
}

export async function askWorld() {
  const [x, shop] = await Promise.all([dataWorld(), openShop()])
  const envs: DataEnv[] = []
  const makeApp = (over: Partial<DataEnv> = {}): { app: WorldApp; env: DataEnv } => {
    const app = x.w.app({ deps: { flags: x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
    const env = Object.assign(dataEnv(app.deps), over)
    envs.push(env)
    return { app, env }
  }
  const flag = async (key: string, on: boolean, rule: object = {}) => {
    await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: on, percent: 100, ...rule }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await x.w.deps.flags.refresh()
  }
  await flag('cloud.company_map', true)
  const { app } = makeApp()
  const model = new ScriptedChat()
  const withModel = async (who: Person, orgId: string) => {
    const made = await app.call(who, 'POST', `/api/v1/orgs/${orgId}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up-company-map' })
    if (made.status !== 201) throw new Error(`The connection was not made: ${made.status} ${made.text}`)
    return made.body.id as string
  }
  await withModel(x.P.admin, x.A)
  const sales = await x.connected(shop.body({ name: 'shop', about: 'Customers and orders' }), { seen: { schemas: ['sales'], tables: [] } })

  const at = (rest = '', orgId = x.A) => `/api/v1/orgs/${orgId}/company-map/ask${rest}`
  const read = (status: number, body: string, id: string): Got => {
    const lines = status === 200 ? body.split('\n').filter(Boolean).map((line) => MapAskLine.parse(JSON.parse(line))) : []
    return {
      status, body, id, lines, steps: lines.flatMap((line) => ('step' in line ? [line.step.do] : [])), answer: lines.flatMap((line) => ('answer' in line ? [MapAnswer.parse(line.answer)] : []))[0],
      error: lines.flatMap((line) => ('error' in line ? [line.error] : []))[0],
    }
  }
  async function ask(question: string | undefined, { who = x.P.editor, orgId = x.A, by = app, ...more }: Partial<MapAskBody> & { who?: Person; orgId?: string; by?: WorldApp } = {}): Promise<Got> {
    const id = more.id ?? Bun.randomUUIDv7()
    const { status, text } = await by.call(who, 'POST', at('', orgId), { question, id, ...more })
    return read(status, text, id)
  }
  const list = async (who = x.P.editor, query = '') => (await app.call(who, 'GET', `${at('/questions')}?${query}`)).body as { items: Array<{ id: string; question: string; follows: { id: string; question: string } | null; result: string | null; at: string }>; nextCursor: string | null }
  const rows = async () => (await x.w.t.admin`select * from company_map_asked order by created_at, id`).map((row: Record<string, unknown>) => ({ ...row })) as Array<Record<string, any>>
  return {
    ...x, x, shop, app, makeApp, model, flag, sales, ask, at, read, list, rows, withModel,
    asked: async () => (await x.w.t.admin`select count(*)::int as n from data_questions`)[0]!.n as number,
    /** What the tools told the model, with its last question. */
    told: (got: GotByModel = model.asked.at(-1)!): string => got.talk.filter((one) => one.startsWith('tool: ')).map((one) => one.slice(6)).join('\n===\n'),
    close: async () => {
      model.close()
      for (const { sessions } of envs) sessions.close()
      await x.close()
      await shop.close()
    },
  }
}
export type AskWorld = Awaited<ReturnType<typeof askWorld>>
