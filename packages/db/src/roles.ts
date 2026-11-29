/**
 * The startup role check for staging and production: the app's DATABASE_URL must connect as a role that row-level
 * security applies to (not a superuser, no BYPASSRLS, owning no table), or isolation would silently not exist.
 */
import { SQL } from 'bun'
import { mapDbError } from './errors.ts'

export const UNSAFE_ROLE_MESSAGE = 'database role must not be a superuser, have BYPASSRLS or own tables'

export class UnsafeDatabaseRoleError extends Error {
  override readonly name = 'UnsafeDatabaseRoleError'
  constructor(readonly reasons: string[]) {
    super(`${UNSAFE_ROLE_MESSAGE} (${reasons.join(', ')})`)
  }
}

/** Connect with `url`, check its role, disconnect. Throws UnsafeDatabaseRoleError naming what is wrong (never the URL). */
export async function assertAppRole(url: string): Promise<void> {
  const sql = new SQL(url, { max: 1, connectionTimeout: 5, idleTimeout: 1 })
  try {
    const [role] = await sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`
    const [owned] = await sql`select count(*)::int as n from pg_tables where tableowner = current_user and schemaname not in ('pg_catalog', 'information_schema')`
    const reasons: string[] = []
    if (role?.rolsuper) reasons.push('superuser')
    if (role?.rolbypassrls) reasons.push('BYPASSRLS')
    if (Number(owned?.n ?? 0) > 0) reasons.push(`owns ${owned!.n} table(s)`)
    if (reasons.length > 0) throw new UnsafeDatabaseRoleError(reasons)
  } catch (err) {
    if (err instanceof UnsafeDatabaseRoleError) throw err
    throw mapDbError(err, 'role_check')
  } finally {
    await sql.close().catch(() => {})
  }
}
