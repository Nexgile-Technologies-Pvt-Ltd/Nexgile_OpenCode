/**
 * CMP-5: a number that a project took from the company map answers there as it does in Cowork. Cowork asks as it always does (`company-map/across/ask.ts`). The project asks with what the
 * Runtime uses for a question of its agent: the check of the gateway, and the connector. Both ask the same real database, for the same person at the same moment.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { bytesOfWords, readPackage } from '@nexgile/agent-spec/files'
import { type AgentPackage, whyNotInUse } from '@nexgile/agent-spec/schema'
import { StudioPackage, StudioProject, StudioTakeEffect } from '@nexgile/platform-client'
import { createSqlConnector, type SqlConnector } from '../../../../../../packages/agent-runtime/src/connectors/sql/index.ts'
import { askableFor, askedOperation, asksOf } from '../../../../../../packages/agent-runtime/src/gateway/asked.ts'
import { type AcrossWorld, acrossWorld, euros, INVOICES } from '../../../company-map/across/__tests__/across-world.ts'
import { PASSWORD } from '../../../data-connections/__tests__/data-world.ts'
import { example } from '../../ontology/__tests__/map-world.ts'
import { withPlaces } from '../../reading/places.ts'
import { studioHandlers } from '../../routes.ts'
import { studioCompanyMapHandlers } from '../routes.ts'

setDefaultTimeout(120_000)

/** In Berlin it is the first of January, and by the clock of the server the last of December: "last month" is December there and November here. */
const NOW = Date.parse('2026-12-31T23:30:00Z')
const TABLES = ['invoice', 'debtor']
const QUESTIONS = [
  'select turnover from invoice',
  "select date_trunc('month', sent_on) as month, turnover from invoice group by 1 order by 1",
  "select turnover from invoice where during('last month')",
  "select turnover from invoice where during('last year') and amount > 20",
  'select d.customer_no, turnover from invoice i join debtor d on d.customer_no = i.customer_no group by 1 order by 2 desc, 1 limit 5',
  "select turnover from invoice where customer_no = 'nobody'",
]

let a: AcrossWorld
let connector: SqlConnector
let projectId = ''
const call = (method: string, rest: string, body?: unknown, status = 200) => a.x.call(a.editor, method, `/api/v1/orgs/${a.x.A}/studio${rest}`, body, status)

beforeAll(async () => {
  a = await acrossWorld(undefined, (deps) => withPlaces(deps.packagePlaces, { ...studioHandlers(deps), ...studioCompanyMapHandlers(deps) }))
  await a.flag('studio.enabled', true)
  connector = createSqlConnector({ connectionOf: async () => ({ settings: { system: 'postgresql', ...a.erpShop.settings() } as never, password: PASSWORD }), now: () => new Date(NOW) })
  projectId = StudioProject.parse(await call('POST', '/projects', { title: 'Sales desk', files: example('smallest') }, 201)).id
  const entries = [{ kind: 'number', id: 'turnover' }, { kind: 'link', id: 'invoice-debtor' }]
  const seen = StudioTakeEffect.parse(await call('POST', `/projects/${projectId}/company-map/effect`, { entries }))
  await call('POST', `/projects/${projectId}/company-map/take`, { entries: seen.entries.map(({ kind, id, at }) => ({ kind, id, at })), base: seen.projectVersion })
})
afterAll(async () => {
  connector?.close()
  await a?.close()
})

/** The package of the project as the Runtime reads it. `isApproved`: somebody has approved there what was taken, which has tests of its own. */
async function packageOf(isApproved: boolean): Promise<AgentPackage> {
  const { version } = StudioProject.parse(await call('GET', `/projects/${projectId}`))
  const { files } = StudioPackage.parse(await call('GET', `/projects/${projectId}/versions/${version}/package`))
  const read = readPackage(new Map(files.map(({ path, content }) => [path, bytesOfWords(content)])))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  const { model } = read.package
  const now = <T extends { state: string }>(all: Readonly<Record<string, T>>) => Object.fromEntries(Object.entries(all).map(([id, entry]) => [id, isApproved ? { ...entry, state: 'approved' } : entry])) as Record<string, T>
  return { ...model, objects: now(model.objects), links: now(model.links), numbers: now(model.numbers) }
}
/** What its agent gets for this question of somebody with this role, or what it is told instead. */
async function inProject(pkg: AgentPackage, query: string, roles: readonly string[] = ['sales']): Promise<Array<Array<string | null>> | string> {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(NOW)
  const asks = asksOf({ call: { connection: 'erp', question: TABLES, limit: 1_000 } } as never, pkg, (kind, id) => ({ kind, id }) as never)!
  const isOff = new Set((['objects', 'links', 'numbers'] as const).flatMap((part) => Object.entries(asks.map[part]).flatMap(([id, entry]) => (whyNotInUse(entry as never, day) === null ? [] : [`${part.slice(0, -1)}/${id}`]))))
  const made = askedOperation(asks, askableFor(asks, isOff, roles, day), { true: query, shown: query }, { id: a.editor.userId, email: a.editor.email, roles }, (zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone ?? 'UTC' }).format(NOW))
  if (!made.ok) return made.message
  const outcome = await connector.read({
    areaId: 'sales', connection: 'erp', operation: made.operation as never, input: { query }, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000,
  })
  return outcome.kind === 'done' ? (outcome.output as { rows: Array<Array<string | null>> }).rows : `${outcome.code}: ${outcome.message}`
}
const inCowork = async (query: string): Promise<Array<Array<string | null>>> => {
  const { question, answer } = await a.ask(query, { env: { now: () => NOW } })
  expect([query, question.state, question.message]).toEqual([query, 'ok', null])
  return answer!.rows.map((row) => row.map((one) => (one === null ? null : String(one))))
}
/** One way to write a number: a source says `12.50` and a program `12.5`. */
const alike = (rows: Array<Array<string | null>> | string) => typeof rows === 'string' ? rows : rows.map((row) => row.map((one) => (one !== null && /^-?\d+\.\d+$/.test(one) ? one.replace(/\.?0+$/, '') : one)))

test('the same person on the same day gets the same numbers, also where the day begins by another clock', async () => {
  const pkg = await packageOf(true)
  for (const query of QUESTIONS) expect([query, alike(await inProject(pkg, query))]).toEqual([query, alike(await inCowork(query))])
  // worked out by hand, so that both are not wrong in the same way
  const december = INVOICES.filter(({ no }) => 1 + (no % 12) === 12).reduce((sum, { cents }) => sum + cents, 0)
  expect(alike(await inProject(pkg, QUESTIONS[2]!))).toEqual([[euros(december)]])
})

test('before somebody approves it in the project nobody gets a number there, and a role that the project gives no rows gets none either', async () => {
  const draft = await inProject(await packageOf(false), QUESTIONS[0]!)
  expect(draft).toBeString()
  expect(draft).not.toMatch(/\d{3}/)
  const other = await inProject(await packageOf(true), QUESTIONS[0]!, ['employee'])
  expect(other).toBeString()
  expect(other).not.toMatch(/\d{3}/)
})
