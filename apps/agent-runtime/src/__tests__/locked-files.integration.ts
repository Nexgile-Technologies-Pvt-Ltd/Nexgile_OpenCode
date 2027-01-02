/**
 * A file that opens only with a password (#2215, docs/agents/locked-files.md), through a whole program: one that is written down in the area opens it, somebody types it in while a run waits, and
 * an agent takes it out of the second email. The password stands nowhere afterwards, and whoever saves the file gets it with its lock.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { LOCKED_WITH, lockedFile } from '@nexgile/agent-runtime/testing'
import { type Asked, type Script, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { newBase } from './knowledge-base.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
/** What stands in the letter of `lockedFile`, and in no other text of this test. */
const INSIDE = /maple|letter|dear/i

const workflow = (id: string, steps: string, input = '', more = '') => `id: ${id}
title: Work on a letter (${id})
time_zone: Europe/Berlin
case: { key: "\${input.number}" }
triggers: [{ id: ${id}-by-hand, kind: manual, open_to: [role:operator] }, { id: ${id}-by-program, kind: api }]
input: { type: object, properties: { number: { type: string, maxLength: 100 }, letter: { type: string, format: file }${input} }, required: [number, letter] }
steps:
${steps}deadline: 2d
${more}`
const PACKAGE = {
  'workflows/read-letter.yaml': workflow('read-letter', `  - { id: read, title: Read it, kind: agent, agent: reader, with: { letter: "\${input.letter}", message: "\${input.message}" } }
  - { id: over, title: It is read, kind: end, result: read }
`, ', message: { type: string, maxLength: 1000 }'),
  'workflows/take-prices.yaml': workflow('take-prices', `  - id: look
    title: Take the prices
    kind: data
    results: { rows: { rows_of: "\${input.letter}", columns: { plan: { heading: PLAN } } } }
    on_failure: stop
`, '', 'output: { rows: "${steps.look.output.rows}" }\n').replace('PLAN', 'Plan'),
  'agents/reader.yaml': `id: reader
title: Reads the letter
role: You work in an office.
instructions: Say what stands in the letter.
model: main
mode: read
tools: []
input: { type: object, properties: { letter: { type: string, format: file }, message: { type: string } }, required: [letter] }
output: { type: object, properties: { says: { type: string } }, required: [says] }
budget: { money: { amount: "5.00", currency: EUR } }
max_model_calls: 8
`,
  'models.yaml': 'models:\n  main: { description: Reads. }\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: Somebody hands it in\nworkflow: read-letter\ninput: { number: A-1, letter: { name: a.txt, text: "Dear all" } }\nmust: true\nexpect: { result: read }\n',
}

let t: TestInstallation
let program: Program
let model: ScriptedModelServer
let [ada, olga, lea, vera, shop] = [NOBODY, NOBODY, NOBODY, NOBODY, NOBODY] as TestCaller[]
const heard: Asked[] = []
const SAYS: Script = () => ({ says: { says: 'I have read it' } })

beforeAll(async () => {
  model = startScriptedModel()
  t = await createInstallation((text) => `${text.replace('    timeZone: Europe/Berlin\n', `    timeZone: Europe/Berlin
    features: [flows, files, settings, connections, knowledge]
`)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "0.10", output: "0.10" } } }
`)
  program = await t.start({ env: t.env })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  vera = await addPerson(program, 'Vera', { finance: ['clerk'] })
  shop = await addKey(program, 'finance', 'builder')
  await activate(program, PACKAGE)
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'read-letter'], ['workflow', 'take-prices'], ['agent', 'reader']] as const)
    expect(await program.runtime.identities.put('finance', { kind, package: 'orders', id, sponsor: olga.id, until: last, connections: {} }, { kind: 'person', id: olga.id })).not.toMatchObject({ kind: 'refused' })
}, 90_000)
afterAll(async () => {
  await t?.drop()
  await model?.stop()
})

const ask = (who: TestCaller, method: string, path: string, body?: unknown) => call(program, who, method, `${AREA}${path}`, body)
const listen = (script: Script = SAYS): void => {
  heard.length = 0
  model.script = (asked) => (heard.push(asked), script(asked))
}
async function handIn(name: string, who = olga): Promise<any> {
  const begun = await ask(who, 'POST', `/files?${new URLSearchParams({ name })}`, new Blob([await lockedFile(name)], { type: 'application/octet-stream' }))
  expect([begun.status, begun.body.error]).toEqual([201, undefined])
  let now = begun.body
  await until('somebody has looked at it', async () => (now = (await ask(who, 'GET', `/files/${now.id}`)).body).state === 'ready')
  return now
}
let count = 0
async function start(workflow: string, letter: string, message?: string, who = olga): Promise<string> {
  const { status, body } = await ask(who, 'POST', `/workflows/${workflow}/runs`, { input: { number: `case ${++count}`, letter, ...(message !== undefined && { message }) } })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
const events = async (run: string): Promise<any[]> => (await ask(olga, 'GET', `/runs/${run}/events?limit=100`)).body.events.map(({ event, actor }: any) => ({ ...event, actor }))
async function ended(run: string): Promise<any[]> {
  let state = ''
  await until('the end of the run', async () => ['done', 'failed', 'needs_person'].includes((state = (await ask(olga, 'GET', `/runs/${run}`)).body.state)), 20_000)
  const all = await events(run)
  if (state !== 'done') throw new Error(`${state}: ${JSON.stringify(all.slice(-3))}`)
  return all
}
async function set(name: string, value: unknown): Promise<void> {
  const { change } = (await ask(ada, 'GET', '/settings')).body.settings.find((one: any) => one.name === name)
  expect((await ask(ada, 'PUT', `/settings/${name}`, { value, replaces: change?.number ?? null, reason: 'For a test' })).status).toBe(200)
}
/** The question for which it waits, as the lead finds it. */
async function asked(run: string): Promise<{ id: string }> {
  let question: any
  await until('somebody is asked', async () => (question = (await ask(lea, 'GET', '/inbox')).body.entries.find((one: any) => one.kind === 'question' && one.run === run)) !== undefined)
  return question
}
const unlocked = (all: any[]) => all.filter(({ type }) => type === 'file.unlocked')
/** All that the database has as text, the values that are encrypted left out as nobody reads them, and every line of the log. `except`: tables with the work itself. */
async function standsNowhere(password: string, except: readonly string[] = []): Promise<void> {
  const tables = await t.owner<Array<{ name: string }>>`select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname not in ('pg_catalog', 'information_schema')`
  for (const { name } of tables.filter((table) => !except.includes(table.name))) {
    const [found] = await t.owner.unsafe(`select count(*)::int as n from ${name} x where x::text like $1`, [`%${password}%`])
    expect([name, found.n]).toEqual([name, 0])
  }
  expect(JSON.stringify(t.lines)).not.toContain(password)
}

describe('somebody types it in', () => {
  test('before the run begins: the page says that it needs one, and the agent reads the open file', async () => {
    listen()
    const file = await handIn('letter.docx')
    expect([file.hasPassword, file.lock]).toEqual([true, { state: 'closed', how: null, openedAt: null, mayOpen: true }])
    const wrong = await ask(olga, 'POST', `/files/${file.id}/open`, { password: 'Maple-42' })
    expect([wrong.status, wrong.body.error.reason]).toEqual([422, 'password_wrong'])
    const open = await ask(olga, 'POST', `/files/${file.id}/open`, { password: LOCKED_WITH })
    expect([open.status, open.body.hasPassword, open.body.lock]).toMatchObject([200, false, { state: 'open', how: 'typed', mayOpen: false }])
    const all = await ended(await start('read-letter', file.id))
    expect(heard[0]!.asked.join('\n')).toMatch(INSIDE)
    expect(heard[0]!.tools).not.toContain('open-file')
    expect(all.find(({ type }) => type === 'file.read')).toMatchObject({ why: null })
    await standsNowhere(LOCKED_WITH)
  })

  test('whoever saves the file gets it with its lock', async () => {
    const file = await handIn('pricing.xlsx')
    await ask(olga, 'POST', `/files/${file.id}/open`, { password: LOCKED_WITH })
    const saved = await fetch(`${program.url}${AREA}/files/${file.id}/content`, { headers: olga.headers })
    expect(Buffer.from(await saved.arrayBuffer()).equals(Buffer.from(await lockedFile('pricing.xlsx')))).toBe(true)
  })

  test('only whoever may see the file, and a program only what it has handed in', async () => {
    const file = await handIn('letter.docx')
    for (const who of [vera, shop]) expect((await ask(who, 'POST', `/files/${file.id}/open`, { password: LOCKED_WITH })).status).toBe(404)
    const own = await handIn('letter.docx', shop)
    expect((await ask(shop, 'POST', `/files/${own.id}/open`, { password: LOCKED_WITH })).body).toMatchObject({ hasPassword: false })
  })

  test('five wrong ones, and nobody tries another for a while', async () => {
    const file = await handIn('letter.docx')
    for (let n = 0; n < 5; n++) expect((await ask(olga, 'POST', `/files/${file.id}/open`, { password: `wrong ${n}` })).body.error.reason).toBe('password_wrong')
    const rests = await ask(olga, 'POST', `/files/${file.id}/open`, { password: LOCKED_WITH })
    expect([rests.status, rests.body.error.reason, Number(rests.headers.get('retry-after'))]).toEqual([429, 'password_rests', expect.any(Number)])
  })
})

describe('while a run waits', () => {
  test('whoever the area names is asked, types it in beside the question, and the run goes on with the file', async () => {
    listen()
    await set('filePasswords', { ask: 'finance-lead', hours: 24 })
    const space = (await ask(olga, 'GET', '/files-space')).body
    expect(space.passwords).toEqual({ written: 0, ask: { role: 'finance-lead', hours: 24 } })
    const file = await handIn('letter.docx')
    const run = await start('read-letter', file.id)
    const question = await asked(run)
    const view = (await ask(lea, 'GET', `/questions/${question.id}`)).body
    expect(view.needsPassword).toEqual({ file: file.id, name: 'letter.docx', type: file.type, size: file.size, isPartly: false, isOpen: false })
    expect([heard, (await ask(olga, 'GET', `/runs/${run}`)).body.waitsFor]).toMatchObject([[], [{ about: 'question', id: question.id }]])
    expect((await events(run)).find(({ type }) => type === 'question.asked').step).toBe(`locked-file:${file.id}`)
    // somebody else sees neither the question nor the file
    expect((await ask(vera, 'POST', `/files/${file.id}/open`, { password: LOCKED_WITH })).status).toBe(404)
    expect((await ask(lea, 'POST', `/files/${file.id}/open`, { password: LOCKED_WITH })).status).toBe(200)
    const all = await ended(run)
    expect(heard[0]!.asked.join('\n')).toMatch(INSIDE)
    expect(unlocked(all)).toMatchObject([{ how: 'typed', named: null, actor: { kind: 'person', id: lea.id } }])
    expect((await ask(lea, 'GET', `/questions/${question.id}`)).body).toMatchObject({ state: 'over', needsPassword: { isOpen: true } })
  })

  test('a step that takes the rows of a table waits too', async () => {
    const file = await handIn('pricing.xlsx')
    const run = await start('take-prices', file.id)
    await until('somebody is asked', async () => (await ask(olga, 'GET', `/runs?state=waiting`)).body.runs.some(({ id }: any) => id === run))
    await ask(olga, 'POST', `/files/${file.id}/open`, { password: LOCKED_WITH })
    expect((await ended(run)).find(({ type }) => type === 'run.finished').output.rows.length).toBeGreaterThan(0)
  })

  test('who has no password says so, and the agent hears that there is none', async () => {
    listen()
    const file = await handIn('letter.docx')
    const run = await start('read-letter', file.id)
    const question = await asked(run)
    expect((await ask(lea, 'POST', `/questions/${question.id}/answer`, { answer: { answer: 'without' } })).body.outcome).toBe('taken')
    await ended(run)
    expect(heard[0]!.asked.join('\n')).toContain('This file opens only with a password')
  })
})

describe('an agent', () => {
  test('takes the password out of the message that came with the letter', async () => {
    await set('filePasswords', {})
    const file = await handIn('letter.docx')
    listen(({ answers, input }) => (answers.length === 0 ? { tool: 'open-file', input: { file: input.letter!, password: /is (\S+?)\.?$/.exec(String(input.message))![1]! } } : { says: { says: 'I have read it' } }))
    const all = await ended(await start('read-letter', file.id, `The password of the letter is ${LOCKED_WITH}`))
    expect(heard[0]!.tools).toContain('open-file')
    expect(heard[1]!.answers[0]).toMatch(INSIDE)
    expect(unlocked(all)).toMatchObject([{ how: 'read', step: 'read', actor: { kind: 'agent' } }])
    expect((await ask(olga, 'GET', `/files/${file.id}`)).body.lock).toMatchObject({ state: 'open', how: 'read' })
    // it stands in the message, and in the work of the agent that has read it there, and goes with them
    await standsNowhere(LOCKED_WITH, ['public.runs', 'public.run_steps', 'agent_engine_dbos.workflow_input', 'agent_engine_dbos.operation_outputs'])
  })
})

describe('a password that stays the same', () => {
  test('is written down once, opens each file that comes, and nobody reads it again', async () => {
    const reason = 'The bank never changes it'
    const made = await ask(ada, 'POST', '/secrets', { title: 'Password of the bank', purposes: ['files'], value: LOCKED_WITH, reason })
    expect([made.status, made.body.name]).toEqual([201, 'password-of-the-bank'])
    await until('it holds', async () => (await ask(olga, 'GET', '/files-space')).body.passwords.written === 1)
    listen()
    const file = await handIn('letter.docx')
    await until('it is open', async () => (await ask(olga, 'GET', `/files/${file.id}`)).body.lock.state === 'open')
    expect((await ask(olga, 'GET', `/files/${file.id}`)).body).toMatchObject({ hasPassword: false, lock: { how: 'own' } })
    await ended(await start('read-letter', file.id))
    expect(heard[0]!.asked.join('\n')).toMatch(INSIDE)
    expect(JSON.stringify((await ask(ada, 'GET', '/secrets')).body)).not.toContain(LOCKED_WITH)
  })

  test('opens a document of a knowledge base too', async () => {
    const { id } = await newBase(program, { isEmpty: true })
    const put = await ask(ada, 'PUT', `/knowledge-bases/${id}/documents?name=letter&file=letter.docx`, new Blob([await lockedFile('letter.docx')], { type: 'application/octet-stream' }))
    expect([put.status, put.body.error, put.body.unreadable, put.body.version]).toEqual([200, undefined, 0, 1])
    expect(JSON.stringify((await ask(ada, 'GET', `/knowledge-bases/${id}/document?name=letter`)).body)).toMatch(INSIDE)
  })

  test('is no secret for a connection, and a key is no password', async () => {
    const reason = 'For a test'
    expect((await ask(ada, 'POST', '/secrets', { title: 'Both', purposes: ['files', 'sign'], value: 'x', reason })).status).toBe(400)
    expect((await ask(ada, 'POST', '/secrets', { title: 'New key', purposes: ['files'], newKey: { kind: 'secret' }, reason })).status).toBe(400)
    expect((await ask(ada, 'GET', '/secret-choices')).body.secrets).toEqual([])
  })
})
