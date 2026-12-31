/**
 * Who reads what a step has decrypted (STP-1, #2169), in the whole program and through HTTP: the work itself, nobody else at first, and the people who are asked
 * about it once an administrator allows that. The record, the lists and every other page have a sign.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { collected, lockFile, lockValue, newKeyText, once, readProtectKey, utf8 } from '@nexgile/protect'
import { type ContentPolicy, DEFAULT_CONTENT_POLICY } from '@nexgile/agent-runtime/content-checks'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const AREA = '/api/v1/areas/finance'
const PAY = '5254.35', NAME = 'Vera Vogel', TABLE = `Name;Net\n${NAME};${PAY}\n`
const BY_PERSON = 'state: approved\nsource: { kind: person, ref: Mia Berg }\nowner: role:payroll-lead\nvalid: { from: 2026-01-01, until: null }\n'
const FILES: Record<string, string> = {
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: wages\nversion: "1.0.0"\ntitle: Wages\ndescription: Opens what came locked and asks whether it is right.\nowner: role:payroll-lead\n',
  'workflows/pay.yaml': `id: pay
title: Pay one wage
time_zone: Europe/Berlin
case: { key: "\${run.id}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
deadline: 1d
input:
  type: object
  properties:
    text: { type: string, title: The locked wage, maxLength: 4000 }
    file: { type: string, format: file, title: The locked table }
  required: [text, file]
steps:
  - id: open
    title: Open the wage
    kind: protect
    do: decrypt
    way: aes-256-gcm
    key: office-key
    value: "\${input.text}"
    output: { type: object, properties: { name: { type: string }, pay: { type: string, format: decimal, currency: EUR } }, required: [name, pay] }
  - { id: table, title: Open the table, kind: protect, do: decrypt, way: aes-256-gcm, key: office-key, value: "\${input.file}", file_name: Wages.csv }
  - { id: letter, title: Write the letter, kind: write-file, name: Letter, as: md, content: "Dear {{name}}, you get {{pay}}.", with: { name: "\${steps.open.output.value.name}", pay: "\${steps.open.output.value.pay}" } }
  - id: ask
    title: Is it right?
    kind: ask
    to: role:payroll-lead
    question: "Does \${steps.open.output.value.name} get \${steps.open.output.value.pay}? See \${steps.table.output.file} and \${steps.letter.output.file}."
    form: [{ id: note, label: What you think, kind: text, required: true, max_length: 100 }]
    deadline: 5h
  - { id: over, title: It is over, kind: end, result: asked }
`,
  // the same table, and an action that somebody has to allow
  'workflows/send.yaml': `id: send
title: Send one wage
time_zone: Europe/Berlin
case: { key: "\${run.id}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
deadline: 1d
input: { type: object, properties: { file: { type: string, format: file, title: The locked table } }, required: [file] }
steps:
  - { id: table, title: Open the table, kind: protect, do: decrypt, way: aes-256-gcm, key: office-key, value: "\${input.file}", file_name: Wages.csv }
  - { id: send, title: Send it, kind: action, action: send-wages, with: { file: "\${steps.table.output.file}" }, on_failure: { steps: [{ id: tell, title: Say what happened, kind: ask, to: role:operator, question: The wages were not sent., form: [{ id: note, label: What you did, kind: text, required: true, max_length: 100 }], deadline: 5h }], then: stop } }
`,
  'connections.yaml': 'connections: { provider: { kind: http, title: The provider, access: itself } }\n',
  'ontology/objects/wage-list.yaml': `id: wage-list
title: Wages of a month
key: [file]
fields: { file: { type: string, title: The table } }
${BY_PERSON}`,
  'ontology/reads/get-wages.yaml': `id: get-wages
title: Look at the wages
object: wage-list
connection: provider
call: { method: GET, path: "/wages/{file}" }
input: { type: object, properties: { file: { type: string, maxLength: 60 } }, required: [file] }
output: { type: object, properties: { status: { type: string } }, required: [status] }
${BY_PERSON}`,
  'ontology/actions/send-wages.yaml': `id: send-wages
title: Send the wages
object: wage-list
connection: provider
call: { method: POST, path: /wages }
input: { type: object, properties: { file: { type: string, title: The table, maxLength: 60 } }, required: [file] }
output: { type: object, properties: { status: { type: string } }, required: [status] }
effect: final
undo: null
key: ["\${input.file}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-wages, expect: "\${output.status} == 'there'" }
limit: { count_of: actions, max: 5, per: day, for: workflow }
approval: { when: always, by: role:payroll-lead, deadline: 24h, stand_in: role:payroll-head }
${BY_PERSON}`,
  'policies/wages.cedar': '// "send" sends the wages.\npermit (principal == Workflow::"send", action in [Action::"send-wages", Action::"get-wages"], resource);\n',
  'tests/sends.yaml': `id: sends
title: It is sent
workflow: send
input: { file: { name: Wages.csv, text: "Name;Net\\nMade Up;10.00\\n" } }
protect: [{ at: file, do: encrypt, way: aes-256-gcm, key: office-key }]
expect: { actions: [{ action: send-wages, times: 1 }] }
`,
  'tests/asks.yaml': `id: asks
title: Somebody is asked
workflow: pay
input: { text: '{"name":"Made Up","pay":"10.00"}', file: { name: Wages.csv, text: "Name;Net\\nMade Up;10.00\\n" } }
protect: [{ at: text, do: encrypt, way: aes-256-gcm, key: office-key }, { at: file, do: encrypt, way: aes-256-gcm, key: office-key }]
answers: [{ step: ask, value: { note: Yes } }]
expect: { result: asked }
`,
}
type Who = 'ada' | 'olga' | 'paula' | 'rita' | 'ben'
let t: TestInstallation
let program: Program
/** The program with this in its settings file. */
let startWith: (content: Partial<ContentPolicy>) => Promise<Program>
let people: Record<Who, TestCaller>
/** The locked table, given by Olga: its number. */
let handIn: () => Promise<string>
let run = ''
let question = ''
let files: Record<'table' | 'letter' | 'locked', string>
const api = async (method: string, path: string, body?: unknown, who: Who | TestCaller = 'ada') => await call(program, typeof who === 'string' ? people[who] : who, method, `${AREA}${path}`, body)
const allow = async (shownToPeople: readonly string[]) => {
  const { value, change } = (await api('GET', '/settings')).body.settings.find(({ name }: { name: string }) => name === 'content')
  const put = await api('PUT', '/settings/content', { value: { ...value, shownToPeople }, replaces: change?.number ?? null, reason: 'Who decides reads the wage' })
  return [put.status, put.body.error?.reason ?? put.body.state]
}

beforeAll(async () => {
  t = await createInstallation((text) => text.replaceAll('    roles:\n', '    connections:\n      provider: { kind: http, settings: { url: "https://provider.example.test", sign_in: none } }\n    roles:\n'))
  const settings = t.settings()
  startWith = async (content) => await t.start({}, { ...settings, areas: settings.areas.map((area) => ({ ...area, content: { ...area.content, ...content }, features: ['flows', 'connections', 'settings', 'files'] as never })) })
  program = await startWith({})
  people = {
    ada: await addPerson(program, 'Ada', { finance: ['administrator'] }), olga: await addPerson(program, 'Olga', { finance: ['operator'] }), paula: await addPerson(program, 'Paula', { finance: ['payroll-lead'] }),
    rita: await addPerson(program, 'Rita', { finance: ['auditor'] }), ben: await addPerson(program, 'Ben', { finance: ['builder'] }),
  }
  const key = await newKeyText('secret', { at: new Date() })
  const made = await api('POST', '/secrets', { name: 'office-key', title: 'Key of the office', purposes: ['lock'], value: key, reason: 'For the wages' })
  expect([made.status, made.body.error]).toEqual([201, undefined])
  const installed = await api('POST', '/releases', await newRelease({ files: new Map(Object.entries(FILES).map(([file, text]) => [file, utf8(text)])) }), 'olga')
  expect([installed.status, installed.body.error]).toEqual([201, undefined])
  const activated = await api('POST', `/releases/${installed.body.release.id}/activate`, { reason: 'It is tested' }, 'olga')
  expect([activated.status, activated.body.error]).toEqual([200, undefined])

  const locking = { way: 'aes-256-gcm', rings: [{ name: 'office-key', keys: [await readProtectKey(key)] }], layout: null, boundTo: null, signer: null, now: new Date() } as const
  const { text } = await lockValue(utf8(JSON.stringify({ name: NAME, pay: PAY })), locking)
  handIn = async () => {
    const bytes = await collected(lockFile({ name: 'Wages.csv', size: utf8(TABLE).length, read: (from, to) => once(utf8(TABLE).subarray(from, to)) }, locking).bytes)
    const handedIn = await api('POST', '/files?name=Wages.csv.locked', new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), 'olga')
    expect([handedIn.status, handedIn.body.error]).toEqual([201, undefined])
    return handedIn.body.id as string
  }
  const begun = await api('POST', '/workflows/pay/runs', { input: { text, file: await handIn() } }, 'olga')
  expect([begun.status, begun.body.error]).toEqual([201, undefined])
  run = begun.body.runId
  await until('somebody is asked', async () => {
    const events = (await api('GET', `/runs/${run}/events`, undefined, 'olga')).body.events.map(({ event }: any) => event)
    question = events.find(({ type }: any) => type === 'question.asked')?.questionId ?? ''
    const failed = events.find(({ type, problem }: any) => type === 'step.finished' && problem)
    if (failed) throw new Error(JSON.stringify(failed))
    return question !== ''
  }, 30_000)
  const all = (await api('GET', `/runs/${run}/files`, undefined, 'olga')).body.files as Array<{ id: string; name: string; madeBy: { step: string } | null }>
  const idOf = (step: string | null) => all.find(({ madeBy }) => (madeBy?.step ?? null) === step)!.id
  files = { table: idOf('table'), letter: idOf('letter'), locked: idOf(null) }
}, 90_000)
afterAll(() => t?.drop())

/** For each of the three files: whether this person sees that it is closed for them, and what they get. */
const seen = async (who: Who) => Object.fromEntries(await Promise.all((['table', 'letter', 'locked'] as const).map(async (name) => {
  const [about, content] = [await api('GET', `/files/${files[name]}`, undefined, who), await api('GET', `/files/${files[name]}/content`, undefined, who)]
  return [name, [about.body.isShut ?? about.status, content.status, content.body?.error?.reason ?? null]]
})))
const SHUT = [true, 403, 'opened_file'], OPEN = [false, 200, null]
/** The same three on the page of all files: whether this person is offered to open them there. */
const offered = async (who: Who) => {
  const { files: all } = (await api('GET', '/files', undefined, who)).body as { files: Array<{ id: string; mayOpen: boolean }> }
  return Object.fromEntries(Object.entries(files).map(([name, id]) => [name, all.find((file) => file.id === id)?.mayOpen]))
}

test('at first nobody reads it, neither who is asked nor who sees every case', async () => {
  const { body } = await api('GET', `/questions/${question}`, undefined, 'paula')
  expect(body.text).toMatch(/^Does \[opened \d+ [a-z]{5}\] get \[opened \d+ [a-z]{5}\]\? See file-/)
  expect(body.trueValues).toEqual([])
  for (const who of ['olga', 'rita'] as const) {
    expect([who, await seen(who)]).toEqual([who, { table: SHUT, letter: SHUT, locked: OPEN }])
    expect([who, await offered(who)]).toEqual([who, { table: false, letter: false, locked: true }])
  }
  // whoever is asked opens what the question names, and it names the two that are closed
  expect(await seen('paula')).toMatchObject({ table: SHUT, letter: SHUT })
  // nor its rows, its pages, its text and its versions
  for (const part of ['table', 'pages', 'pages/1/picture']) for (const who of ['paula', 'olga'] as const) {
    const { status, body } = await api('GET', `/files/${files.table}/${part}`, undefined, who)
    expect([part, who, status >= 400, JSON.stringify(body).includes(PAY)]).toEqual([part, who, true, false])
  }
})

test('who is asked reads it once the settings file says so, and nobody else does', async () => {
  const before = DEFAULT_CONTENT_POLICY.shownToPeople
  expect(before).not.toContain('opened')
  // a page of the Console cannot give it: whoever changes the file of the installation can
  expect(await allow([...before, 'opened'])).toEqual([400, 'looser'])
  await program.stop()
  program = await startWith({ shownToPeople: [...before, 'opened'] })
  const { body } = await api('GET', `/questions/${question}`, undefined, 'paula')
  expect(body.text).toStartWith(`Does ${NAME} get ${PAY}? See file-`)
  expect(body.trueValues).toEqual(['opened'])
  expect(await seen('paula')).toMatchObject({ table: OPEN, letter: OPEN })
  expect((await api('GET', `/files/${files.table}/content`, undefined, 'paula')).body).toBe(TABLE)
  expect((await api('GET', `/files/${files.letter}/content`, undefined, 'paula')).body).toBe(`Dear ${NAME}, you get ${PAY}.\n`)
  expect(JSON.stringify((await api('GET', `/files/${files.table}/table`, undefined, 'paula')).body)).toContain(PAY)
  // an operator and an auditor see every case, and are not asked
  for (const who of ['olga', 'rita'] as const) {
    expect([who, await seen(who)]).toEqual([who, { table: SHUT, letter: SHUT, locked: OPEN }])
    expect([who, await offered(who)]).toEqual([who, { table: false, letter: false, locked: true }])
  }
  expect((await api('GET', `/questions/${question}`, undefined, 'olga')).body.text).not.toContain(NAME)
  for (const role of ['operator', 'auditor'] as const) {
    const key = await addKey(program, 'finance', role)
    expect([role, (await api('GET', `/files/${files.table}/content`, undefined, key)).status]).toEqual([role, 403])
    expect([role, JSON.stringify((await api('GET', `/runs/${run}/events`, undefined, key)).body).includes(NAME)]).toEqual([role, false])
  }
})

test('of an approval that shows the file: who decides opens it, and who only sees every case does not', async () => {
  const lastDay = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  await program.runtime.identities.put('finance', { kind: 'workflow', package: 'wages', id: 'send', sponsor: people.olga.id, until: lastDay, connections: { provider: 'provider' } }, { kind: 'person', id: people.olga.id })
  const begun = await api('POST', '/workflows/send/runs', { input: { file: await handIn() } }, 'olga')
  expect([begun.status, begun.body.error]).toEqual([201, undefined])
  let id = ''
  await until('somebody is asked', async () => {
    const events = (await api('GET', `/runs/${begun.body.runId}/events`, undefined, 'olga')).body.events.map(({ event }: any) => event)
    const failed = events.find(({ type, problem }: any) => type === 'step.finished' && problem)
    if (failed) throw new Error(JSON.stringify(failed))
    return (id = events.find(({ type }: any) => type === 'approval.asked')?.approvalId ?? '') !== ''
  }, 30_000)
  const behind = async (who: Who) => (await api('GET', `/approvals/${id}`, undefined, who)).body.files.map(({ id: file, name, values }: any) => [file, name, values])
  const [[table, name]] = (await behind('paula')).filter(([, one]: string[]) => one === 'Wages.csv')
  const opens = async (who: Who) => [(await behind(who)).find(([file]: string[]) => file === table)?.[2], (await api('GET', `/files/${table}/content`, undefined, who)).status]
  expect([name, await opens('paula'), await opens('olga'), await opens('rita')]).toEqual(['Wages.csv', ['shown', 200], ['opened', 403], ['opened', 403]])
  expect((await api('POST', `/approvals/${id}/decide`, { answer: 'no', reason: 'Not this month' }, 'paula')).body.error).toBeUndefined()
  // whoever has decided still sees on what
  expect([await opens('paula'), await opens('olga')]).toEqual([['shown', 200], ['opened', 403]])

  // an administrator takes it back on the page at once, and to give it again another one has to agree
  const without = DEFAULT_CONTENT_POLICY.shownToPeople
  expect(await allow(without)).toEqual([200, 'changed'])
  expect(await opens('paula')).toEqual(['opened', 403])
  expect(await seen('paula')).toMatchObject({ table: SHUT, letter: SHUT })
  expect((await api('GET', `/questions/${question}`, undefined, 'paula')).body.text).not.toContain(PAY)
  expect(await allow([...without, 'opened'])).toEqual([200, 'waits'])
  expect(await seen('paula')).toMatchObject({ table: SHUT, letter: SHUT })
})

test('the record, the export, the log and the rows of the database have nothing of it', async () => {
  for (const who of ['olga', 'rita', 'ben', 'ada'] as const) for (const part of ['', '/events', '/export', '/files', '/decision', '/agents', '/check']) {
    const { body } = await api('GET', `/runs/${run}${part}`, undefined, who)
    expect([who, part, [PAY, NAME].filter((value) => (typeof body === 'string' ? body : JSON.stringify(body)).includes(value))]).toEqual([who, part, []])
  }
  expect(t.lines.filter((line) => JSON.stringify(line).includes(PAY) || JSON.stringify(line).includes(NAME))).toEqual([])
  const tables = await t.owner<Array<{ name: string }>>`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`
  const found: string[] = []
  for (const { name } of tables) {
    const [row] = await t.owner.unsafe<Array<{ n: number }>>(`select count(*)::int as n from "${name}" x where x::text like '%${PAY}%' or x::text like '%${NAME}%'`)
    if (row!.n > 0) found.push(name)
  }
  expect([tables.length > 50, found]).toEqual([true, []])
})
