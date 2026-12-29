/**
 * Absences in a whole program with the made-up systems for people (CNX-9, #2017): one day goes in by itself, more of them wait for a person, nothing is asked
 * for twice, and the names that such a system gives stay out of the record where the area hides names, also when they begin a workflow.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { entryFromApp } from '@nexgile/agent-spec/apps'
import type { FakeApps } from '../../../../infra/dev/fake-apps.ts'
import { DEV_SUCCESSFACTORS, successfactorsPerson } from '../../../../infra/dev/fake-apps/successfactors.ts'
import { DEV_WORKDAY, workdayPerson } from '../../../../infra/dev/fake-apps/workday.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const DAY = '2026-01-01'
const OWNED = { state: 'approved', owner: 'role:finance-lead' }
type System = 'workday' | 'successfactors'
interface Of {
  settings: string
  secret(apps: FakeApps): Promise<string>
  person(key: string): string
  /** Where its answer with a change comes from. */
  asks: { method: string; path?: string }
  /** The states of the requests that this program has made for a person, and the days that are off. */
  requests(state: any, name: string): string[]
  daysOff(state: any, name: string): string[]
  /** What it says about a weekend. */
  noWork: string
}
const OF: Record<System, Of> = {
  workday: {
    settings: `sign_in: { certificate: { client_id: ${DEV_WORKDAY.clientId}, user: ${DEV_WORKDAY.account} } }, fields: { host: ${DEV_WORKDAY.host}, pages: ${DEV_WORKDAY.pages}, tenant: ${DEV_WORKDAY.tenant} }`,
    secret: async (apps) => ((await apps.do('workday', 'certificate')) as { private_key: string }).private_key,
    person: workdayPerson, asks: { method: 'POST', path: '/ccx/api/absenceManagement' },
    requests: ({ requests }, name) => requests.filter((one: any) => one.person === name && one.by === DEV_WORKDAY.account).map(({ status }: any) => status),
    daysOff: ({ entries }, name) => entries.filter((one: any) => one.person === name).map(({ date }: any) => date),
    noWork: 'works on none of these days',
  },
  successfactors: {
    settings: `sign_in: { certificate: { client_id: ${DEV_SUCCESSFACTORS.clientId}, user: ${DEV_SUCCESSFACTORS.user} } }, fields: { host: ${DEV_SUCCESSFACTORS.host}, company: ${DEV_SUCCESSFACTORS.company} }`,
    secret: async (apps) => ((await apps.do('successfactors', 'certificate')) as { secret: string }).secret,
    person: successfactorsPerson, asks: { method: 'POST', path: '/odata/v2/upsert' },
    requests: ({ absences }, name) => absences.filter((one: any) => one.person === name && one.by === DEV_SUCCESSFACTORS.user).map(({ status }: any) => status),
    daysOff: ({ entries }, name) => entries.filter((one: any) => one.person === name).map(({ date }: any) => date),
    noWork: 'The employee has no planned working time in this period.',
  },
}
const SYSTEMS = Object.keys(OF) as System[]

const text = (maxLength = 100) => ({ type: 'string', maxLength })
const day = { type: 'string', format: 'date' }
const ASKED = { type: 'object', properties: { case: text(), person: text(), from: day, to: day }, required: ['case', 'person', 'from', 'to'] }
const NEWS = { type: 'object', properties: { request: text(), about: text(300) }, required: ['request', 'about'] }
function filesOf(system: System): Array<[path: string, text: string]> {
  const made = (action: string, id: string) => entryFromApp(ALL_FACTS[system]!, system, action, { connection: system, title: id, day: DAY, limit: 50 })!
  const entry = (action: string, id: string, more: (value: any) => object = () => ({})) => { const { part, value } = made(action, id); return [`ontology/${part}/${id}.yaml`, JSON.stringify({ id, object: 'absence', ...(value as object), ...more(value), ...OWNED })] as [string, string] }
  return [
    entry('read-person', `${system}-person`),
    entry('find-absences', `${system}-absences`, ({ call }) => ({ call: { ...call, values: { person: '${input.person}', from: '${input.from}', to: '${input.to}' } }, input: ASKED })),
    entry('read-request', `${system}-request`),
    entry('withdraw-absence', `${system}-withdraw`, ({ call }) => ({
      call: { ...call, values: { request: '${input.request}' } }, input: { type: 'object', properties: { request: text() }, required: ['request'] }, key: ['${input.request}'],
      check: { read: `${system}-request`, expect: '${output.state} == "withdrawn"', late: '3s' }, effect: 'final', undo: null, limit: { max: 'none', reason: 'It takes back what was asked for' }, approval: { when: 'never', reason: 'It only takes back' },
    })),
    entry('ask-absence', `${system}-ask`, ({ call }) => ({
      call: { ...call, values: { person: '${input.person}', type: 'Vacation', from: '${input.from}', to: '${input.to}', comment: '${input.case}' } }, input: ASKED,
      key: ['${input.case}'], check: { read: `${system}-absences`, expect: 'len(${output}) > 0', late: '3s' }, limit: { max: 'none', reason: 'The team counts them itself' },
      effect: 'reversible', undo: `${system}-withdraw`,
      approval: { when: '${input.from} != ${input.to}', by: 'role:administrator', deadline: '1h', stand_in: 'role:operator' },
    })),
    [`workflows/${system}.yaml`, JSON.stringify({
      id: system, title: `An absence in ${system}`, time_zone: 'Europe/Berlin', case: { key: '${input.case}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: ASKED,
      steps: [
        { id: 'who', title: 'Read who it is', kind: 'read', read: `${system}-person`, with: { person: '${input.person}' } },
        { id: 'ask', title: 'Ask for it', kind: 'action', action: `${system}-ask`, with: { case: '${input.case}', person: '${input.person}', from: '${input.from}', to: '${input.to}' }, on_failure: 'stop' },
      ],
      output: { name: '${steps.who.output.name}', mail: '${steps.who.output.mail}', job: '${steps.who.output.jobTitle}' },
      deadline: '2d',
    })],
    [`workflows/${system}-news.yaml`, JSON.stringify({
      id: `${system}-news`, title: `A request is finished in ${system}`, time_zone: 'Europe/Berlin', case: { key: '${input.request}' }, input: NEWS,
      triggers: [{ id: 'finished', kind: 'app', connection: system, start: 'request-finished', version: '1', input: { request: '${output.request}', about: 'The request of ${output.personName}: ${output.state}' } }],
      steps: [{ id: 'who', title: 'Read who it is', kind: 'read', read: `${system}-person`, with: { person: OF[system].person('mia') } }], deadline: '1d',
    })],
  ]
}
const FILES: Record<string, string> = Object.fromEntries([
  ['connections.yaml', JSON.stringify({ connections: Object.fromEntries(SYSTEMS.map((system) => [system, { kind: 'app', app: system, title: system, access: 'itself' }])) })],
  ['ontology/objects/absence.yaml', JSON.stringify({ id: 'absence', title: 'Absence', description: 'Days on which somebody does not work.', key: ['case'], fields: { case: { type: 'string' } }, source: { kind: 'service', ref: 'The people team' }, valid: { from: DAY, until: null }, ...OWNED })],
  ['policies/people.cedar', 'permit (principal is Workflow, action, resource);\n'],
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A day off', workflow: SYSTEMS[0], input: { case: 'C-1', person: 'x', from: DAY, to: DAY }, must: true, expect: { actions: [{ action: `${SYSTEMS[0]}-ask`, times: 1 }] } })],
  ...SYSTEMS.flatMap(filesOf),
])

let world: AccountsWorld
let olivia: TestBrowser
let otto: TestBrowser
beforeAll(async () => {
  world = await AccountsWorld.open(
    (_, { url }) => SYSTEMS.map((system) => `      ${system}: { kind: app, settings: { app: ${system}, ${OF[system].settings}, made_up: "${url}" }, secret: { env: KEY_${system.toUpperCase()} }, test: true }\n`).join(''),
    async (apps) => Object.fromEntries(await Promise.all(SYSTEMS.map(async (system) => [`KEY_${system.toUpperCase()}`, await OF[system].secret(apps)]))), '',
    'features: [connections]\n    content:\n      places: { input: { name: hide }, from_outside: { name: hide, email: hide, phone: hide, address: hide } }',
  )
  olivia = (await world.openAs('olivia', '/sign-in')).browser
  otto = (await world.openAs('otto', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).body).toMatchObject({})
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const system of SYSTEMS) for (const workflow of [system, `${system}-news`]) expect((await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/${workflow}`, { sponsor, until: last, connections: { [system]: system } })).status).toBe(200)
}, 60_000)
afterAll(() => world?.drop())

/** What the record of a run holds of this kind, as somebody reads it who may see its values. */
const recorded = async (id: string, type: string): Promise<any> => (await world.ask(otto, 'GET', `${AREA}/runs/${id}/events`)).body.events.find((one: any) => one.event.type === type).event
const page = async (id: string): Promise<any> => (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body
async function over(id: string): Promise<string> {
  let run: any
  await until('the run is over', async () => ['done', 'failed'].includes((run = await page(id)).state), 60_000)
  return run.state === 'done' ? 'done' : ((await world.t.owner`select error ->> 'message' as wrong from runs where id = ${id}`)[0] as { wrong: string }).wrong
}
async function waits(id: string): Promise<any> {
  let found: any
  await until('an approval waits', async () => (found = (await world.ask(olivia, 'GET', `${AREA}/inbox`)).body.entries.find((one: any) => one.kind === 'approval' && one.run === id)) !== undefined, 20_000)
  return found
}
const decide = (approval: string, says: 'yes' | 'no') => world.ask(olivia, 'POST', `${AREA}/approvals/${approval}/decide`, { answer: says, ...(says === 'no' && { reason: 'Not this week' }) })

/** A Monday some weeks from now, another one each time. */
let weeks = 3
function monday(): string {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7) + 7 * weeks++)).toISOString().slice(0, 10)
}
const after = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)
let cases = 0
async function start(system: System, person: string, from: string, to = from): Promise<string> {
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${system}/runs`, { input: { case: `C-${++cases}.`, person: OF[system].person(person), from, to } })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}

describe.each(SYSTEMS)('in %s', (system) => {
  const { asks, requests, daysOff, noWork } = OF[system]
  const state = () => world.apps.state(system)

  test('one day goes in by itself and once, also when the answer is lost, when it takes five seconds, and when two ask for the same day', async () => {
    const [first, second, third] = [monday(), monday(), monday()]
    world.apps.fault({ fault: 'lost_answer', service: system, ...asks })
    expect(await over(await start(system, 'mia', first))).toBe('done')
    world.apps.fault({ fault: 'slow', ms: 5_000, service: system, ...asks })
    expect(await over(await start(system, 'mia', second))).toBe('done')
    expect(daysOff(state(), 'Mia Member').sort()).toEqual([first, second])
    const ends = await Promise.all((await Promise.all([start(system, 'mia', third), start(system, 'mia', third)])).map(over))
    expect(ends.filter((one) => one === 'done').length).toBeGreaterThanOrEqual(1)
    expect(daysOff(state(), 'Mia Member').filter((one) => one === third)).toHaveLength(1)
  }, 90_000)

  test('more than one day waits for a person, and with a no nothing is asked for', async () => {
    const [from, before] = [monday(), requests(state(), 'Eddie Editor').length]
    const [yes, no] = [await start(system, 'eddie', from, after(from, 4)), await start(system, 'eddie', from, after(from, 1))]
    await decide((await waits(no)).id, 'no')
    expect(await over(no)).not.toBe('done')
    expect(requests(state(), 'Eddie Editor')).toHaveLength(before)
    expect((await decide((await waits(yes)).id, 'yes')).body.outcome).toBe('taken')
    expect(await over(yes)).toBe('done')
    expect(daysOff(state(), 'Eddie Editor').filter((one) => one >= from && one <= after(from, 4))).toHaveLength(5)
  }, 90_000)

  test('a weekend is refused with its reason, and after Stop a yes that comes late asks for nothing', async () => {
    const from = monday()
    expect(await over(await start(system, 'mia', after(from, 5)))).toContain(noWork)
    const run = await start(system, 'mia', from, after(from, 1))
    const { id } = await waits(run)
    expect((await world.ask(otto, 'POST', `${AREA}/stops`, { covers: 'run', id: run, form: 'end', reason: 'The wrong week' })).status).toBeLessThan(300)
    await decide(id, 'yes')
    await until('it has ended', async () => !['queued', 'running', 'waiting'].includes((await page(run)).state), 30_000)
    expect(daysOff(state(), 'Mia Member')).not.toContain(from)
  }, 60_000)

  test('a name that the system has given is hidden in what the run says, and what is no name stays', async () => {
    const run = await start(system, 'victor', monday())
    expect(await over(run)).toBe('done')
    expect((await recorded(run, 'run.finished')).output).toEqual({ name: expect.stringMatching(/^\[person 1 [a-z]{5}\]$/), mail: expect.stringMatching(/^\[email 1 [a-z]{5}\]$/), job: 'Accountant' })
  }, 60_000)

  test('a request that is finished begins a workflow once, and the name in it is hidden there too', async () => {
    // nobody can see from the words alone that this is a person
    const { request } = (await world.apps.do(system, 'hire', { name: 'April Summer' })) as { request: string }
    await world.program.runtime.appAsker.hurryConnection('finance', system)
    let runs: any[] = []
    await until('a run began', async () => (runs = (await world.ask(otto, 'GET', `${AREA}/runs?limit=100`)).body.runs.filter((one: any) => one.workflow === `${system}-news`)).length > 0, 30_000)
    const [run] = runs.filter((one) => one.case === request || one.caseKey === request)
    expect(await over(run.id)).toBe('done')
    expect((await recorded(run.id, 'run.started')).input.about).toMatch(/^The request of \[person 1 [a-z]{5}\]: approved$/)
  }, 60_000)
})

test('no key, no name and no birth date is where it does not belong', async () => {
  const tables = (await world.t.owner`select table_schema as s, table_name as n from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE'`) as Array<{ s: string; n: string }>
  const log = JSON.stringify(world.t.lines)
  for (const word of ['BEGIN PRIVATE KEY', '1988-04-12', 'April Summer', 'Victor Viewer', 'viewer@acme.test']) {
    for (const { s, n } of tables) expect([word, n, (await world.t.owner.unsafe(`select count(*)::int as n from "${s}"."${n}" x where x::text like $1`, [`%${word}%`]))[0].n]).toEqual([word, n, 0])
    expect(log).not.toContain(word)
  }
}, 60_000)
