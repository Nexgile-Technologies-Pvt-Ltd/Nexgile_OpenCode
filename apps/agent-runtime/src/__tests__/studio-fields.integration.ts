/** Which fields the company has in its systems, for Studio (CNX-8), and what it has set up there (CNX-7): the order `fields` through a whole program, made-up systems and a made-up Studio. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { CompanyChoices, CompanyFields, CompanyKinds, type FieldsWork, type StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../infra/dev/fake-apps/desk.ts'
import { DEV_SALESFORCE } from '../../../../infra/dev/fake-apps/salesforce.ts'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { openSite, SYSTEM_SECRETS, systemsOf } from './studio-fields-systems.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const studio = new MadeUpStudio(systemClock)
let apps: FakeApps
let t: TestInstallation
let server: ReturnType<MadeUpStudio['serve']>
let program: Program
let takes = 'releases, fields'

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  await openSite(apps)
  server = studio.serve()
  t = await createInstallation((text) => text
    .replace('    timeZone: America/New_York\n', `    timeZone: America/New_York\n    forTests: true\n    features: [connections]\n    connections:\n${systemsOf(apps.url)}`)
    .replace('https://studio.example.com', `${server.url}\n  orders: [${takes}]`))
  Object.assign(t.env, SYSTEM_SECRETS)
  await begin()
  studio.codes.set('1000-BBBB-CCCC-DDDD', 'Acme GmbH')
  const said: string[] = []
  await studioCommand(readStudioCommand(['pair', '--code', '1000-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => said.push(text) }, t.env)
  expect(said).toEqual([])
  // it looks every few seconds whether somebody has paired it
  await until('it asks', () => studio.open === 1)
}, 60_000)
afterAll(async () => {
  await program?.stop()
  await t?.drop()
  await server?.stop()
  await apps?.stop()
})
beforeEach(() => apps.reset())
const begin = async () => { program = await t.start({ connectionsIn: 'database', env: t.env, fetch: (url, init) => fetch(url, init) }, t.settings()) }

async function ask(work: FieldsWork, { area = 'sales', connection = 'salesforce' } = {}) {
  const order: StudioLinkOrder = { do: 'fields', id: crypto.randomUUID(), link: 10, area, connection, work }
  studio.order(order)
  await until('it is answered', () => studio.answers.has(order.id), 30_000)
  return studio.answers.get(order.id)![0]!
}
const result = async <T>(schema: { parse(value: unknown): T }, work: FieldsWork, connection?: string): Promise<T> => {
  const answer = await ask(work, { connection })
  if (!('result' in answer)) throw new Error(JSON.stringify(answer))
  return schema.parse(answer.result)
}
const everything = () => JSON.stringify([t.lines, studio.seen, studio.asked, [...studio.answers.values()]])

test('Studio hears which systems an area for tests has, and nothing about the ones that nobody can ask', async () => {
  const { areas, takes: said } = studio.asked.at(-1)!
  expect(said).toEqual(['releases', 'fields'])
  expect(areas.map(({ id, systems }) => [id, systems?.toSorted((a, b) => a.connection.localeCompare(b.connection))])).toEqual([
    ['finance', undefined],
    ['sales', [
      { connection: 'boards', app: 'trello', choices: ['board', 'list', 'label', 'field', 'workspace'] }, { connection: 'desk', app: 'intercom', choices: [] },
      { connection: 'notes', app: 'notion', choices: ['database', 'field', 'value'] }, { connection: 'office', app: 'microsoft-365', choices: [] },
      { connection: 'salesforce', app: 'salesforce', choices: [] },
      { connection: 'tickets', app: 'jira', choices: ['project', 'kind', 'state', 'priority', 'component', 'label', 'board', 'sprint', 'version', 'relation', 'project-kind'] }, { connection: 'wrong-key', app: 'intercom', choices: [] },
    ]],
  ])
}, 60_000)

test('the kinds of records and the fields of one come back: names, kinds and choices, and no value of a record', async () => {
  const { system, kinds, more } = await result(CompanyKinds, { do: 'kinds' })
  expect([system, more, kinds.map(({ kind }) => kind)]).toEqual(['Salesforce', 0, expect.arrayContaining(['Case', 'Machine__c'])])
  const found = await result(CompanyFields, { do: 'fields', kind: 'Case' })
  const named = Object.fromEntries(found.fields.map((one) => [one.name, one]))
  expect(named.Serial_Number__c).toMatchObject({ title: 'Serial number', type: 'text' })
  expect(named.Machines__c).toMatchObject({ type: 'choices', choices: [{ value: 'Printer', title: 'Drucker' }, { value: 'Scanner', title: 'Scanner' }, { value: 'Phone', title: 'Telefon' }] })
  expect(named.Refund__c).toMatchObject({ type: 'decimal' })
  // the system of the company says who asks, so the fields of its records are there and the records are not
  const [one] = (apps.state('salesforce') as { cases: Array<{ Subject: string }>; contacts: unknown[] }).cases
  expect(one!.Subject.length).toBeGreaterThan(3)
  expect(everything()).not.toContain(one!.Subject)
  expect(everything()).not.toMatch(new RegExp([DEV_SALESFORCE.clientSecret, deskToken('intercom', 'mia'), '@kunde\\.test'].join('|')))
  expect(t.lines.filter(({ event }) => event === 'studio_fields')).toMatchObject([{ area: 'sales', connection: 'salesforce', work: 'kinds', kinds: kinds.length }, { work: 'fields', fields: found.fields.length }])
}, 60_000)

test('a list of SharePoint is named by its address, and its columns come back with what stands in them, and no entry', async () => {
  const LIST = 'https://fabrikam.sharepoint.com/sites/finance/Lists/Approvals'
  await apps.do('microsoft', 'list_item', { list: 'Approvals', fields: { Title: 'Only for Finance', Status: 'Open' }, by: 'adam' })
  const found = await result(CompanyFields, { do: 'fields', kind: `${LIST}/AllItems.aspx?viewid=1` }, 'office')
  expect([found.system, found.title]).toEqual(['Microsoft 365', 'Approvals'])
  expect(Object.fromEntries(found.fields.map(({ name, type }) => [name, type]))).toMatchObject({ Title: 'text', Invoice: 'text', Amount: 'decimal', Status: 'choice', Due: 'date', Paid: 'boolean' })
  expect(everything()).not.toContain('Only for Finance')
  const refused = async (kind: string) => JSON.stringify(await ask({ do: 'fields', kind }, { connection: 'office' }))
  expect(await refused('Approvals')).toContain('neither the address of a list')
  expect(await refused(`${LIST}-of-nobody`)).toContain('could_not_run')
  expect(await refused('https://fabrikam.sharepoint.com/sites/secret/Lists/Approvals')).toContain('could_not_run')
}, 60_000)

test('a field that somebody has made over there just now is there, and one of another system has its own kinds', async () => {
  const before = await result(CompanyFields, { do: 'fields', kind: 'Case' })
  await apps.do('salesforce', 'add_field', { kind: 'Case', name: 'Floor__c', label: 'Floor' })
  const after = await result(CompanyFields, { do: 'fields', kind: 'Case' })
  expect(after.fields.map(({ name }) => name).filter((name) => !before.fields.some((one) => one.name === name))).toEqual(['Floor__c'])
  const desk = await result(CompanyKinds, { do: 'kinds' }, 'desk')
  expect(desk.system).toBe('Intercom')
  expect(desk.kinds.map(({ kind }) => kind)).toContain('contact')
}, 60_000)

test('what the company has set up comes back: the states of one project, and the lists of one board', async () => {
  const states = await result(CompanyChoices, { do: 'choices', of: 'state', within: { project: 'PAY' } }, 'tickets')
  expect([states.system, states.of, states.within, states.more]).toEqual(['Jira', 'state', { project: 'PAY' }, 0])
  expect(states.choices).toContainEqual({ value: 'In Progress', title: 'In Progress' })
  expect((await result(CompanyChoices, { do: 'choices', of: 'project', within: {} }, 'tickets')).choices).toEqual([{ value: 'HELP', title: 'Help desk' }, { value: 'PAY', title: 'Payments' }])
  const lists = await result(CompanyChoices, { do: 'choices', of: 'list', within: { board: 'Website' } }, 'boards')
  expect(lists.choices.map(({ value }) => value)).toEqual(['To do', 'Doing', 'Done'])
  // names of what is set up, and no card, no ticket and nobody who works there
  expect(everything()).not.toMatch(/The menu is broken|Eddie Editor|Mia Member/)
  expect(t.lines.filter(({ event, work }) => event === 'studio_fields' && work === 'choices')).toMatchObject([{ connection: 'tickets', of: 'state', choices: states.choices.length }, { of: 'project', choices: 2 }, { connection: 'boards', of: 'list', choices: 3 }])
}, 60_000)

test('a question for a choice that cannot be answered says why', async () => {
  const refused = async (connection: string, of: string, within = {}) => { const answer = await ask({ do: 'choices', of, within }, { connection }); return 'failed' in answer ? `${answer.failed}: ${answer.message}` : 'done' }
  // nobody asks Trello for the lists of all boards
  expect(await refused('boards', 'list')).toBe('could_not_run: Say first for "Board": each has others of these.')
  expect(await refused('boards', 'list', { board: 'Nobody' })).toStartWith('could_not_run: ')
  expect(await refused('boards', 'state')).toBe('could_not_run: This version of the Runtime cannot ask Trello what there is for "state".')
  expect(await refused('desk', 'state')).toStartWith('could_not_run: This version of the Runtime cannot ask Intercom')
  await apps.fault({ fault: 'token_ended', service: 'trello' })
  expect(await refused('boards', 'board')).toStartWith('could_not_run: ')
}, 60_000)

test('what cannot be asked is refused with a sentence, and the system hears nothing of it', async () => {
  const refused = async (at: { area?: string; connection?: string }, work: FieldsWork = { do: 'kinds' }) => { const answer = await ask(work, at); return 'failed' in answer ? `${answer.failed}: ${answer.message}` : 'done' }
  expect(await refused({ connection: 'nobody' })).toBe('could_not_run: The area "sales" has no connection "nobody".')
  expect(await refused({ connection: 'shop' })).toContain('is no ready connection')
  for (const connection of ['each-person', 'to-dos']) expect(await refused({ connection })).toContain('each person signs in for themselves, or its records have the same fields in every company')
  expect(await refused({ area: 'finance' })).toStartWith('area_not_for_tests: ')
  expect(await refused({}, { do: 'fields', kind: 'Nothing__c' })).toBe('could_not_run: Salesforce has no kind of record "Nothing__c", or the account of the connection may not see it.')
  expect(await refused({}, { do: 'fields', kind: "Case' OR Name LIKE '%" })).toStartWith('could_not_run: ')
  expect(await refused({ connection: 'wrong-key' })).toStartWith('could_not_run: ')
  expect(everything()).not.toContain('no-key-of-anybody')
}, 60_000)

test('without "fields" in the settings, Studio hears of no system', async () => {
  await program.stop()
  takes = 'releases, tables, try'
  try {
    const since = studio.asked.length
    await begin()
    await until('it asks again', () => studio.asked.length > since)
    expect([studio.asked.at(-1)!.takes, studio.asked.at(-1)!.areas.map(({ systems }) => systems)]).toEqual([['releases', 'tables', 'try'], [undefined, undefined]])
  } finally {
    takes = 'releases, fields'
  }
}, 60_000)
