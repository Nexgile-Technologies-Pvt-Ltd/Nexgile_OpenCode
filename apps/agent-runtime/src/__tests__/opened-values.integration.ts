/**
 * Who reads what a step has decrypted (STP-1, #2169), in the whole program and through HTTP: the work itself, nobody else at first, and the people who are asked
 * about it once an administrator allows that. The record, the lists and every other page have a sign.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { collected, lockFile, lockValue, newKeyText, once, readProtectKey, utf8 } from '@nexgile/protect'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const AREA = '/api/v1/areas/finance'
const PAY = '5254.35', NAME = 'Vera Vogel', TABLE = `Name;Net\n${NAME};${PAY}\n`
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
let people: Record<Who, TestCaller>
let run = ''
let question = ''
let files: Record<'table' | 'letter' | 'locked', string>
const api = async (method: string, path: string, body?: unknown, who: Who | TestCaller = 'ada') => await call(program, typeof who === 'string' ? people[who] : who, method, `${AREA}${path}`, body)
const allow = async (shownToPeople: readonly string[]) => {
  const { value, version } = (await api('GET', '/settings')).body.settings.find(({ name }: { name: string }) => name === 'content')
  const put = await api('PUT', '/settings/content', { value: { ...value, shownToPeople }, replaces: version ?? null, reason: 'Who decides reads the wage' })
  expect([put.status, put.body.error]).toEqual([200, undefined])
}

beforeAll(async () => {
  t = await createInstallation()
  const settings = t.settings()
  program = await t.start({}, { ...settings, areas: settings.areas.map((area) => ({ ...area, features: ['flows', 'connections', 'settings', 'files'] as never })) })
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
  const bytes = await collected(lockFile({ name: 'Wages.csv', size: utf8(TABLE).length, read: (from, to) => once(utf8(TABLE).subarray(from, to)) }, locking).bytes)
  const handedIn = await api('POST', '/files?name=Wages.csv.locked', new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), 'olga')
  expect([handedIn.status, handedIn.body.error]).toEqual([201, undefined])
  const begun = await api('POST', '/workflows/pay/runs', { input: { text, file: handedIn.body.id } }, 'olga')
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

test('at first nobody reads it, neither who is asked nor who sees every case', async () => {
  const { body } = await api('GET', `/questions/${question}`, undefined, 'paula')
  expect(body.text).toMatch(/^Does \[opened \d+ [a-z]{5}\] get \[opened \d+ [a-z]{5}\]\? See file-/)
  expect(body.trueValues).toEqual([])
  for (const who of ['olga', 'rita'] as const) expect([who, await seen(who)]).toEqual([who, { table: SHUT, letter: SHUT, locked: OPEN }])
  // whoever is asked opens what the question names, and it names the two that are closed
  expect(await seen('paula')).toMatchObject({ table: SHUT, letter: SHUT })
  // nor its rows, its pages, its text and its versions
  for (const part of ['table', 'pages', 'pages/1/picture']) for (const who of ['paula', 'olga'] as const) {
    const { status, body } = await api('GET', `/files/${files.table}/${part}`, undefined, who)
    expect([part, who, status >= 400, JSON.stringify(body).includes(PAY)]).toEqual([part, who, true, false])
  }
})

test('who is asked reads it once the area says so, and nobody else does', async () => {
  const before = (await api('GET', '/settings')).body.settings.find(({ name }: { name: string }) => name === 'content').value.shownToPeople
  await allow([...before, 'opened'])
  const { body } = await api('GET', `/questions/${question}`, undefined, 'paula')
  expect(body.text).toStartWith(`Does ${NAME} get ${PAY}? See file-`)
  expect(body.trueValues).toEqual(['opened'])
  expect(await seen('paula')).toMatchObject({ table: OPEN, letter: OPEN })
  expect((await api('GET', `/files/${files.table}/content`, undefined, 'paula')).body).toBe(TABLE)
  expect((await api('GET', `/files/${files.letter}/content`, undefined, 'paula')).body).toBe(`Dear ${NAME}, you get ${PAY}.`)
  expect(JSON.stringify((await api('GET', `/files/${files.table}/table`, undefined, 'paula')).body)).toContain(PAY)
  // an operator and an auditor see every case, and are not asked
  for (const who of ['olga', 'rita'] as const) expect([who, await seen(who)]).toEqual([who, { table: SHUT, letter: SHUT, locked: OPEN }])
  expect((await api('GET', `/questions/${question}`, undefined, 'olga')).body.text).not.toContain(NAME)
  for (const role of ['operator', 'auditor'] as const) {
    const key = await addKey(program, 'finance', role)
    expect([role, (await api('GET', `/files/${files.table}/content`, undefined, key)).status]).toEqual([role, 403])
    expect([role, JSON.stringify((await api('GET', `/runs/${run}/events`, undefined, key)).body).includes(NAME)]).toEqual([role, false])
  }
  // and it can be taken back
  await allow(before)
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
