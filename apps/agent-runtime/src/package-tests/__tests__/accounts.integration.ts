/** Tests of a package that works for a person: their account at the systems of the test, their roles, and what happens when there is none. */
import { randomBytes } from 'node:crypto'
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { runTests, type RunTestsOptions, type TestReport } from '@nexgile/agent-runtime/evals'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEV_SERVICELY } from '../../../../../infra/dev/fake-business.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { dataIn } from './scripted-model.ts'
import { DESK_FILES, deskSettings, deskWith } from './desk.ts'

const DESK = deskWith()
let world: BenchWorld
let bench: ProgramBench | null = null

beforeAll(async () => {
  world = await startBenchWorld()
  world.installation.env.DESK_CLIENT = DEV_SERVICELY.oauth.clientSecret
}, 60_000)
afterEach(async () => {
  await bench?.close()
  bench = null
}, 60_000)
afterAll(() => world?.stop(), 60_000)

const settings = (more?: Parameters<typeof deskSettings>[1]) => world.settings((text) => text.replace(/ {6}ledgerly:\n(?: {8}.*\n)+/, `      ${deskSettings(world.systems.url, more)}\n`))
const run = (pkg: AgentPackage, options?: RunTestsOptions, own = settings()) => runTests((bench = world.bench({}, own)), pkg, options)
const saysOf = ({ results }: TestReport) => results.map(({ test, result, problem, failures }) => [test, result, problem && `${problem.code}: ${problem.message}`, failures.map(({ message }) => message)])
const passed = (...tests: string[]) => tests.map((id) => [id, 'passed', null, []])
const changed = (file: string, from: string, to: string): Record<string, string> => {
  if (!DESK_FILES[file]!.includes(from)) throw new Error(`${file} has no ${from}`)
  return { [file]: DESK_FILES[file]!.replace(from, to) }
}

test('each person sees with their own account, side by side, and an action has their name', async () => {
  const report = await run(DESK, { runs: 4 })
  expect(saysOf(report)).toEqual(['eddie', 'later', 'mia', 'report'].flatMap((id) => passed(id, id, id, id)))
  expect([report.results.flatMap(({ notes }) => notes), await world.worldsOpen(), world.systems.calls]).toEqual([[], 0, []])
}, 60_000)

/** The test `mia` with these changes, and what it says. */
const mia = async (changes: Record<string, string>, own = settings()) => saysOf(await run(deskWith(changes), { only: ['mia'] }, own))[0]!

test('without a person nobody is named, as after a schedule', async () => {
  const alone = DESK_FILES['tests/mia.yaml']!.replace('person: { account: mia.member }\n', '')
  expect(await mia({ 'tests/mia.yaml': alone })).toEqual(['mia', 'could_not_run', 'bad_test: The read "incidents-of" sees the system with the account of a person, and the test names nobody. Add "person: { account: <name> }".', []])
  await bench?.close()
  expect(await mia({ 'tests/mia.yaml': alone.replace(/, output: .*/, ' }') })).toEqual(['mia', 'failed', null, ['The run reached no "end" step (it is "failed"), and the test expects "done": This system is used with the access of a person, and nobody is named.']])
}, 60_000)

describe('nobody can be given an account', () => {
  test('that the systems of the test do not know', async () => {
    expect(await mia(changed('tests/mia.yaml', 'account: mia.member', 'account: nora.new'))).toEqual(['mia', 'could_not_run', expect.stringMatching(/^refused_by_systems: http:\S+\/_dev\/accounts answers 400: servicely has no user "nora\.new"\. It has adam\.admin, /), []])
    expect(await world.worldsOpen()).toBe(0)
  }, 60_000)

  test('at a system that all tests share', async () => {
    expect(await mia({ 'tests/mia.yaml': DESK_FILES['tests/mia.yaml']!.replace(/start: .*\n/, '') }, settings({ test: 'true' }))).toEqual(['mia', 'could_not_run', 'no_accounts: The test runs for "mia.member", who needs an account at "desk". Only a system that is made for each test can give one: "test: { worlds, system }".', []])
  }, 60_000)
})

test('no other service is asked for a new token: that of the settings can be the one for real work', async () => {
  const asked: string[] = []
  const service = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => (asked.push(request.url), new Response('{}', { status: 400 })) })
  try {
    const report = await run(DESK, { only: ['later'] }, settings({ tokenUrl: `http://127.0.0.1:${service.port}/token` }))
    expect([saysOf(report), asked]).toEqual([passed('later'), []])
  } finally {
    await service.stop(true)
  }
}, 60_000)

test('a policy sees the roles of the person, and no other ones', async () => {
  const policies = changed('policies/all.cedar', 'permit (principal is Person, action, resource);', 'permit (principal in Role::"clerk", action, resource);')
  expect(await mia({ ...policies, ...changed('tests/mia.yaml', 'mia.member }', 'mia.member, roles: [role:clerk] }') })).toEqual(passed('mia')[0]!)
  await bench?.close()
  const [, result, problem, failures] = await mia(policies)
  expect([result, problem, failures]).toEqual(['failed', null, expect.arrayContaining(['The run reached no "end" step (it is "failed"), and the test expects "done": The person for whom you work may not do this.'])])
}, 60_000)

test('an agent alone looks with the account of the person too', async () => {
  world.model.script = ({ answers: [seen] }) => (seen === undefined ? { tool: 'my-incidents', input: {} } : { says: { count: (dataIn(seen).result as unknown[]).length } })
  const agent = `id: helper
title: Helps at the desk
role: You help at the service desk.
instructions: Count the incidents that you see.
model: main
mode: read
tools: [read:my-incidents]
input: { type: object, properties: { about: { type: string, maxLength: 100 } }, required: [about] }
output: { type: object, properties: { count: { type: integer } }, required: [count] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
max_tool_calls: 5
timeout: 5m
`
  const alone = (id: string, count: number) => ({ [`tests/${id}.yaml`]: DESK_FILES[`tests/${id}.yaml`]!.replace('workflow: look', 'agent: helper').replace(/expect: .*/, `expect: { output: ["\${output.count} == ${count}"] }`) })
  const pkg = deskWith({ ...changed('policies/all.cedar', 'permit (principal is Workflow,', 'permit (principal == Agent::"helper", action, resource);\npermit (principal is Workflow,'), 'agents/helper.yaml': agent, 'models.yaml': 'models:\n  main: { description: Counts. }\n', ...alone('mia', 1), ...alone('eddie', 2) })
  expect(saysOf(await run(pkg, { only: ['mia', 'eddie'] }))).toEqual(passed('eddie', 'mia'))
}, 60_000)

test('a database gives each person their own rows, although all tests share it', async () => {
  const admin = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  const [name, password] = [`desk_${randomBytes(4).toString('hex')}`, `pw-${randomBytes(9).toString('hex')}`]
  try {
    await admin.unsafe(`create role ${name} login password '${password}'; create schema ${name}; create table ${name}.tickets (about text primary key, owner text not null);
      insert into ${name}.tickets values ('Lamp', 'mia@acme.test'), ('Door', 'mia@acme.test'), ('Desk', 'rita@acme.test');
      grant usage on schema ${name} to ${name}; grant select on ${name}.tickets to ${name}`)
    world.installation.env.DESK_DATABASE = password
    const { hostname, port, pathname } = new URL(process.env.TEST_DATABASE_URL!)
    const own = world.settings((text) => text.replace(/ {6}ledgerly:\n(?: {8}.*\n)+/, `      desk: { kind: sql, settings: { system: postgresql, host: ${hostname}, port: ${port}, database: ${pathname.slice(1)}, user: ${name}, tls: "off" }, secret: { env: DESK_DATABASE }, test: true }\n`))
    const seen = (id: string, account: string, count: number) => ({ [`tests/${id}.yaml`]: `id: ${id}\ntitle: ${id}\nworkflow: look\nperson: { account: ${account} }\ninput: { about: lamps }\nexpect: { output: ["len(\${output.incidents}) == ${count}"] }\n` })
    const table = (id: string) => ({ [`ontology/reads/${id}.yaml`]: DESK_FILES[`ontology/reads/${id}.yaml`]!.replace(/call: .*/, `call: { table: ${name}.tickets, columns: { about: about }, person: { column: owner }, limit: 10 }`).replace(/output: .*/, 'output: { type: array, maxItems: 10, items: { type: object, properties: { about: { type: string } }, required: [about] } }') })
    const pkg = deskWith({
      'connections.yaml': 'connections:\n  desk: { kind: sql, access: person }\n', ...table('my-incidents'), ...changed('workflows/look.yaml', 'mine.output.result', 'mine.output'), ...seen('mia', 'mia@acme.test', 2), ...seen('rita', 'rita@acme.test', 1),
      ...Object.fromEntries(['tests/eddie.yaml', 'tests/later.yaml', 'tests/report.yaml', 'workflows/later.yaml', 'workflows/report.yaml', 'ontology/actions/open-incident.yaml', 'ontology/reads/incidents-of.yaml', 'ontology/reads/incidents-about.yaml'].map((file) => [file, null])),
    })
    expect(saysOf(await run(pkg, {}, own))).toEqual(passed('mia', 'rita'))
  } finally {
    await admin.unsafe(`drop schema if exists ${name} cascade; drop role if exists ${name}`)
    await admin.close()
  }
}, 60_000)
