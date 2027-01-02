/**
 * Somebody signs in, or changes their name, while something large that names them is still being written: an import of thousands of items, say. The lines
 * of such a write hold the account (`references users`) until it is done. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { platformTestDb, type PlatformTestDb } from '../../../../test/helpers/platform-db.ts'
import { type IdentityConfig, testConfig } from '../../../config.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import type { VerifiedIdentity } from '../provider.ts'
import { type FinishResult, IdentityStore } from '../store.ts'

const EMAIL = 'lena.meier@acme.test'
/** Far more than a sign-in takes, and far less than the time a statement gets. */
const SOON_MS = 3_000

let t: PlatformTestDb
let store: IdentityStore
let org: string

beforeAll(async () => {
  t = await platformTestDb()
  org = Bun.randomUUIDv7()
  await t.admin`insert into organizations (id, slug, name) values (${org}, 'acme', 'Acme')`
  const config: IdentityConfig = testConfig().identity
  store = new IdentityStore(t.db, config, Date.now, createCapturingLogger({ level: 'info' }).logger, undefined, { decide: async () => 'allow' })
})
afterAll(() => t?.drop())

const comes = (more: Partial<VerifiedIdentity> = {}): Promise<FinishResult> =>
  store.finishSignIn({
    linkVerifiedEmail: true,
    identity: { provider: 'nexgile', subject: 'lena', email: EMAIL, emailVerified: true, name: 'Lena Meier', organizationHint: null, authenticatedAt: null, ...more },
    ip: '203.0.113.9', userAgent: null, requestId: crypto.randomUUID(), previousTokenHash: null,
  })

/** What `act` gives while a write that names the person is open, and how long it took. */
async function whileWriting<T>(userId: string, act: () => Promise<T>): Promise<{ result: T | 'waits'; ms: number }> {
  const written = Promise.withResolvers<void>()
  const mayEnd = Promise.withResolvers<void>()
  const write = t.admin.begin(async (tx) => {
    await tx`insert into memberships (org_id, user_id, role) values (${org}, ${userId}, 'editor') on conflict (org_id, user_id) do nothing`
    await tx`select 1 from users where id = ${userId} for key share`
    written.resolve()
    await mayEnd.promise
  })
  await written.promise
  const from = performance.now()
  const acted = act()
  try {
    const result = await Promise.race([acted, Bun.sleep(SOON_MS).then(() => 'waits' as const)])
    return { result, ms: performance.now() - from }
  } finally {
    mayEnd.resolve()
    await write
    await acted.catch(() => undefined)
  }
}

test('who signs in, or changes their name, does not wait for a large write that names them', async () => {
  const first = await comes()
  if (first.kind !== 'ok') throw new Error(first.kind)
  const userId = first.userId

  const again = await whileWriting(userId, () => comes({ name: 'Lena Brandt' }))
  expect(again.result).toMatchObject({ kind: 'ok', userId })
  const renamed = await whileWriting(userId, () => store.updateProfile(userId, { displayName: 'Lena Vogel' }, { ip: '203.0.113.9', userAgent: null, requestId: crypto.randomUUID() }))
  expect(renamed.result).toMatchObject({ displayName: 'Lena Vogel' })
})

test('whoever comes from a second provider while that goes on is joined with their account at once', async () => {
  const first = await comes()
  if (first.kind !== 'ok') throw new Error(first.kind)
  const other = await whileWriting(first.userId, () => comes({ provider: 'email', subject: EMAIL }))
  expect(other.result).toMatchObject({ kind: 'ok', userId: first.userId })
})

test('two that change the name at the same moment still come one after the other', async () => {
  const first = await comes()
  if (first.kind !== 'ok') throw new Error(first.kind)
  const ctx = { ip: '203.0.113.9', userAgent: null, requestId: crypto.randomUUID() }
  const names = ['Lena A', 'Lena B', 'Lena C', 'Lena D']
  await Promise.all(names.map((displayName) => store.updateProfile(first.userId, { displayName }, ctx)))
  const jobs = await t.admin<{ payload: Record<string, unknown> }[]>`select payload from jobs where kind = 'identity.renamed'`
  const last = (await t.admin`select display_name as name from users where id = ${first.userId}`)[0].name as string
  // each name that was there for a moment is what exactly one later change replaced; a change writes the new name twice, now and a minute later
  const was = jobs.map(({ payload }) => String(payload.was))
  for (const name of names) expect(was.filter((one) => one === name)).toHaveLength(name === last ? 0 : 2)
})
