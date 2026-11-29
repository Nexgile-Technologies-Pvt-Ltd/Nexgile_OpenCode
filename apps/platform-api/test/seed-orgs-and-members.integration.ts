/**
 * The `orgs-and-members` development seed (PLT-04 step 10, infra/dev/seed/orgs-and-members.ts) against a test
 * database: each seeded person, signed in through the development identity (subject `dev|<email>`), is the same
 * person and has the role of step 10 in `GET /api/v1/me` memberships; running the seed again adds no rows; it is
 * skipped on a database without the `memberships` table. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { ACME_DEV, ACME_ROLES, orgsAndMembers } from '../../../infra/dev/seed/orgs-and-members.ts'
import type { SeedContext } from '../../../infra/dev/seed/types.ts'
import { orgsWorld, type OrgsWorld } from './helpers/two-orgs.ts'

const REPO_ROOT = resolve(import.meta.dir, '../../..')

let w: OrgsWorld
beforeAll(async () => {
  w = await orgsWorld()
})
afterAll(async () => {
  await w?.close()
})

function seedContext(databaseUrl: string, lines: string[]): SeedContext {
  return {
    databaseUrl,
    apiUrl: 'http://localhost:8080',
    runnerUrl: 'http://localhost:8090',
    runnerToken: 'unused',
    dataDir: resolve(REPO_ROOT, 'infra/.data'),
    repoRoot: REPO_ROOT,
    env: {},
    llm: 'fake',
    github: 'fake',
    log: (msg) => void lines.push(msg),
  }
}

async function counts() {
  const [row] = (await w.t.admin`
    select (select count(*)::int from users) as users, (select count(*)::int from user_identities) as identities,
           (select count(*)::int from organizations) as orgs, (select count(*)::int from memberships) as memberships,
           (select count(*)::int from org_slugs) as slugs`) as Array<Record<string, number>>
  return row as Record<string, number>
}

describe('orgs-and-members seed', () => {
  // its registration in infra/dev/seed/index.ts is checked by scripts/cloud-dev/__tests__/seeds.test.ts
  test('has its reserved name', () => {
    expect(orgsAndMembers.name).toBe('orgs-and-members')
  })

  test('is skipped on a database without the memberships table', async () => {
    const empty = await createTestDatabase({ report: false, migrate: false })
    try {
      expect(await orgsAndMembers.ready(seedContext(empty.url, []))).toEqual({ skip: 'memberships table missing (run bun run db:migrate)' })
    } finally {
      await empty.drop()
    }
    expect(await orgsAndMembers.ready(seedContext('', []))).toEqual({ skip: 'DATABASE_URL is not set' })
  })

  test('creates Acme Dev with a member of every role; each person signs in as that member; a second run adds nothing', async () => {
    const lines: string[] = []
    const ctx = seedContext(w.t.url, lines)
    expect(await orgsAndMembers.ready(ctx)).toBe(true)
    const before = await counts()
    await orgsAndMembers.run(ctx)
    const after = await counts()
    expect(after.users - (before.users as number)).toBe(5)
    expect(after.identities - (before.identities as number)).toBe(5)
    expect(after.orgs - (before.orgs as number)).toBe(1)
    expect(after.memberships - (before.memberships as number)).toBe(5)
    expect(lines.join('\n')).toContain('added 5 people, 5 identities, 1 organisation, 5 memberships')

    const [org] = (await w.t.admin`select o.id, o.name, o.created_by from organizations o join org_slugs s on s.org_id = o.id where s.slug = ${ACME_DEV.slug}`) as Array<{
      id: string
      name: string
      created_by: string
    }>
    expect(org?.name).toBe('Acme Dev')
    const seeded = (await w.t.admin`
      select u.id, u.primary_email::text as email, u.email_verified, u.display_name, i.provider, i.subject
      from users u join user_identities i on i.user_id = u.id where u.primary_email like '%@acme.test' order by u.primary_email`) as Array<{
      id: string
      email: string
      email_verified: boolean
      display_name: string
      provider: string
      subject: string
    }>
    expect(seeded.map((s) => [s.email, s.email_verified, s.provider, s.subject])).toEqual(
      Object.keys(ACME_ROLES)
        .sort()
        .map((e) => [e, true, 'nexgile', `dev|${e}`]),
    )
    expect(seeded.find((s) => s.email === 'owner@acme.test')?.display_name).toBe('Olivia Owner')
    expect(org?.created_by).toBe(seeded.find((s) => s.email === 'owner@acme.test')?.id as string)

    // signing in through the development identity finds the seeded person, whose /me shows the role
    for (const [email, role] of Object.entries(ACME_ROLES)) {
      const person = await w.signIn(email)
      expect(person.userId).toBe(seeded.find((s) => s.email === email)?.id as string)
      const me = await w.call(person, 'GET', '/api/v1/me')
      expect(me.status).toBe(200)
      expect(me.body.memberships).toEqual([{ orgId: org?.id, slug: 'acme-dev', name: 'Acme Dev', role }])
    }
    // sign-in created no one
    expect((await counts()).users).toBe(after.users as number)

    // a second run (and a third, at the same time as a fourth) adds no rows
    const again: string[] = []
    await orgsAndMembers.run(seedContext(w.t.url, again))
    await Promise.all([orgsAndMembers.run(seedContext(w.t.url, again)), orgsAndMembers.run(seedContext(w.t.url, again))])
    expect(await counts()).toEqual(after)
    expect(again.filter((l) => l.includes('added 0 people, 0 identities, 0 organisation, 0 memberships'))).toHaveLength(3)
  })

  test('a person who signed in before the seed ran keeps their account and gets the membership', async () => {
    // a fresh database: viewer@acme.test signs in first (dev identity), then the seed runs
    const w2 = await orgsWorld()
    try {
      const early = await w2.signIn('viewer@acme.test')
      await orgsAndMembers.run(seedContext(w2.t.url, []))
      const me = await w2.call(early, 'GET', '/api/v1/me')
      expect(me.body.memberships.map((m: { slug: string; role: string }) => [m.slug, m.role])).toEqual([['acme-dev', 'viewer']])
      const [n] = (await w2.t.admin`select count(*)::int as n from users where primary_email = 'viewer@acme.test'`) as Array<{ n: number }>
      expect(n?.n).toBe(1)
    } finally {
      await w2.close()
    }
  })
})
