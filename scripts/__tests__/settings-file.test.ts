/**
 * `scripts/settings-file.ts` (CLI-10) against a small platform made up here: what it does when an answer is lost, when it is asked to wait, when somebody
 * else changes something, and what it prints. Against the real one, with every kind: apps/platform-api/src/modules/settings-api/__tests__/copy.integration.ts.
 */
import { afterEach, expect, mock, spyOn, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkSettings, main, readSettings, sender, writeSettings, type Entry, type SettingsFile } from '../settings-file.ts'

type Json = Record<string, unknown>
const TOKEN = 'ngp_made_up_for_this_test'
const ENV = { NEXGILE_URL: 'https://platform.test/', NEXGILE_ORG: 'org-1', NEXGILE_TOKEN: TOKEN }
const kind = (name: string, over: Json = {}) => ({ kind: name, title: name, one: false, named: false, may: ['create', 'change', 'delete'], why: null, key: 'name', fixed: [], writeOnly: [], refs: {}, isOn: true, ...over })
const KINDS = [
  kind('time-zone', { one: true, key: null, may: ['change'] }),
  kind('members', { key: 'about.email', may: ['change', 'delete'], why: 'invite them' }),
  kind('roles', { refs: { madeFrom: 'roles' } }),
  kind('secrets', { writeOnly: ['value'] }),
  kind('sources', { may: ['change'], writeOnly: ['client'] }),
  kind('keys', { key: 'about.fingerprint' }),
  kind('rules', { refs: { 'when[].roles': 'roles', 'then.person': 'members' } }),
]
const refusal = (status: number, code: string, details?: unknown, headers?: HeadersInit) => Response.json({ error: { code, message: `It says ${code}.`, details } }, { status, headers })

function platform() {
  let made = 0
  const items = new Map<string, { kind: string; id: string; value: Json; about: Json; version: number; isKept?: boolean }>()
  const asked: string[] = []
  const add = (of: string, value: Json, about: Json = {}, id = `${of}-${++made}`) => {
    items.set(`${of}/${id}`, { kind: of, id, value, about, version: 1 })
    return id
  }
  const view = (i: NonNullable<ReturnType<typeof items.get>>) => ({ ...i, value: Object.fromEntries(Object.entries(i.value).filter(([f]) => i.kind !== 'secrets' || f !== 'value')), etag: `"${i.version}"`, managedByCode: i.isKept ? { token: { id: 't', name: 'infra-repo' }, at: '2026-12-31T12:00:00.000Z' } : null })
  /** Answers instead of the platform, once each. */
  const instead: Array<(method: string, path: string) => Response | Error | 'lost' | null> = []
  const call = mock(async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url)
    const [method, path] = [init.method!, pathname.replace('/api/v1/orgs/org-1/config', '')]
    asked.push(`${method} ${path}`)
    // whoever follows to another address takes the token there
    expect(init.redirect).toBe('error')
    if (new Headers(init.headers).get('authorization') !== `Bearer ${TOKEN}`) return refusal(401, 'unauthenticated')
    const other = instead[0]?.(method, path)
    if (other) instead.shift()
    if (other instanceof Error) throw other
    if (other instanceof Response) return other
    const answer = work(method, path, searchParams, init)
    if (other === 'lost') throw new Error('the line was cut')
    return answer
  })
  function work(method: string, path: string, query: URLSearchParams, init: RequestInit): Response {
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    const [, of = '', id] = path.split('/')
    if (path === '') return Response.json({ kinds: KINDS, not: [] })
    if (path === '/check') return Response.json({ settings: body.settings.map((s: Entry) => ({ kind: s.kind, id: null, as: s.as ?? null, what: 'create', differences: [], problem: null, isTried: true })) })
    if (method === 'GET' && !id) {
      const all = [...items.values()].filter((i) => i.kind === of)
      const from = Number(query.get('cursor') ?? 0)
      return Response.json({ items: all.slice(from, from + 2).map(view), nextCursor: all.length > from + 2 ? String(from + 2) : null })
    }
    if (method === 'POST') {
      const twin = [...items.values()].find((i) => i.kind === of && i.value.name === body.value.name)
      if (twin) return refusal(409, 'conflict', { reason: 'exists', kind: of, id: twin.id })
      if (body.value.name === 'refused') return refusal(400, 'validation_failed', [{ path: 'body.value.name', message: 'is taken' }])
      const it = items.get(`${of}/${add(of, body.value)}`)!
      it.isKept = body.managedByCode === true
      return Response.json(view(it), { status: 201 })
    }
    const it = items.get(path.slice(1))
    if (!it) return refusal(404, 'not_found')
    if (method === 'GET') return Response.json(view(it))
    if (new Headers(init.headers).get('if-match') !== `"${it.version}"`) return refusal(412, 'precondition_failed')
    it.version++
    if (method === 'DELETE') items.delete(path.slice(1))
    else Object.assign(it.value, body.value)
    if (body?.managedByCode) it.isKept = true
    return method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json(view(it))
  }
  const waited: number[] = []
  const send = sender({ url: 'https://platform.test', org: 'org-1', token: TOKEN, wait: async (ms) => void waited.push(ms) }, call as never)
  return { items, add, asked, instead, waited, send, call: call as unknown as typeof fetch, writes: () => asked.filter((a) => !a.startsWith('GET')) }
}
const role = (name: string, madeFrom = 'viewer'): Entry => ({ kind: 'roles', as: `roles.${name}`, value: { name, madeFrom } })
const written = (lines: { kind: string; name: string; what: string; problem?: string }[]) => lines.map((l) => `${l.what} ${l.kind} ${l.name}${l.problem ? `: ${l.problem}` : ''}`)

test('what is read has names in place of ids, on every page of a long list, and only the names of what nobody asked for', async () => {
  const p = platform()
  const [ada, first] = [p.add('members', { role: 'editor' }, { email: 'ada@acme.test' }), p.add('roles', { name: 'Reads the log', madeFrom: 'viewer' })]
  for (let n = 0; n < 4; n++) p.add('roles', { name: `Role ${n}`, madeFrom: first })
  p.add('secrets', { name: 'NPM', value: 'never told' })
  p.add('rules', { name: 'Same name', when: [{ roles: [first, 'gone-1'] }], then: { person: ada } })
  p.add('rules', { name: 'same name', when: [], then: { person: null } })
  const all = await readSettings(p.send)
  expect(all.settings.filter((s) => s.kind === 'roles')).toHaveLength(5)
  expect(all.settings).toContainEqual({ kind: 'secrets', as: 'secrets.NPM', value: { name: 'NPM' }, add: ['value'] })
  expect(all.settings).toContainEqual({ kind: 'roles', as: 'roles.Role-3', value: { name: 'Role 3', madeFrom: '@roles.Reads-the-log' } })
  expect((await readSettings(p.send, { only: ['rules'] })).settings).toEqual([
    { kind: 'members', as: 'members.ada-acme-test', is: 'ada@acme.test' },
    { kind: 'roles', as: 'roles.Reads-the-log', is: 'Reads the log' },
    { kind: 'rules', as: 'rules.Same-name', value: { name: 'Same name', when: [{ roles: ['@roles.Reads-the-log', 'gone-1'] }], then: { person: '@members.ada-acme-test' } } },
    { kind: 'rules', as: 'rules.same-name', value: { name: 'same name', when: [], then: { person: null } } },
  ])
  expect(p.writes()).toEqual([])
})

test('a kind that cannot be read is named with the reason, and the others are read', async () => {
  const p = platform()
  p.instead.push((_, path) => (path === '/roles' ? refusal(403, 'forbidden') : null))
  p.add('secrets', { name: 'NPM' })
  expect(await readSettings(p.send)).toEqual({ settings: [expect.objectContaining({ kind: 'secrets' })], left: [{ kind: 'roles', why: 'It says forbidden. [403 forbidden]' }] })
})

test('what one points at is written before it, also in the same kind; a circle ends', async () => {
  const p = platform()
  const file: SettingsFile = { settings: [{ kind: 'rules', as: 'rule', value: { name: 'A rule', when: [{ roles: ['@roles.b'] }], then: { person: null } } }, role('c', '@roles.b'), role('b', '@roles.a'), role('a')] }
  expect(written(await writeSettings(p.send, file))).toEqual(['create roles a', 'create roles b', 'create roles c', 'create rules A rule'])
  const idOf = (name: string) => [...p.items.values()].find((i) => i.value.name === name)!.id
  expect([...p.items.values()].find((i) => i.kind === 'rules')!.value.when).toEqual([{ roles: [idOf('b')] }])
  const before = p.writes().length
  expect((await writeSettings(p.send, file)).every((l) => l.what === 'nothing' && !l.problem)).toBe(true)
  expect(p.writes()).toHaveLength(before)
  const circle = await writeSettings(p.send, { settings: [role('x', '@roles.y'), role('y', '@roles.x')] })
  expect(circle.map((l) => l.problem)).toEqual(['points at @roles.x, which is not there', 'points at @roles.y, which is not there'])
})

test('it waits as long as it is told, tries again when the platform is away, and gives up in the end', async () => {
  const p = platform()
  p.instead.push(() => refusal(429, 'rate_limited', undefined, { 'retry-after': '7' }), () => refusal(503, 'unavailable'), () => new Error('no route to the host'))
  expect((await p.send('GET', '')).status).toBe(200)
  expect(p.waited).toEqual([7000, 2000, 4000])
  p.instead.push(...Array.from({ length: 6 }, () => () => new Error('no route to the host')))
  await expect(p.send('GET', '')).rejects.toThrow('GET : no answer from https://platform.test (no route to the host)')
})

test('an answer that was lost: what was made is found, and not made twice', async () => {
  const p = platform()
  p.instead.push((method) => (method === 'POST' ? 'lost' : null))
  expect(written(await writeSettings(p.send, { settings: [role('a')] }))).toEqual(['nothing roles a'])
  expect([...p.items.values()].filter((i) => i.kind === 'roles')).toHaveLength(1)
})

test('what somebody else changed meanwhile stays, and the file is written on top', async () => {
  const p = platform()
  const id = p.add('time-zone', { timeZone: 'UTC', other: 'old' }, {}, 'org')
  p.instead.push((method) => {
    if (method !== 'PATCH') return null
    const it = p.items.get(`time-zone/${id}`)!
    it.version++
    it.value.other = 'new'
    return refusal(412, 'precondition_failed')
  })
  expect(await writeSettings(p.send, { settings: [{ kind: 'time-zone', value: { timeZone: 'Asia/Kolkata' } }] })).toEqual([expect.objectContaining({ what: 'change', changes: ['timeZone: UTC → Asia/Kolkata'] })])
  expect(p.items.get('time-zone/org')!.value).toEqual({ timeZone: 'Asia/Kolkata', other: 'new' })
})

test('what somebody else changes again and again is left in the end; what is gone already is deleted', async () => {
  const p = platform()
  p.add('time-zone', { timeZone: 'UTC' }, {}, 'org')
  p.add('roles', { name: 'Goes' })
  const always = (method: string) => (method === 'PATCH' ? refusal(412, 'precondition_failed') : null)
  p.instead.push(always, always, always, always)
  expect(written(await writeSettings(p.send, { settings: [{ kind: 'time-zone', value: { timeZone: 'Asia/Kolkata' } }] }))).toEqual(['change time-zone : It says precondition_failed. [412 precondition_failed]'])
  expect(p.writes()).toHaveLength(3)
  p.instead.splice(0, 9, (method) => (method === 'DELETE' ? refusal(404, 'not_found') : null))
  expect(written(await writeSettings(p.send, { settings: [] }, { whole: ['roles'] }))).toEqual(['delete roles Goes'])
  p.instead.push((method) => (method === 'DELETE' ? refusal(403, 'forbidden') : null))
  expect(written(await writeSettings(p.send, { settings: [] }, { whole: ['roles'] }))).toEqual(['delete roles Goes: It says forbidden. [403 forbidden]'])
})

test('that it is kept in code is said once', async () => {
  const p = platform()
  p.add('roles', { name: 'a', madeFrom: 'viewer' })
  const file: SettingsFile = { settings: [role('a'), role('b')] }
  expect(written(await writeSettings(p.send, file, { managed: true }))).toEqual(['nothing roles a', 'create roles b'])
  expect([...p.items.values()].every((i) => i.isKept)).toBe(true)
  const before = p.writes().length
  await writeSettings(p.send, file, { managed: true })
  expect(p.writes()).toHaveLength(before)
})

test('an invitation that is refused says why, and one that waits is no second one', async () => {
  const p = platform()
  const file: SettingsFile = { settings: [{ kind: 'members', is: 'ada@acme.test', value: { role: 'editor' } }] }
  const answers = [Response.json({}, { status: 201 }), refusal(409, 'conflict', { reason: 'exists' }), refusal(402, 'quota_exceeded')]
  const said: string[] = []
  for (const answer of answers) {
    p.instead.push((method, path) => (method === 'POST' && path === '/invitations' ? answer : null))
    said.push(...written(await writeSettings(p.send, file, { invite: true })))
  }
  expect(said).toEqual([
    'invite members ada@acme.test: is invited now. Write the file again when they came.',
    'invite members ada@acme.test: was invited and did not come yet. Write the file again afterwards.',
    'invite members ada@acme.test: It says quota_exceeded. [402 quota_exceeded]',
  ])
})

test('a set of more than 500 is asked about in parts, each with what it points at', async () => {
  const p = platform()
  const sent: Json[][] = []
  const send: typeof p.send = async (method, path, body, headers) => {
    if (path === '/check') sent.push((body as { settings: Json[] }).settings)
    return p.send(method, path, body, headers)
  }
  const file = { settings: [role('a'), ...Array.from({ length: 700 }, (_, n) => role(`r${n}`, '@roles.a'))] }
  expect(await checkSettings(send, file)).toHaveLength(701)
  expect(sent.map((s) => s.length)).toEqual([500, 202])
  for (const part of sent) expect(part[0]).toMatchObject({ as: 'roles.a' })
})

test('an entry without a name in the file is found too: it is neither made again nor deleted, and its key is not written again', async () => {
  const p = platform()
  for (const name of ['A', 'B', 'C']) p.add('secrets', { name, value: 'before' })
  const file: SettingsFile = { settings: ['A', 'B'].map((name) => ({ kind: 'secrets', value: { name, value: 'env:NPM' } })) }
  const options = { whole: ['secrets'], env: { NPM: 'x' } }
  const asked: unknown[] = []
  const send: typeof p.send = (method, path, body, headers) => (path === '/check' && asked.push(body), p.send(method, path, body, headers))
  expect((await checkSettings(send, file, options)).filter((l) => l.what === 'delete').map((l) => l.name)).toEqual(['C'])
  expect(asked).toEqual([{ settings: [{ kind: 'secrets', id: 'secrets-1', value: { name: 'A' } }, { kind: 'secrets', id: 'secrets-2', value: { name: 'B' } }] }])
  expect(written(await writeSettings(p.send, file, options))).toEqual(['nothing secrets A', 'nothing secrets B', 'delete secrets C'])
  expect([...p.items.values()].map((i) => i.value)).toEqual([{ name: 'A', value: 'before' }, { name: 'B', value: 'before' }])
})

test('two whose names look the same in the file get a number, and only what can be made says what to add', async () => {
  const p = platform()
  for (const name of ['A b', 'A-b', 'A/b']) p.add('roles', { name, madeFrom: 'viewer' })
  p.add('sources', { name: 'Tickets' })
  const { settings } = await readSettings(p.send)
  expect(settings.map((s) => s.as)).toEqual(['roles.A-b', 'roles.A-b.2', 'roles.A-b.3', 'sources.Tickets'])
  expect(settings.at(-1)).toEqual({ kind: 'sources', as: 'sources.Tickets', value: { name: 'Tickets' } })
})

test('a name that the environment does not have, a kind that cannot be read, an owner who is not there: each is left with the reason, and nothing is sent for it', async () => {
  const p = platform()
  p.instead.push((method, path) => (method === 'GET' && path === '/roles' ? refusal(402, 'plan_needed') : null))
  const file: SettingsFile = { settings: [{ kind: 'secrets', value: { name: 'NPM', value: 'env:NPM' } }, role('a'), { kind: 'members', is: 'olivia@acme.test', value: { role: 'owner' } }] }
  expect(written(await writeSettings(p.send, file, { invite: true, env: {} }))).toEqual([
    'nothing members olivia@acme.test: is not there, and a token cannot make it: invite them',
    'nothing roles a: It says plan_needed. [402 plan_needed]',
    'create secrets NPM: NPM is not set in the environment',
  ])
  expect(p.writes()).toEqual([])
})

test('what the platform names itself is found by its value where it was made anew', async () => {
  const p = platform()
  p.add('keys', { account: { name: 'Bot' } }, { fingerprint: 'SHA256:new' })
  expect(written(await writeSettings(p.send, { settings: [{ kind: 'keys', is: 'SHA256:old', value: { account: { name: 'Bot' } } }] }))).toEqual(['nothing keys SHA256:old'])
  expect(p.writes()).toEqual([])
})

test('what changes is said with the names of the file, not with ids', async () => {
  const p = platform()
  const [a, b, other] = [1, 2, 3].map((n) => `01890000-0000-7000-8000-00000000000${n}`) as [string, string, string]
  p.add('roles', { name: 'a', madeFrom: 'viewer' }, {}, a)
  p.add('roles', { name: 'b', madeFrom: 'viewer' }, {}, b)
  p.add('rules', { name: 'A rule', when: [{ roles: [a, other] }] })
  const [, , line] = await writeSettings(p.send, { settings: [role('a'), role('b'), { kind: 'rules', value: { name: 'A rule', when: [{ roles: ['@roles.b'] }] } }] })
  expect(line!.changes).toEqual([`when: [{"roles":["@roles.a","${other}"]}] → [{"roles":["@roles.b"]}]`])
})

test('of a kind that the file holds whole nothing goes while one of its entries was left; else what points at something goes first', async () => {
  const p = platform()
  for (const of of ['roles', 'rules']) p.add(of, { name: `Old ${of}` })
  p.add('time-zone', { timeZone: 'UTC' }, {}, 'org')
  p.add('sources', { name: 'Tickets' })
  const whole = ['roles', 'rules', 'time-zone', 'sources']
  const left = [role('refused')]
  const lines = ['create roles refused: It says validation_failed. (name is taken) [400 validation_failed]', 'delete rules Old rules', 'delete roles Old roles: stays, because another one of its kind was left']
  expect(written(await writeSettings(p.send, { settings: left }, { whole }))).toEqual(lines)
  expect([...p.items.values()].map((i) => i.kind).sort()).toEqual(['roles', 'sources', 'time-zone'])
  p.add('rules', { name: 'Old rules' })
  expect(written(await checkSettings(p.send, { settings: [] }, { whole }))).toEqual(['delete rules Old rules', 'delete roles Old roles'])
  expect(written(await writeSettings(p.send, { settings: [] }, { whole }))).toEqual(['delete rules Old rules', 'delete roles Old roles'])
})

test('some kinds alone still find what they point at', async () => {
  const p = platform()
  const id = p.add('roles', { name: 'a', madeFrom: 'viewer' })
  const file: SettingsFile = { settings: [role('a', 'editor'), { kind: 'rules', value: { name: 'A rule', when: [{ roles: ['@roles.a'] }] } }] }
  expect(written(await writeSettings(p.send, file, { only: ['rules'] }))).toEqual(['create rules A rule'])
  expect([...p.items.values()].at(-1)!.value.when).toEqual([{ roles: [id] }])
  expect(p.items.get(`roles/${id}`)!.value.madeFrom).toBe('viewer')
})

const folders: string[] = []
afterEach(async () => {
  mock.restore()
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})
async function run(call: typeof fetch, args: string[], file?: SettingsFile, env: Record<string, string> = {}) {
  const said: string[] = []
  for (const name of ['log', 'error'] as const) spyOn(console, name).mockImplementation((text: string) => void said.push(text))
  let path: string | undefined
  if (file) {
    const folder = await mkdtemp(join(tmpdir(), 'settings-file-'))
    folders.push(folder)
    path = join(folder, 'acme.json')
    await writeFile(path, JSON.stringify(file))
  }
  const [command = '', ...rest] = args
  return { code: await main([command, ...(path ? [path] : []), ...rest], { ...ENV, ...env }, call), said: said.join('\n') }
}

test('on the command line: what it did in lines, 1 when something was left, and never a key', async () => {
  const p = platform()
  p.add('secrets', { name: 'OLD', value: 'before' })
  const file: SettingsFile = { settings: [role('a'), role('refused'), { kind: 'secrets', as: 's', value: { name: 'NPM', value: 'env:NPM' } }, { kind: 'secrets', as: 'o', value: { name: 'OLD', value: 'env:NPM' } }, { kind: 'members', is: 'ada@acme.test', value: { role: 'editor' } }] }
  const wrote = await run(p.call, ['write'], file, { NPM: 'a-very-secret-value' })
  expect(wrote).toEqual({
    code: 1,
    said: [
      '+ roles a\n    name: a\n    madeFrom: viewer',
      '+ roles refused\n    left: It says validation_failed. (name is taken) [400 validation_failed]',
      '+ secrets NPM\n    name: NPM\n    value: written',
      '= members ada@acme.test\n    left: is not there, and a token cannot make it: invite them',
    ].sort((a, b) => Number(a.startsWith('+')) - Number(b.startsWith('+'))).join('\n') + '\n2 new, 0 changed, 0 deleted, 1 as they are, 2 left\nOf 1 settings the key or value stays as it is, because it is never read back. --secrets writes it again.',
  })
  expect(p.items.get('secrets/secrets-1')!.value.value).toBe('before')
  expect([...p.items.values()].find((i) => i.value.name === 'NPM')!.value.value).toBe('a-very-secret-value')
  const again = await run(p.call, ['write', '--only', 'secrets', '--secrets'], file, { NPM: 'another-secret-value' })
  expect(again).toEqual({ code: 0, said: '~ secrets NPM\n    value: written\n~ secrets OLD\n    value: written\n0 new, 2 changed, 0 deleted, 0 as they are' })
  const read = await run(p.call, ['read', '--only', 'secrets'])
  expect([read.code, read.said.includes('secret-value'), read.said.endsWith('2 settings')]).toEqual([0, false, true])
  expect(await run(p.call, ['check', '--whole', 'secrets'], { settings: [] })).toEqual({ code: 0, said: '- secrets OLD\n- secrets NPM\n0 new, 0 changed, 2 deleted, 0 as they are. Nothing was changed.' })
})

test('it says what is missing, and what it does not know', async () => {
  const { call } = platform()
  await expect(main(['read'], {}, call)).rejects.toThrow('NEXGILE_URL, NEXGILE_ORG and NEXGILE_TOKEN')
  await expect(main(['write'], ENV, call)).rejects.toThrow('write <file>')
  await expect(main(['read', '--all'], ENV, call)).rejects.toThrow('--all is not known here')
  await expect(main(['read'], { ...ENV, NEXGILE_TOKEN: 'ngp_old' }, call)).rejects.toThrow('The kinds of settings: It says unauthenticated. [401 unauthenticated]')
  expect((await run(call, ['write'], { settings: [{ kind: 'moods', value: {} }] })).said).toContain('is no kind of setting that this platform knows')
})
