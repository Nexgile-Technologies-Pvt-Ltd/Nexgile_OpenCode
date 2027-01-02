/**
 * Everybody in the company gets another email address on one day, alone or together with another sign-in service (docs/agents/change-sign-in.md, #2215):
 * `people addresses` with the real settings and a list, and then the same people come.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { giveRole, listAreaEvents, listPeopleFor } from '@nexgile/agent-runtime/store'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import { startFakeSignIn, type FakeSignIn } from '../../../../infra/dev/fake-sign-in.ts'
import { peopleCommand, readPeopleCommand } from '../people-command.ts'
import type { Program } from '../program.ts'
import { TestBrowser } from './browser.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const NAMES = ['mia', 'ben', 'eva', 'kim', 'ron']
const was = (name: string) => `${name}@before.test`
const is = (name: string) => `${name}.example@now.test`

let proxy: ReturnType<typeof Bun.serve>
let address: string
let before: FakeSignIn
let now: FakeSignIn
let t: TestInstallation
let clock: ManualClock
let program: Program | undefined
let folder: string
/** The address that the service of before says of these people. */
const said = new Map<string, string>()

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'addresses-'))
  const users = (number: string, email: (name: string) => string) => NAMES.map((name) => ({ sub: `${number}-${name}`, email: email(name), name: `${name} Example` }))
  before = await startFakeSignIn({ clientId: 'agents', clientSecret: 'hidden-word', license: null, users: users('before', was) })
  now = await startFakeSignIn({ clientId: 'agents', clientSecret: 'hidden-word', license: null, users: users('now', is) })
  clock = new ManualClock(new Date())
  for (const service of [before, now]) {
    service.tamperIdTokens((made) => {
      const iat = Math.floor(clock.now().getTime() / 1000)
      return { ...made, iat, exp: iat + 300, groups: [], ...(said.has(String(made.sub)) && { email: said.get(String(made.sub)) }) }
    })
  }
  proxy = Bun.serve({
    port: 0,
    hostname: 'localhost',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      return fetch(`${program!.url}${pathname}${search}`, { method: request.method, headers: request.headers, body: await request.arrayBuffer().then((body) => (body.byteLength ? body : undefined)), redirect: 'manual', decompress: false })
    },
  })
  address = `http://localhost:${proxy.port}/agents`
  t = await createInstallation((text) => text.replace('https://tools.example.com/agents', address))
})
afterAll(async () => {
  await t?.drop()
  await proxy?.stop(true)
  await before?.close()
  await now?.close()
  if (folder) rmSync(folder, { recursive: true })
})

/** The settings with this sign-in service, in which Ben and Kim have a role by these addresses. */
const settings = (service: FakeSignIn, holders: string[], more = '') => t.settings((text) => text
  .replace('issuer: https://sign-in.example.com', `issuer: ${service.issuer}${more}`)
  .replace('    roles:\n', `    roles:\n      reviewer: { people: [${holders.join(', ')}] }\n`))
async function start(...given: Parameters<typeof settings>): Promise<Program> {
  await program?.stop()
  program = undefined
  program = await t.start({ clock, fetch, parts: () => [] }, settings(...given))
  return program
}
async function signIn(service: FakeSignIn, name: string): Promise<{ id: string; email: string; roles: string[] }> {
  const browser = new TestBrowser({}, () => clock.now().getTime())
  const picked = (url: string) => url.startsWith(`${service.issuer}/authorize`)
  const { url } = await browser.open(`${address}/sign-in`, picked)
  await browser.open(picked(url) ? `${url}&login_hint=${encodeURIComponent(service === before ? was(name) : is(name))}` : url)
  const body = (await (await browser.send(`${address}/api/v1/me`)).json()) as { id: string; email: string; areas: Array<{ id: string; roles: string[] }> }
  return { id: body.id, email: body.email, roles: body.areas.find(({ id }) => id === 'finance')?.roles.toSorted() ?? [] }
}
async function command(args: string[], own = settings(before, HOLDERS), input = ''): Promise<{ code: number; out: string[]; err: string[] }> {
  const [out, err]: [string[], string[]] = [[], []]
  const read = readPeopleCommand(['addresses', ...args, '--by', 'Ada'])
  const code = await peopleCommand(read!, own, { out: (text) => out.push(text), err: (text) => err.push(text) }, t.env, async () => input)
  return { code, out, err }
}
const HOLDERS = [was('ben'), 'KIM@before.test']
const list = (...names: string[]) => `before;now\r\n${names.map((name) => `${was(name)};${is(name)}\r\n`).join('')}`
const ids: Record<string, string> = {}
const rows = async (): Promise<Record<string, string>> => Object.fromEntries((await t.owner`select name, email from people where issuer = ${before.issuer}`).map(({ name, email }: { name: string; email: string }) => [name.split(' ')[0], email]))

test('a look at the list says what would become of each line and where the settings still name an address of before, and changes nothing', async () => {
  await start(before, HOLDERS)
  for (const name of NAMES) ids[name] = (await signIn(before, name)).id
  for (const name of ['mia', 'eva']) await program!.runtime.store.inArea('finance', (tx) => giveRole(tx, { personId: ids[name]!, role: 'auditor', by: 'test', at: clock.now() }))
  const file = join(folder, 'list.csv')
  writeFileSync(file, `${list('mia', 'ben', 'eva', 'kim')}zoe@before.test;zoe@now.test\r\n`)
  expect(await command([file])).toEqual({
    code: 0,
    err: [],
    out: [
      '4 people would get their new addresses.',
      '1 person of the list is not known here.',
      'These settings still name an address of before. Write the new one there too: whoever has a role by their address loses it else with the next sign-in.',
      `    areas.finance.roles.reviewer.people: ${was('ben')}`,
      '    areas.finance.roles.reviewer.people: KIM@before.test',
      'Nothing was changed. To change it, give the same command with --sure.',
    ],
  })
  expect(await rows()).toEqual(Object.fromEntries(NAMES.map((name) => [name, was(name)])))
})

test('a list that is not there, or that says two things, changes nobody', async () => {
  expect(await command([join(folder, 'other.csv'), '--sure'])).toMatchObject({ code: 1, out: [], err: [expect.stringContaining('other.csv cannot be read: ENOENT')] })
  writeFileSync(join(folder, 'windows.csv'), Buffer.from(list('mia').replace('before;', 'früher;'), 'latin1'))
  expect(await command([join(folder, 'windows.csv'), '--sure'])).toMatchObject({ code: 1, err: [expect.stringContaining('it is no text in UTF-8. Nothing was changed.')] })
  expect(await command(['-', '--sure'], undefined, `${list('mia')}${was('ben')};${is('mia')}`)).toEqual({ code: 1, out: [], err: [`The list cannot be used: line 2 and line 3 give two people the same address, ${is('mia')}. Nothing was changed.`] })
  expect(Object.values(await rows())).toEqual(NAMES.map(was))
})

test('with --sure they have their new addresses, while the program works, and the record of each area where they have a role says by whom', async () => {
  const both = [...HOLDERS, is('ben'), is('kim')]
  // it comes on the standard input, and the settings have the new addresses already, beside those of before
  expect(await command(['-', '--sure'], settings(before, both), list('mia', 'ben', 'eva', 'kim'))).toMatchObject({ code: 0, err: [], out: ['4 people have their new addresses now.', expect.stringContaining('These settings still name'), expect.anything(), expect.anything()] })
  expect(await rows()).toEqual({ mia: is('mia'), ben: is('ben'), eva: is('eva'), kim: is('kim'), ron: was('ron') })
  const noted = await program!.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['people.addresses_changed'], limit: 10 }))
  expect(noted.map(({ details, actor }) => ({ details, actor }))).toEqual([{ actor: { kind: 'system' }, details: { people: ['mia', 'ben', 'eva', 'kim'].map((name) => ids[name]!), by: 'Ada' } }])
  expect(JSON.stringify(noted)).not.toContain('@')
  // whoever is asked by their address is found by the new one
  expect((await program!.runtime.store.inArea('finance', (tx) => listPeopleFor(tx, { roles: [], people: [is('mia'), was('mia')] }))).map(({ id, email }) => [id, email])).toEqual([[ids.mia!, is('mia')]])
  // a second time nothing is left to do
  expect(await command(['-', '--sure'], settings(before, [is('ben')]), list('mia', 'ben', 'eva', 'kim'))).toEqual({ code: 0, err: [], out: ['No address was changed.', '4 people have the new address already.'] })
})

test('the sign-in service of before says its address once more: it has the last word, and the list can be given again', async () => {
  expect(await signIn(before, 'mia')).toMatchObject({ id: ids.mia, email: was('mia'), roles: ['auditor'] })
  expect(await command(['-', '--sure'], undefined, list('mia', 'eva'))).toMatchObject({ code: 0, out: ['1 person has the new address now.', '1 person has the new address already.'] })
  said.set('before-mia', is('mia'))
  expect(await signIn(before, 'mia')).toMatchObject({ id: ids.mia, email: is('mia'), roles: ['auditor'] })
})

test('with another sign-in service on the same day: whoever stood in the list is the same person with all their roles, and whoever did not is somebody new', async () => {
  const until = new Date(clock.now().getTime() + 60 * 86_400_000).toISOString().slice(0, 10)
  await start(now, [is('ben'), is('kim')], `\n  formerly:\n    - { issuer: "${before.issuer}", people: address, until: ${until} }`)
  expect(await signIn(now, 'mia')).toEqual({ id: ids.mia!, email: is('mia'), roles: ['auditor'] })
  expect(await signIn(now, 'eva')).toEqual({ id: ids.eva!, email: is('eva'), roles: ['auditor'] })
  expect(await signIn(now, 'ben')).toEqual({ id: ids.ben!, email: is('ben'), roles: ['reviewer'] })
  expect(await signIn(now, 'kim')).toEqual({ id: ids.kim!, email: is('kim'), roles: ['reviewer'] })
  const ron = await signIn(now, 'ron')
  expect(ron).toMatchObject({ email: is('ron'), roles: [] })
  expect(ron.id).not.toBe(ids.ron)
  // too late for Ron: the list joins no two people
  expect(await command(['-', '--sure'], settings(now, [is('ben')]), list('ron', 'mia'))).toEqual({
    code: 1,
    out: ['No address was changed.', '1 person has the new address already.'],
    err: [`Line 2, ${was('ron')}, stays as it is: somebody else here has the new address already. It can be the same person, who came with it before this list was given: they stay two.`],
  })
})
