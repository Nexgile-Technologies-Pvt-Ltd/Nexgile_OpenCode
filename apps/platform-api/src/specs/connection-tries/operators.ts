/**
 * SWI-2 (#2272): who runs the product (`PLATFORM_OPERATORS`). The settings name them by their addresses, which their accounts have to have
 * proved. For everybody else there is nothing at the addresses of their routes.
 */
import type { AppDeps } from '../../http/deps.ts'

/** The person of the account as an operator; null for everybody else. */
export async function operatorOf({ db, config }: Pick<AppDeps, 'config' | 'db'>, userId: string): Promise<{ email: string } | null> {
  if (config.operators.length === 0) return null
  const [me] = await db.withUser(userId, (tx) => tx.named('specs.connection_tries.operator')<{ email: string }>`select lower(primary_email::text) as email from users where id = ${userId} and email_verified`, { name: 'specs.connection_tries.operator' })
  return me && config.operators.includes(me.email) ? me : null
}
