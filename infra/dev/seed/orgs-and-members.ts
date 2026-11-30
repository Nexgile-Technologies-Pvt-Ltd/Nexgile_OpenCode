/**
 * Seed `orgs-and-members` (PLT-04 step 10): the organisation "Acme Dev" (`acme-dev`) with the Acme people of
 * `users.json`, so the development sign-in (PLT-03's `dev-oidc`) signs in as a member of every role:
 *
 *   owner@acme.test owner · admin@acme.test admin · editor@acme.test and member@acme.test editor · viewer@acme.test viewer
 *
 * Each person gets a `users` row (verified email) and the identity the development sign-in gives them (provider
 * `nexgile`, subject `dev|<email>`), unless that identity exists, so a later sign-in finds the same person. Running
 * it again adds nothing: every row it would write is looked up first. It connects with the stack's `DATABASE_URL`
 * (the database owner, as `bun run db:migrate` does), and is skipped until the `memberships` table exists.
 */
import { SQL } from 'bun'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { DevSeed, SeedContext } from './types.ts'

export type SeedRole = 'owner' | 'admin' | 'editor' | 'viewer'

export const ACME_DEV = { slug: 'acme-dev', name: 'Acme Dev' } as const

/** The role of each seeded person in Acme Dev. */
export const ACME_ROLES: Readonly<Record<string, SeedRole>> = {
  'owner@acme.test': 'owner',
  'admin@acme.test': 'admin',
  'editor@acme.test': 'editor',
  'member@acme.test': 'editor',
  'viewer@acme.test': 'viewer',
}

/** What the development identity gives a person (dev-oidc.ts and the fake provider: `dev|<lower-case email>`). */
export const DEV_PROVIDER = 'nexgile'
export const devSubject = (email: string) => `dev|${email.toLowerCase()}`

export interface SeedPerson {
  email: string
  name: string
  role: SeedRole
}

/** The people of `roles` from users.json with their roles; a person missing from the file is an error. */
export function seedPeople(users: ReadonlyArray<{ email: string; name: string }>, roles: Readonly<Record<string, SeedRole>>): SeedPerson[] {
  const byEmail = new Map(users.map((u) => [u.email.toLowerCase(), u]))
  return Object.entries(roles).map(([email, role]) => {
    const u = byEmail.get(email)
    if (!u) throw new Error(`orgs-and-members: ${email} is not in infra/dev/seed/users.json`)
    return { email, name: u.name, role }
  })
}

/** The Acme people of users.json with their roles; a person of ACME_ROLES missing from the file is an error. */
export function acmePeople(users: ReadonlyArray<{ email: string; name: string }>): SeedPerson[] {
  return seedPeople(users, ACME_ROLES)
}

export function readUsers(repoRoot: string): Array<{ email: string; name: string }> {
  return JSON.parse(readFileSync(resolve(repoRoot, 'infra/dev/seed/users.json'), 'utf8')) as Array<{ email: string; name: string }>
}

export interface SeedCounts {
  users: number
  identities: number
  organizations: number
  memberships: number
}

/** Writes what is missing and answers how many rows of each kind it added; `org` is Acme Dev unless another is named. */
export async function seedOrgsAndMembers(sql: SQL, people: readonly SeedPerson[], log: (msg: string) => void = () => {}, org: { slug: string; name: string } = ACME_DEV): Promise<SeedCounts> {
  const added: SeedCounts = { users: 0, identities: 0, organizations: 0, memberships: 0 }
  await sql.begin(async (tx) => {
    // one seed at a time (two `cloud:dev` runs on one database)
    await tx`select pg_advisory_xact_lock(hashtext('seed.orgs-and-members'))`
    const ids = new Map<string, string>()
    for (const p of people) {
      const [identity] = await tx`select user_id from user_identities where provider = ${DEV_PROVIDER} and subject = ${devSubject(p.email)}`
      if (identity) {
        ids.set(p.email, identity.user_id as string)
        continue
      }
      const [existing] = await tx`select id from users where primary_email = ${p.email} and deleted_at is null`
      let userId = existing?.id as string | undefined
      if (!userId) {
        userId = Bun.randomUUIDv7()
        await tx`insert into users (id, primary_email, email_verified, display_name) values (${userId}, ${p.email}, true, ${p.name})`
        added.users++
      } else {
        log(`${p.email} already exists; giving it the development identity`)
      }
      await tx`
        insert into user_identities (id, user_id, provider, subject, email) values (${Bun.randomUUIDv7()}, ${userId}, ${DEV_PROVIDER}, ${devSubject(p.email)}, ${p.email})`
      added.identities++
      ids.set(p.email, userId)
    }

    const owner = people.find((p) => p.role === 'owner')
    let [row] = await tx`
      select o.id from org_slugs s join organizations o on o.id = s.org_id where s.slug = ${org.slug} and s.released_at is null and o.deleted_at is null`
    if (!row) {
      const [taken] = await tx`select org_id from org_slugs where slug = ${org.slug}`
      if (taken) throw new Error(`orgs-and-members: the slug ${org.slug} belongs to another organisation (reserved after a rename, or deleted); run bun run cloud:reset`)
      const id = Bun.randomUUIDv7()
      await tx`insert into organizations (id, slug, name, created_by) values (${id}, ${org.slug}, ${org.name}, ${owner ? (ids.get(owner.email) ?? null) : null})`
      await tx`insert into org_slugs (slug, org_id) values (${org.slug}, ${id})`
      added.organizations++
      row = { id }
    }
    for (const p of people) {
      const rows = await tx`
        insert into memberships (org_id, user_id, role) values (${row.id}, ${ids.get(p.email) as string}, ${p.role})
        on conflict (org_id, user_id) do nothing returning user_id`
      added.memberships += rows.length
    }
  })
  return added
}

async function tableExists(sql: SQL, name: string): Promise<boolean> {
  const [row] = await sql`select to_regclass(${`public.${name}`}) is not null as ok`
  return row?.ok === true
}

export const orgsAndMembers: DevSeed = {
  name: 'orgs-and-members',
  version: 1,
  async ready(ctx: SeedContext) {
    if (!ctx.databaseUrl) return { skip: 'DATABASE_URL is not set' }
    const sql = new SQL(ctx.databaseUrl, { max: 1 })
    try {
      return (await tableExists(sql, 'memberships')) ? true : { skip: 'memberships table missing (run bun run db:migrate)' }
    } finally {
      await sql.close()
    }
  },
  async run(ctx: SeedContext) {
    const sql = new SQL(ctx.databaseUrl, { max: 1 })
    try {
      const people = acmePeople(readUsers(ctx.repoRoot))
      const added = await seedOrgsAndMembers(sql, people, ctx.log)
      ctx.log(
        `${ACME_DEV.name} (${ACME_DEV.slug}): ${people.map((p) => `${p.email} ${p.role}`).join(', ')}; added ${added.users} people, ${added.identities} identities, ` +
          `${added.organizations} organisation, ${added.memberships} memberships`,
      )
    } finally {
      await sql.close()
    }
  },
}
