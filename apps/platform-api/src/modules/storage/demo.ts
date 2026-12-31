/**
 * The development-only lookup of `scripts/storage.ts demo` (PLT-17 step 14): the organisation of `--org` (a slug or
 * an id) and its uploader (the `--as` member by email, or the organisation's first owner). The script refuses to run
 * unless NEXGILE_ENV is development or test; this reads across organisations (`storage.demo` in SYSTEM_DB_USES.md),
 * and the upload itself runs through `Db.withOrg`.
 */
import type { Db } from '@nexgile/db'
import { isOwnerRow } from '../../authz/own-roles.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * The organisation and the uploader (`as`, who must be a member, or the first owner), or the problem when either is
 * missing.
 */
export async function demoTarget(db: Db, org: string, as: string | undefined): Promise<{ orgId: string; userId: string } | { problem: string }> {
  return db.system(
    'storage.demo',
    async (tx) => {
      const orgs = UUID.test(org)
        ? await tx.sql`select id from organizations where id = ${org} and deleted_at is null`
        : await tx.sql`select o.id from org_slugs s join organizations o on o.id = s.org_id where s.slug = ${org} and s.released_at is null and o.deleted_at is null`
      const orgId = orgs[0]?.id as string | undefined
      if (!orgId) return { problem: `no organisation ${JSON.stringify(org)}` }
      const people = as
        ? await tx.sql`select m.user_id from memberships m join users u on u.id = m.user_id where m.org_id = ${orgId} and u.primary_email = ${as}`
        : await tx.sql`select m.user_id from memberships m where m.org_id = ${orgId} and ${isOwnerRow(tx)} order by m.created_at, m.user_id limit 1`
      const userId = people[0]?.user_id as string | undefined
      if (!userId) return { problem: as ? `${as} is not a member of ${org}` : `${org} has no owner` }
      return { orgId, userId }
    },
    { name: 'storage.demo.target' },
  )
}
