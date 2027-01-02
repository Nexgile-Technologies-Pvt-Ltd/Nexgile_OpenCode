/**
 * An installation for one organisation, whose company takes another sign-in service (#2215, docs/cloud/single-customer.md, "Another sign-in service"). Run by
 * `bun run test:platform`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { platformTestDb, type PlatformTestDb } from '../../../../test/helpers/platform-db.ts'
import { type IdentityConfig, testConfig } from '../../../config.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { isGivenTwice } from '../own-sign-in.ts'
import type { VerifiedIdentity } from '../provider.ts'
import { type FinishResult, IdentityStore } from '../store.ts'

const BEFORE = { issuer: 'https://login.before.example', clientId: 'nexgile' }
const NOW = { issuer: 'https://login.acme.example', clientId: 'nexgile' }
const LENA = 'lena.meier@acme.example'

let t: PlatformTestDb
let org: string
/** Who may make an account: everybody, or only who is invited. */
let letsIn: 'allow' | 'signup_closed' = 'allow'
const { logger, lines } = createCapturingLogger({ level: 'info' })

beforeAll(async () => {
  t = await platformTestDb()
  org = Bun.randomUUIDv7()
  await t.admin`insert into organizations (id, slug, name) values (${org}, 'acme', 'Acme')`
})
afterAll(() => t?.drop())
beforeEach(async () => {
  letsIn = 'allow'
  lines.length = 0
  await t.admin`delete from memberships`
  await t.admin`delete from users`
})

const config: IdentityConfig = testConfig().identity
const store = (own: { issuer: string; clientId: string } | null) =>
  new IdentityStore(t.db, { ...config, ...(own && { ownSignIn: own }) }, Date.now, logger, undefined, { decide: async () => letsIn })
/** The release before this one: it writes no service beside a number. */
const ofBefore = () => store(null)

const comes = (at: IdentityStore, subject: string, more: Partial<VerifiedIdentity> = {}): Promise<FinishResult> =>
  at.finishSignIn({
    identity: { provider: 'nexgile', subject, email: LENA, emailVerified: true, name: 'Lena Meier', organizationHint: null, authenticatedAt: null, ...more },
    ip: '203.0.113.9', userAgent: null, requestId: crypto.randomUUID(), previousTokenHash: null,
  })
const isMember = (userId: string) => t.admin`insert into memberships (org_id, user_id, role) values (${org}, ${userId}, 'editor')`
/** Comes, and is in the organisation. */
async function works(at: IdentityStore, subject: string, more: Partial<VerifiedIdentity> = {}): Promise<string> {
  const result = await comes(at, subject, more)
  if (result.kind !== 'ok') throw new Error(result.kind)
  await isMember(result.userId)
  return result.userId
}
const userIn = (result: FinishResult): string | null => (result.kind === 'ok' ? result.userId : null)
const addressOf = async (userId: string): Promise<string | null> => (await t.admin`select primary_email::text as email from users where id = ${userId}`)[0].email
const events = (event: string) => lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line.event === event)

describe('the company takes another sign-in service', () => {
  test('whoever has the same address there is the same person, and stays it', async () => {
    const lena = await works(store(BEFORE), 'before-4711')
    const first = await comes(store(NOW), 'now-0815')
    expect(first).toMatchObject({ kind: 'ok', userId: lena, created: false, linked: true })
    // from now on by the number, also with another address
    expect(await comes(store(NOW), 'now-0815', { email: 'lena.adler@acme.example' })).toMatchObject({ kind: 'ok', userId: lena, linked: false })
    expect(await addressOf(lena)).toBe('lena.adler@acme.example')
    // and back again, by the number of before
    expect(userIn(await comes(store(BEFORE), 'before-4711', { email: 'lena.adler@acme.example' }))).toBe(lena)
  })

  test('another client of the same service too: Microsoft Entra gives everybody another number for it', async () => {
    const lena = await works(store(BEFORE), 'of-the-first-client')
    expect(userIn(await comes(store({ ...BEFORE, clientId: 'nexgile-2' }), 'of-the-next-client'))).toBe(lena)
  })

  test('without this, nobody gets in', async () => {
    await works(ofBefore(), 'before-4711')
    expect((await comes(ofBefore(), 'now-0815')).kind).toBe('account_exists')
  })

  test('the first start of this version writes down from where the numbers are, so a change after it is seen', async () => {
    const lena = await works(ofBefore(), 'before-4711')
    await store(BEFORE).noteOwnSignIn()
    expect(events('own_sign_in')).toMatchObject([{ noted: 1, people_from_before: 0 }])
    // nothing more to write at the next start
    await store(BEFORE).noteOwnSignIn()
    expect(events('own_sign_in')).toHaveLength(1)
    await store(NOW).noteOwnSignIn()
    expect(events('own_sign_in')[1]).toMatchObject({ noted: 0, people_from_before: 1 })
    expect(userIn(await comes(store(NOW), 'now-0815'))).toBe(lena)
    await store(NOW).noteOwnSignIn()
    expect(events('own_sign_in')).toHaveLength(2)
  })

  test('two browsers of one person at the same moment are one person', async () => {
    const lena = await works(store(BEFORE), 'before-4711')
    const both = await Promise.all([comes(store(NOW), 'now-0815'), comes(store(NOW), 'now-0815')])
    expect(both.map(userIn)).toEqual([lena, lena])
    expect((await t.admin`select count(*)::int as n from user_identities where user_id = ${lena}`)[0].n).toBe(2)
  })

  test('an address that the new service does not call verified opens no account', async () => {
    await works(store(BEFORE), 'before-4711')
    expect((await comes(store(NOW), 'now-0815', { emailVerified: false })).kind).toBe('account_exists')
  })

  test('an address that the service of before did not call verified is nobody\'s', async () => {
    await works(store(BEFORE), 'before-4711', { emailVerified: false })
    expect((await comes(store(NOW), 'now-0815')).kind).toBe('account_exists')
  })

  test('whose account was disabled stays outside', async () => {
    const lena = await works(store(BEFORE), 'before-4711')
    await t.admin`update users set disabled_at = now() where id = ${lena}`
    expect(await comes(store(NOW), 'now-0815')).toMatchObject({ kind: 'user_disabled', userId: lena })
  })

  test('whoever was taken out of the organisation has left: a new colleague with the address is somebody else', async () => {
    const left = userIn(await comes(store(BEFORE), 'before-4711'))!
    await works(store(BEFORE), 'before-4712', { email: 'max@acme.example' })
    const next = await comes(store(NOW), 'now-0815')
    expect(next).toMatchObject({ kind: 'ok', created: true, addressFrom: left })
    expect([await addressOf(left), await addressOf(userIn(next)!)]).toEqual([null, LENA])
  })
})

describe('a number that another service gives by chance', () => {
  test.each(['12', 'l.meier'])('%s is the one of somebody else: nobody comes into their account', async (subject) => {
    const max = await works(store(BEFORE), subject, { email: 'max@acme.example', name: 'Max' })
    const lena = await works(store(NOW), subject)
    expect(lena).not.toBe(max)
    expect(await addressOf(max)).toBe('max@acme.example')
    // Max has another number there, and is found by his address
    expect(userIn(await comes(store(NOW), '77', { email: 'max@acme.example', name: 'Max' }))).toBe(max)
    expect(userIn(await comes(store(NOW), subject))).toBe(lena)
  })

  test('with the same address it is the same person', async () => {
    const lena = await works(store(BEFORE), '12')
    expect(userIn(await comes(store(NOW), '12'))).toBe(lena)
  })

  test('a long one at random is the same person also with another address: the service has another name', async () => {
    const subject = '5f0c2a51-7d44-4c0e-9a51-3c1d0b6a7e10'
    const lena = await works(store(BEFORE), subject)
    expect(userIn(await comes(store(NOW), subject, { email: 'lena.adler@acme.example' }))).toBe(lena)
  })

  test.each([['12', true], ['lena@acme.example', true], ['maximilian.mustermann', true], ['5f0c2a51-7d44-4c0e-9a51-3c1d0b6a7e10', false], ['00u1a2b3c4d5e6f7g8h9', false], ['auth0|5f7c8ec7c33c6c004bbafe82', false]])('%s can be given twice: %p', (subject, twice) => {
    expect(isGivenTwice(subject)).toBe(twice)
  })
})

describe('the same service, and the address of somebody who has left', () => {
  test('goes to the new colleague, who gets an account of their own', async () => {
    const before = await works(store(NOW), 'now-0815')
    const next = await comes(store(NOW), 'now-0816')
    expect(next).toMatchObject({ kind: 'ok', created: true, addressFrom: before })
    expect([await addressOf(before), await addressOf(userIn(next)!)]).toEqual([null, LENA])
    // the one before is still known by the number
    expect(userIn(await comes(store(NOW), 'now-0815', { email: 'lena.before@acme.example' }))).toBe(before)
  })

  test('stays where it is when the new colleague is not let in', async () => {
    const before = await works(store(NOW), 'now-0815')
    letsIn = 'signup_closed'
    expect((await comes(store(NOW), 'now-0816')).kind).toBe('signup_closed')
    expect(await addressOf(before)).toBe(LENA)
  })

  test('goes to somebody who is here already and has it now', async () => {
    const before = await works(store(NOW), 'now-0815')
    const max = await works(store(NOW), 'now-0816', { email: 'max@acme.example' })
    expect(await comes(store(NOW), 'now-0816')).toMatchObject({ kind: 'ok', userId: max, addressFrom: before })
    expect([await addressOf(before), await addressOf(max)]).toEqual([null, LENA])
  })

  test('of an account from before the numbers were written down nobody can say it: it stays as it was, and the log says whose it is', async () => {
    const before = await works(ofBefore(), 'now-0815')
    await store(NOW).noteOwnSignIn()
    lines.length = 0
    expect((await comes(store(NOW), 'now-0816')).kind).toBe('account_exists')
    expect(events('sign_in_number_unknown')).toMatchObject([{ user_id: before }])
    expect(lines.join('')).not.toContain(LENA)
    // once they were here again it is known
    await comes(store(NOW), 'now-0815')
    expect(await comes(store(NOW), 'now-0816')).toMatchObject({ kind: 'ok', addressFrom: before })
  })
})

test('the account server of the product finds no account by its address, as before', async () => {
  const lena = await works(ofBefore(), '12')
  expect((await comes(ofBefore(), '13')).kind).toBe('account_exists')
  expect((await t.admin`select issued_by from user_identities where user_id = ${lena}`)[0].issued_by).toBeNull()
})
