/**
 * The keys of an area with which steps encrypt, open and sign (STP-1, #2169), in the whole program and through HTTP: an administrator makes one here or
 * gives one, a partner gets the half for everybody, no other place of the Runtime can have it, and what was encrypted with the one before still opens.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { aboutKey, asText, lockValue, madeUpKeyText, newKeyText, openValue, readProtectKey } from '@nexgile/protect'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const AREA = '/api/v1/areas/finance'
const MANIFEST = `format: nexgile.agents/v1
name: letters
version: "1.0.0"
title: Letters
description: Encrypts a text, opens it again, and signs it.
owner: role:payroll-lead
`
const OVER = '  - { id: over, title: It is over, kind: end, result: taken }\n'
const lines = (id: string, title: string, step: string, output: string, end = OVER) => `id: ${id}
title: ${title}
time_zone: Europe/Berlin
case: { key: "\${run.id}", keep: 30d }
triggers:
  - { id: by-hand, kind: manual }
deadline: 1h
input:
  type: object
  properties:
    text: { type: string, title: The text, maxLength: 20000 }
    signature: { type: string, title: Its signature, maxLength: 4000 }
    expected: { type: string, title: What should come out, maxLength: 1000 }
  required: [text]
steps:
${step}${end}output:
${output}
`
const step = (id: string, action: string, way: string, key: string, more = '') => `  - { id: ${id}, title: Work with the key, kind: protect, do: ${action}, way: ${way}, key: ${key}, value: "\${input.text}"${more} }\n`
const FILES: Record<string, string> = {
  'agent-package.yaml': MANIFEST,
  'workflows/lock.yaml': lines('lock', 'Lock a text', step('lock', 'encrypt', 'aes-256-gcm', 'office-key'), '  text: ${steps.lock.output.value}\n  key: ${steps.lock.output.key}'),
  'workflows/open.yaml': lines('open', 'Open a text', step('open', 'decrypt', 'aes-256-gcm', 'office-key'), '  key: ${steps.open.output.key}',
    `  - { id: same, title: It is the same, kind: end, result: taken, when: "\${steps.open.output.value} == \${input.expected}" }\n  - { id: other, title: It is another one, kind: end, result: other }\n`),
  'workflows/sign.yaml': lines('sign', 'Sign a text', step('sign', 'sign', 'ed25519', 'office-sign'), '  signature: ${steps.sign.output.signature}'),
  'workflows/check.yaml': lines('check', 'Check a text', step('check', 'check', 'ed25519', 'office-sign', ', signature: "${input.signature}"'), '  is_right: ${steps.check.output.valid}'),
  'tests/locked.yaml': 'id: locked\ntitle: A text is encrypted\nworkflow: lock\ninput: { text: Hello }\nexpect: { result: taken }\n',
}
const files = (change: (file: string, text: string) => string = (_, text) => text) => new Map(Object.entries(FILES).map(([file, text]) => [file, new TextEncoder().encode(change(file, text))]))

type Who = 'ada' | 'olga' | 'ben' | 'rita' | 'emma' | 'nora'
let t: TestInstallation
let program: Program
let people: Record<Who, TestCaller>
let release: any
beforeAll(async () => {
  t = await createInstallation()
  const settings = t.settings()
  // the partner is a host of the settings: nobody asks the name service, which knows it in no network
  program = await t.start({}, { ...settings, areas: settings.areas.map((area) => ({ ...area, connectionHosts: ['partner.example.com'], features: (area.id === 'finance' ? ['flows', 'connections', 'settings', 'files'] : ['connections', 'settings']) as never })) })
  people = {
    ada: await addPerson(program, 'Ada', { finance: ['administrator'] }), olga: await addPerson(program, 'Olga', { finance: ['operator'] }), ben: await addPerson(program, 'Ben', { finance: ['builder'] }),
    rita: await addPerson(program, 'Rita', { finance: ['auditor'] }), emma: await addPerson(program, 'Emma', { finance: ['employee'] }), nora: await addPerson(program, 'Nora', { sales: ['administrator'] }),
  }
  release = await install()
}, 60_000)
afterAll(() => t?.drop())

const api = async (method: string, path: string, body?: unknown, who: Who = 'ada'): Promise<any> => {
  const { status, body: said } = await call(program, people[who], method, `${AREA}${path}`, body)
  return { status, ...said }
}
async function install(change?: (file: string, text: string) => string): Promise<any> {
  const installed = await api('POST', '/releases', await newRelease({ files: files(change) }), 'olga')
  expect([installed.status, installed.error]).toEqual([201, undefined])
  const { status, ...activated } = await api('POST', `/releases/${installed.release.id}/activate`, { reason: 'It is tested' }, 'olga')
  expect([status, activated.error]).toEqual([200, undefined])
  return { ...installed, activated }
}
const make = (name: string, purposes: string[] | undefined, more: object = {}, who: Who = 'ada') => api('POST', '/secrets', { name, title: `The ${name}`, ...(purposes && { purposes }), reason: 'For the letters', ...more }, who)
const keyOf = (name: string, who: Who = 'ada') => api('GET', `/secrets/${name}/key`, undefined, who)
const change = async (name: string, setting: object) => api('PUT', `/secrets/${name}`, { title: `The ${name}`, ...setting, replaces: (await api('GET', `/secrets/${name}`)).change ?? null, reason: 'Only a try' })
async function run(workflow: string, input: object): Promise<{ output: any; end: string; problem: any; id: string }> {
  const begun = await api('POST', `/workflows/${workflow}/runs`, { input }, 'olga')
  expect([begun.status, begun.error]).toEqual([201, undefined])
  await until('the run is over', async () => {
    const { endedAt, isSettled } = await api('GET', `/runs/${begun.runId}`, undefined, 'olga')
    return endedAt !== null && isSettled
  }, 30_000)
  const events = (await api('GET', `/runs/${begun.runId}/events`, undefined, 'olga')).events.map(({ event }: any) => event)
  const last = events.find(({ type }: any) => type === 'run.finished')
  return { id: begun.runId, output: last?.output, end: events.findLast(({ type }: any) => type === 'step.finished')?.step, problem: events.find(({ type, problem }: any) => type === 'step.finished' && problem)?.problem }
}

describe('Before anybody has made the keys', () => {
  test('the release is activated, says which ones are missing, and a step says it too', async () => {
    expect(release.missingKeys).toEqual(['office-key', 'office-sign'])
    expect((await api('GET', `/releases/${release.release.id}`, undefined, 'olga')).missingKeys).toEqual(['office-key', 'office-sign'])
    expect((await run('lock', { text: 'Dear Ms Weber' })).problem).toMatchObject({ code: 'no_key', message: expect.stringContaining('This area has no key "office-key". An administrator makes one on the page "Secrets"') })
  })
})

describe('A key that the Runtime makes', () => {
  test('is there at once, and nobody ever sees it', async () => {
    expect(await make('office-key', ['lock'], { newKey: { kind: 'secret' } })).toMatchObject({ status: 201, name: 'office-key' })
    expect(await api('GET', '/secrets/office-key')).toMatchObject({ purposes: ['lock'], hasValue: true, uses: [] })
    const told = await keyOf('office-key')
    expect(told).toEqual({
      status: 200, problem: null, next: null, old: [],
      key: { kind: 'secret', id: expect.stringMatching(/^[0-9a-f]{16}$/), fingerprint: null, isWhole: true, can: ['lock', 'sign'], bits: null, users: [], until: null, publicText: null },
      steps: [
        { package: 'letters', workflow: 'lock', workflowTitle: 'Lock a text', step: 'lock', stepTitle: 'Work with the key', purpose: 'lock', way: 'aes-256-gcm' },
        { package: 'letters', workflow: 'open', workflowTitle: 'Open a text', step: 'open', stepTitle: 'Work with the key', purpose: 'lock', way: 'aes-256-gcm' },
      ],
    })
    // it is in no answer, no event and no line of the log, and the list names it as no secret that nobody uses
    const value = (await program.runtime.secrets.lookAtNamedOne('finance', 'office-key')).value
    expect(value).toMatch(/^[A-Za-z0-9+/]{43}=$/)
    const said = JSON.stringify([await api('GET', '/secrets'), await api('GET', '/secrets/office-key'), told, await api('GET', '/secrets/office-key/history'), await api('GET', '/settings/changes'), t.lines])
    expect(said).not.toContain(value)
    expect((await api('GET', '/secrets?only=unused')).secrets.map(({ name }: any) => name)).not.toContain('office-key')
    expect((await api('GET', `/releases/${release.release.id}`, undefined, 'olga')).missingKeys).toEqual(['office-sign'])
  })
  test('encrypts and opens in a run, and the text stands nowhere in the clear', async () => {
    const { output } = await run('lock', { text: 'Dear Ms Weber' })
    expect(output.text).toMatch(/^[\w-]+\.\./)
    expect(output).toMatchObject({ key: `office-key.${(await keyOf('office-key')).key.id}` })
    const opened = await run('open', { text: output.text, expected: 'Dear Ms Weber' })
    expect(opened).toMatchObject({ end: 'same', output: { key: output.key } })
  })
  test('of each kind has what a partner needs', async () => {
    const kinds = { rsa: 'BEGIN PUBLIC KEY', ed25519: 'BEGIN PUBLIC KEY', openpgp: 'BEGIN PGP PUBLIC KEY BLOCK' }
    for (const [kind, head] of Object.entries(kinds)) {
      const purposes = kind === 'ed25519' ? ['sign'] : ['lock', 'sign']
      const name = kind === 'ed25519' ? 'office-sign' : `partner-${kind}`
      expect(await make(name, purposes, { newKey: { kind, ...(kind === 'openpgp' && { user: 'Acme payroll <payroll@acme.test>', until: '2031-12-31' }) } })).toMatchObject({ status: 201 })
      const { key } = await keyOf(name)
      expect([key.publicText.includes(head), key.publicText.includes('PRIVATE')]).toEqual([true, false])
      expect(key).toMatchObject({ kind, isWhole: true, can: purposes })
      if (kind === 'rsa') expect(key.bits).toBe(3072)
      if (kind === 'openpgp') expect(key).toMatchObject({ fingerprint: expect.stringMatching(/^[0-9a-f]{40}$/i), users: ['Acme payroll <payroll@acme.test>'], until: '2031-12-31T23:59:59.000Z' })
    }
  })
  test('signs in a run, and the half for everybody checks it', async () => {
    const { output } = await run('sign', { text: 'We pay 40 euros' })
    expect((await run('check', { text: 'We pay 40 euros', signature: output.signature })).output).toEqual({ is_right: true })
    expect((await run('check', { text: 'We pay 90 euros', signature: output.signature })).output).toEqual({ is_right: false })
  })
  test('is not made in an area without the part, and a secret there does not become one', async () => {
    const atSales = async (method: string, path: string, body: object) => await call(program, people.nora, method, `/api/v1/areas/sales${path}`, { reason: 'Only a try', ...body })
    const refused = { status: 400, body: { error: { reason: 'part_off', fields: [{ field: 'purposes' }], message: expect.stringContaining('"flows"') } } }
    expect(await atSales('POST', '/secrets', { name: 'a-key', title: 'A key', purposes: ['lock'], newKey: { kind: 'secret' } })).toMatchObject(refused)
    expect((await atSales('POST', '/secrets', { name: 'of-the-shop', title: 'Of the shop', value: 'made-up-value' })).status).toBe(201)
    const { body: { change: replaces } } = await call(program, people.nora, 'GET', '/api/v1/areas/sales/secrets/of-the-shop')
    expect(await atSales('PUT', '/secrets/of-the-shop', { title: 'Of the shop', purposes: ['lock'], replaces })).toMatchObject(refused)
    expect((await atSales('PUT', '/secrets/of-the-shop', { title: 'Of our shop', replaces })).status).toBe(200)
  })
  test('is refused when it is none, does not fit, or nobody has said what it is for', async () => {
    expect(await make('no-purpose', undefined, { newKey: { kind: 'secret' } })).toMatchObject({ status: 400, error: { fields: [{ field: 'purposes' }] } })
    expect(await make('both', ['lock'], { value: 'x'.repeat(44), newKey: { kind: 'secret' } })).toMatchObject({ status: 400 })
    expect(await make('empty', [], { newKey: { kind: 'secret' } })).toMatchObject({ status: 400 })
    expect(await make('twice', ['lock', 'lock'], { newKey: { kind: 'secret' } })).toMatchObject({ status: 400 })
    expect(await make('only-signs', ['lock'], { newKey: { kind: 'ed25519' } })).toMatchObject({ status: 400, error: { reason: 'not_the_key', fields: [{ field: 'value' }] } })
    expect(await make('no-user', ['lock'], { newKey: { kind: 'openpgp' } })).toMatchObject({ status: 400, error: { fields: [{ field: 'user' }] } })
    expect(await make('a-word', ['lock'], { value: 'summer-2027' })).toMatchObject({ status: 400, error: { reason: 'not_the_key' } })
    for (const name of ['no-purpose', 'both', 'empty', 'twice', 'only-signs', 'no-user', 'a-word']) expect((await api('GET', `/secrets/${name}`)).status).toBe(404)
  })
})

describe('A key that was renewed', () => {
  test('still opens what it has encrypted, and encrypts with the new one', async () => {
    const first = (await run('lock', { text: 'Dear Ms Weber' })).output
    const old = first.key.split('.')[1]
    const made = await api('POST', '/secrets/office-key/key', { kind: 'secret' })
    expect(made).toMatchObject({ status: 200, state: 'waits' })
    const { key, next } = await keyOf('office-key')
    expect(next).toMatchObject({ kind: 'secret', isWhole: true })
    expect(next.id).not.toBe(key.id)
    // it waits: the one that holds goes on
    expect((await run('lock', { text: 'Dear Ms Weber' })).output.key).toBe(first.key)
    expect(await api('POST', '/secrets/office-key/take', { id: made.id })).toMatchObject({ status: 200 })
    const now = await keyOf('office-key')
    expect(now).toMatchObject({ key: { id: next.id }, next: null, old: [{ id: old, by: { kind: 'person', name: 'Ada' }, at: expect.any(String) }] })
    expect((await run('lock', { text: 'Dear Ms Weber' })).output.key).toBe(`office-key.${next.id}`)
    expect((await run('open', { text: first.text, expected: 'Dear Ms Weber' }))).toMatchObject({ end: 'same', output: { key: first.key } })
    // deleted by a person, and gone for good
    expect(await api('DELETE', `/secrets/office-key/old-keys/${old}`)).toMatchObject({ status: 200 })
    expect(await api('DELETE', `/secrets/office-key/old-keys/${old}`)).toMatchObject({ status: 404 })
    expect((await run('open', { text: first.text, expected: '' })).problem).toMatchObject({ code: 'other_key' })
    expect((await api('GET', '/secrets/office-key/history')).events.slice(0, 1)).toMatchObject([{ what: 'old_key_deleted', key: old, by: { name: 'Ada' } }])
  })
  test('opens what another program has encrypted before, once somebody gives that key', async () => {
    const other = await newKeyText('secret', { at: new Date() })
    const { id } = await aboutKey(other)
    const { text } = await lockValue(new TextEncoder().encode('Of the old program'), { way: 'aes-256-gcm', layout: null, boundTo: null, rings: [{ name: 'office-key', keys: [await readProtectKey(other)] }] } as never)
    expect((await run('open', { text, expected: '' })).problem).toMatchObject({ code: 'other_key' })
    expect(await api('POST', '/secrets/office-key/old-keys', { value: other })).toMatchObject({ status: 201, id })
    expect((await run('open', { text, expected: 'Of the old program' }))).toMatchObject({ end: 'same', output: { key: `office-key.${id}` } })
    expect((await api('GET', '/secrets/office-key/history')).events[0]).toMatchObject({ what: 'old_key_given', key: id })
    expect(await api('POST', '/secrets/office-key/old-keys', { value: 'no key at all' })).toMatchObject({ status: 400, error: { reason: 'not_the_key', fields: [{ field: 'value' }] } })
    expect(await api('POST', '/secrets/office-sign/old-keys', { value: other })).toMatchObject({ status: 400 })
    // and what a run has encrypted, somebody with the key opens outside
    const own = (await run('lock', { text: 'For outside' })).output.text
    const mine = await readProtectKey((await program.runtime.secrets.lookAtNamedOne('finance', 'office-key')).value)
    expect(asText((await openValue(own, { way: 'aes-256-gcm', layout: null, boundTo: null, rings: [{ name: 'office-key', keys: [mine] }] } as never)).clear)).toBe('For outside')
  })
  test('is not given in place of one of another kind', async () => {
    expect(await api('POST', '/secrets/office-sign/value', { value: await newKeyText('rsa', { at: new Date() }) })).toMatchObject({ status: 200, state: 'waits' })
    expect(await api('POST', '/secrets/office-key/value', { value: await newKeyText('ed25519', { at: new Date() }) })).toMatchObject({ status: 400, error: { reason: 'not_the_key' } })
  })
})

describe('A key never leaves the Runtime', () => {
  const connect = (secret: string) => api('PUT', '/connections/out', { kind: 'http', settings: { url: 'https://partner.example.com', sign_in: 'bearer' }, secret: null, named: { '': secret }, test: false, replaces: null, reason: 'We need it' })
  test('no connection can name it, and no secret of a connection becomes one', async () => {
    const refused = await connect('office-key')
    expect(refused.status).toBeGreaterThanOrEqual(400)
    expect(JSON.stringify(refused.error)).toContain('is a key for steps that encrypt and sign. It never leaves the Runtime')
    expect(await make('of-a-shop', undefined, { value: await newKeyText('secret', { at: new Date() }) })).toMatchObject({ status: 201 })
    expect(await connect('of-a-shop')).toMatchObject({ status: 200 })
    expect(await change('of-a-shop', { purposes: ['lock'] })).toMatchObject({ status: 409, error: { reason: 'in_use', message: expect.stringContaining('It cannot become a key: it is used by the connection "out"') } })
    expect(await api('POST', '/secrets/office-key/use', { place: 'connections.out', reason: 'Only a try' })).toMatchObject({ status: 400, error: { message: expect.stringContaining('never leaves the Runtime') } })
  })
  test('it stays a key, also when it is deleted and somebody makes another secret with its name', async () => {
    expect(await make('for-a-while', ['lock'], { newKey: { kind: 'secret' } })).toMatchObject({ status: 201 })
    expect(await change('for-a-while', {})).toMatchObject({ status: 409, error: { message: expect.stringContaining('A key stays one') } })
    expect(await api('DELETE', '/secrets/for-a-while', { replaces: (await api('GET', '/secrets/for-a-while')).change, reason: 'Nobody needs it' })).toMatchObject({ status: 200 })
    expect(await make('for-a-while', undefined)).toMatchObject({ status: 201 })
    expect(await api('GET', '/secrets/for-a-while')).toMatchObject({ purposes: null, hasValue: false })
  })
  test('one that a step of an active release uses is not deleted, and keeps what it is for', async () => {
    const { change: replaces } = await api('GET', '/secrets/office-key')
    const refused = await api('DELETE', '/secrets/office-key', { replaces, reason: 'Nobody needs it' })
    expect(refused.status).toBeGreaterThanOrEqual(400)
    expect(JSON.stringify(refused.error)).toContain('the step \\"Work with the key\\" of \\"Lock a text\\"')
    expect(await change('office-key', { purposes: ['sign'] })).toMatchObject({ status: 409, error: { reason: 'in_use' } })
    expect(await change('office-key', { purposes: ['lock', 'sign'] })).toMatchObject({ status: 200 })
  })
  test('a value that is no key gets no purpose', async () => {
    expect(await make('a-password', undefined, { value: 'summer-2027' })).toMatchObject({ status: 201 })
    expect(await change('a-password', { purposes: ['lock'] })).toMatchObject({ status: 400, error: { fields: [{ field: 'purposes', message: expect.stringContaining('does not fit to its value') }] } })
  })
})

describe('Who may do it', () => {
  test('a builder sees which key it is and makes none, others see nothing', async () => {
    const statuses = async (who: Who) => [
      (await keyOf('office-key', who)).status, (await api('POST', '/secrets/office-key/key', { kind: 'secret' }, who)).status, (await api('POST', '/secrets/office-key/old-keys', { value: madeUpKeyText('x', 'aes-256-gcm') }, who)).status,
      (await api('DELETE', '/secrets/office-key/old-keys/0123456789abcdef', undefined, who)).status, (await make('other', ['lock'], { newKey: { kind: 'secret' } }, who)).status,
    ]
    expect(await statuses('ben')).toEqual([200, 403, 403, 403, 403])
    expect(await statuses('emma')).toEqual([403, 403, 403, 403, 403])
    expect(await statuses('nora')).toEqual([404, 404, 404, 404, 404])
    expect((await keyOf('of-a-shop')).status).toBe(404)
    expect((await keyOf('not-there')).status).toBe(404)
  })
})
