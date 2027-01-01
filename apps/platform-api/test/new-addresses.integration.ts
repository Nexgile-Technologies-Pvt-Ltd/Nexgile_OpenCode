/**
 * Everybody in the company of an installation for one customer gets another email address on one day (#2215, src/modules/installation/new-addresses.ts,
 * docs/cloud/single-customer.md): `installation addresses` as whoever runs the installation gives it, and then the same people come, also through another
 * sign-in service. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runAdmin } from '../src/admin/cli.ts'
import { type IdentityConfig, testConfig } from '../src/config.ts'
import type { VerifiedIdentity } from '../src/modules/identity/provider.ts'
import { type FinishResult, IdentityStore } from '../src/modules/identity/store.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { guestInvitationRows } from './helpers/guests.ts'
import { platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'

const BEFORE = { issuer: 'https://login.before.example', clientId: 'nexgile' }
const NOW = { issuer: 'https://login.acme.example', clientId: 'nexgile' }
const was = (name: string) => `${name}@before.example`
const is = (name: string) => `${name}.meier@acme.example`

let t: PlatformTestDb
let org: string
let folder: string
beforeAll(async () => {
  t = await platformTestDb()
  org = Bun.randomUUIDv7()
  folder = mkdtempSync(join(tmpdir(), 'addresses-'))
  await t.admin`insert into organizations (id, slug, name) values (${org}, 'acme', 'Acme')`
})
afterAll(async () => {
  await t?.drop()
  if (folder) rmSync(folder, { recursive: true })
})
beforeEach(async () => {
  await t.admin`delete from invitations`
  await t.admin`delete from memberships`
  await t.admin`delete from users`
})

const config: IdentityConfig = testConfig().identity
const store = (own: { issuer: string; clientId: string }) => new IdentityStore(t.db, { ...config, ownSignIn: own }, Date.now, createCapturingLogger({ level: 'info' }).logger, undefined, { decide: async () => 'allow' })
const comes = (at: IdentityStore, subject: string, email: string, more: Partial<VerifiedIdentity> = {}): Promise<FinishResult> =>
  at.finishSignIn({
    identity: { provider: 'nexgile', subject, email, emailVerified: true, name: 'Mia Meier', organizationHint: null, authenticatedAt: null, ...more },
    ip: '203.0.113.9', userAgent: null, requestId: crypto.randomUUID(), previousTokenHash: null,
  })
/** Comes through the service of before, and is in the organisation. */
async function works(name: string, more: Partial<VerifiedIdentity> = {}): Promise<string> {
  const result = await comes(store(BEFORE), `before-${name}`, was(name), more)
  if (result.kind !== 'ok') throw new Error(result.kind)
  await t.admin`insert into memberships (org_id, user_id, role) values (${org}, ${result.userId}, 'editor')`
  return result.userId
}
async function command(args: string[], input = '', singleOrg = true): Promise<{ code: number; out: string[]; err: string[] }> {
  const [out, err]: [string[], string[]] = [[], []]
  const code = await runAdmin(['installation', 'addresses', ...args, '--operator', 'olga@acme.example'], {}, {
    db: t.db, config: { ...testConfig(), singleOrg }, io: { out: (line) => out.push(line), err: (line) => err.push(line) }, input: async () => input,
  })
  return { code, out, err }
}
const list = (...names: string[]) => `before,now\n${names.map((name) => `${was(name)},${is(name)}\n`).join('')}`
const addressOf = async (id: string): Promise<[string | null, boolean]> => {
  const [row] = await t.admin`select primary_email::text as email, email_verified from users where id = ${id}`
  return [row.email, row.email_verified]
}
interface Noted { actor_type: string; actor_id: string; target_id: string; details: { people: string[]; total: number; invitations: number } }
const noted = async (): Promise<Noted[]> => Array.from(await t.admin<Noted[]>`select actor_type, actor_id, target_id, details from audit_events where org_id = ${org} and action = 'installation.addresses_changed' order by occurred_at, id`)
const invite = (email: string, { by, days = 7 }: { by: string; days?: number }) => t.admin`
  insert into invitations (id, org_id, email, role, token_hash, invited_by, created_at, expires_at)
  values (${Bun.randomUUIDv7()}, ${org}, ${email}, 'editor', ${Buffer.from(crypto.getRandomValues(new Uint8Array(32)))}, ${by}, now() - interval '8 days', now() + make_interval(days => ${days}))`

test('a look says what would become of the list. With --sure the accounts have their new addresses, and another sign-in service finds them by these', async () => {
  const [mia, ben, eva] = [await works('mia'), await works('ben'), await works('eva')]
  await invite(was('kim'), { by: mia })
  const file = join(folder, 'list.csv')
  writeFileSync(file, list('mia', 'ben', 'kim', 'zoe'))
  expect(await command([file])).toEqual({
    code: 0,
    err: [],
    out: ['2 accounts would get their new addresses.', '1 open invitation would be for the new address.', '2 people of the list have no account here.', 'Nothing was changed. To change it, give the same command with --sure.'],
  })
  expect([await addressOf(mia), await noted()]).toEqual([[was('mia'), true], []])

  expect(await command([file, '--sure'])).toEqual({ code: 0, err: [], out: ['2 accounts have their new addresses now.', '1 open invitation is for the new address now.', '2 people of the list have no account here.'] })
  expect([await addressOf(mia), await addressOf(ben), await addressOf(eva)]).toEqual([[is('mia'), true], [is('ben'), true], [was('eva'), true]])
  expect((await t.admin`select email::text as email from invitations`).map(({ email }: { email: string }) => email)).toEqual([is('kim')])
  const entries = await noted()
  expect(entries).toEqual([{ actor_type: 'operator', actor_id: 'olga@acme.example', target_id: org, details: { people: expect.arrayContaining([mia, ben]), total: 2, invitations: 1 } }])
  expect(JSON.stringify(entries[0]!.details)).not.toContain('@')

  // the other service, with the new addresses: they are who they were. Eva did not stand in the list
  expect(await comes(store(NOW), 'now-mia', is('mia'))).toMatchObject({ kind: 'ok', userId: mia, created: false, linked: true })
  expect(await comes(store(NOW), 'now-ben', is('ben'))).toMatchObject({ kind: 'ok', userId: ben, created: false })
  const other = await comes(store(NOW), 'now-eva', is('eva'))
  expect(other).toMatchObject({ kind: 'ok', created: true })
  // too late for her: nobody is joined with somebody else
  expect(await command(['-', '--sure'], list('mia', 'eva'))).toEqual({
    code: 1,
    out: ['No account was changed.', '1 person has the new address already.'],
    err: [`Line 3, ${was('eva')}, stays as it is: another account here has the new address already. It can be the same person, who came with it before this list was given: they stay two.`],
  })
  expect(await addressOf(eva)).toEqual([was('eva'), true])
  expect(await noted()).toHaveLength(1)
})

test('with the same service nobody needs the list: whoever signs in has their new address', async () => {
  const mia = await works('mia')
  expect(await comes(store(BEFORE), 'before-mia', is('mia'))).toMatchObject({ kind: 'ok', userId: mia })
  expect(await addressOf(mia)).toEqual([is('mia'), true])
})

test('two change their addresses with each other, and a row of them moves up. One who stays as they are keeps those behind them from theirs', async () => {
  const [ann, bob, cat, dan, eli] = [await works('ann'), await works('bob'), await works('cat'), await works('dan'), await works('eli')]
  const text = `${was('ann')};${was('bob')}\n${was('bob').toUpperCase()};${was('ann')}\n${was('cat')};${was('dan')}\n${was('dan')};${was('eli')}\n`
  expect(await command(['-', '--sure'], text)).toMatchObject({ code: 1, out: ['2 accounts have their new addresses now.'], err: [expect.stringContaining('Line 3, '), expect.stringContaining('Line 4, ')] })
  expect(await Promise.all([ann, bob, cat, dan, eli].map(async (id) => (await addressOf(id))[0]))).toEqual([was('bob'), was('ann'), was('cat'), was('dan'), was('eli')])
  expect(await command(['-', '--sure'], `${text.split('\n').slice(2).join('\n')}${was('eli')};${is('eli')}`)).toMatchObject({ code: 0, out: ['3 accounts have their new addresses now.'] })
  expect(await Promise.all([cat, dan, eli].map(async (id) => (await addressOf(id))[0]))).toEqual([was('dan'), was('eli'), is('eli')])
})

test('a closed account gets nothing and keeps what it has, an address that nobody has proved stays one, and a deleted account has none', async () => {
  const [closed, closedNow, kim, said, gone] = [await works('mia'), await works('kim-now'), await works('kim'), await works('ben', { emailVerified: false }), await works('zoe')]
  await t.admin`update users set disabled_at = now() where id = ${closed}`
  await t.admin`update users set disabled_at = now(), primary_email = ${is('kim')} where id = ${closedNow}`
  await t.admin`update users set deleted_at = now() where id = ${gone}`
  expect(await command(['-', '--sure'], list('mia', 'kim', 'ben', 'zoe'))).toMatchObject({ code: 1, out: ['1 account has the new address now.', '2 people of the list have no account here.'], err: [expect.stringContaining(`Line 3, ${was('kim')}, stays`)] })
  expect([await addressOf(closed), await addressOf(kim), await addressOf(said)]).toEqual([[was('mia'), true], [was('kim'), true], [is('ben'), false]])
  // what nobody proved opens no account at the new service
  expect((await comes(store(NOW), 'now-ben', is('ben'))).kind).toBe('account_exists')
})

test('an invitation that is over stays as it is, and so does one beside which the new address was invited too', async () => {
  const mia = await works('mia')
  await invite(was('kim'), { by: mia, days: -1 })
  await invite(was('ron'), { by: mia })
  await invite(is('ron'), { by: mia })
  expect(await command(['-', '--sure'], list('kim', 'ron'))).toMatchObject({ code: 0, out: ['No account was changed.', '2 people of the list have no account here.'] })
  expect((await t.admin`select email::text as email from invitations order by email`).map(({ email }: { email: string }) => email)).toEqual([was('kim'), was('ron'), is('ron')].toSorted())
  expect((await noted()).filter(({ details }) => details.total === 0)).toEqual([])
})

test('more people than one entry of the audit log holds', async () => {
  await t.admin`insert into users (id, primary_email, email_verified) select gen_random_uuid(), 'p' || n || '@before.example', true from generate_series(1, 2050) n`
  const before = (await noted()).length
  const began = performance.now()
  expect(await command(['-', '--sure'], Array.from({ length: 2050 }, (_, i) => `p${i}@before.example,p${i}@acme.example`).join('\n'))).toMatchObject({ code: 0, out: ['2049 accounts have their new addresses now.', '1 person of the list has no account here.'] })
  expect(performance.now() - began).toBeLessThan(20_000)
  const entries = (await noted()).slice(before)
  expect(entries.map(({ details }) => details.people.length)).toEqual([...Array.from({ length: 20 }, () => 100), 49])
  expect(new Set(entries.flatMap(({ details }) => details.people)).size).toBe(2049)
})

test('what is not said clearly changes nothing: no list, one that says two things, the hosted product', async () => {
  const mia = await works('mia')
  expect(await command([])).toMatchObject({ code: 2, err: ['admin: installation addresses needs one list: the name of a file, or - for the standard input', expect.stringContaining('installation addresses <list>|-')] })
  expect(await command(['-', '--force'])).toMatchObject({ code: 2, err: ['admin: unknown option "--force"', expect.anything()] })
  expect(await command([join(folder, 'other.csv'), '--sure'])).toMatchObject({ code: 1, out: [], err: [expect.stringMatching(/other\.csv cannot be read: ENOENT.*; nothing was changed$/)] })
  expect(await command(['-', '--sure'], `${list('mia')}${was('ben')},${is('mia')}`)).toMatchObject({ code: 1, out: [], err: [`admin: the list cannot be used: line 2 and line 3 give two people the same address, ${is('mia')}; nothing was changed`] })
  expect(await command(['-', '--sure'], list('mia'), false)).toMatchObject({ code: 1, out: [], err: ['admin: only an installation for one customer takes a list of addresses (PLATFORM_SINGLE_ORG=1); nothing was changed'] })
  expect(await addressOf(mia)).toEqual([was('mia'), true])
})

// the last one: a project keeps its people
test('an invitation of a guest to a project is for the new address too, and its link stays the same', async () => {
  const mia = await works('mia')
  const projects = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  for (const [n, id] of projects.entries()) {
    await t.admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${id}, ${org}, ${`GUEST${n}`}, ${`Guests ${n}`}, 'private', ${mia})`
      await tx`insert into spec_project_members (project_id, org_id, user_id, role) values (${id}, ${org}, ${mia}, 'owner')`
    })
  }
  const guest = (projectId: string, email: string) => guestInvitationRows(t.admin, { orgId: org, projectId, email, by: mia, now: Date.now() })
  // the same person was invited into both, and into the second one with both addresses
  const [first] = [await guest(projects[0]!, was('kim')), await guest(projects[1]!, was('kim')), await guest(projects[1]!, is('kim'))]
  const hash = async () => (await t.admin`select token_hash from guest_invitations where id = ${first.invitationId}`)[0].token_hash
  const link = await hash()
  expect(await command(['-', '--sure'], list('kim'))).toMatchObject({ code: 0, out: ['No account was changed.', '1 open invitation is for the new address now.', '1 person of the list has no account here.'] })
  expect(Array.from(await t.admin`select email::text as email, project_id from guest_invitations order by project_id, email::text collate "C"`)).toEqual([{ email: is('kim'), project_id: projects[0]! }, { email: is('kim'), project_id: projects[1]! }, { email: was('kim'), project_id: projects[1]! }])
  expect(await hash()).toEqual(link)
})
