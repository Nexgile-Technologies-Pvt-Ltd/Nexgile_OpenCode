/**
 * How tokens name an organisation (MCH-13, `identity_names`). Customers write this name into the rules of their cloud, so it must never come to mean somebody
 * else: an organisation can change its address, and 30 days later another one can take the old address (`org_slugs`). So the name is fixed when the
 * organisation makes its first sign-in, is never given twice, and stays taken when the organisation is deleted.
 */
import { sqlState, type Db, type OrgTx } from '@nexgile/db'
import { slugsBeside } from '../orgs/slug.ts'

export interface IdentityName {
  name: string
  /** False: the organisation has no sign-in yet, and this is the name that it would get now. */
  isFixed: boolean
}

export async function identityName(tx: OrgTx): Promise<IdentityName> {
  const [row] = await tx.named('identity.name')<{ name: string | null; slug: string }>`select n.name, o.slug from organizations o left join identity_names n on n.org_id = o.id where o.id = ${tx.orgId}`
  return row ? { name: row.name ?? row.slug, isFixed: row.name !== null } : { name: '', isFixed: false }
}

/** Fixes the name, once. The organisation's address if nobody ever had it here, else the nicest beside it. */
export async function fixIdentityName(db: Db, orgId: string): Promise<string> {
  for (let round = 0; round < 5; round++) {
    const now = await db.withOrg(orgId, identityName, { name: 'identity.name' })
    if (now.isFixed || now.name === '') return now.name
    for (const name of [now.name, ...slugsBeside(now.name)]) {
      try {
        // whoever has a name is in another organisation, which row-level security hides: the key of the table tells
        const [mine] = await db.withOrg(orgId, (tx) => tx.named('identity.name_take')<{ name: string }>`insert into identity_names (org_id, name) values (${orgId}, ${name}) on conflict (org_id) do nothing returning name`, { name: 'identity.name_take' })
        if (mine) return mine.name
        break
      } catch (error) {
        if (sqlState(error) !== '23505') throw error
      }
    }
  }
  throw new Error('no name for the tokens of an organisation is free')
}
