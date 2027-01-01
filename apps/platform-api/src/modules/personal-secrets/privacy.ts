/**
 * CTL-8 (#2388) in a person's own export: `own-secrets.json`, the names of their own secrets, by organisation, with what each is for. Never a value. The
 * columns are `EXPORTED_COLUMNS.personal`.
 */
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { ownSecrets } from './store.ts'

export const OWN_SECRETS_EXPORT_PART = 'own_secrets'

export async function ownSecretsPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('personal_secrets.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'personal_secrets.export_orgs' },
  )
  const all: object[] = []
  for (const { id } of orgs) {
    const rows = await ctx.db.withOrg(id, (tx) => ownSecrets(tx, ctx.userId, new Date()), { name: 'personal_secrets.export', userId: ctx.userId })
    all.push(...rows.map(({ isShared: _, ...row }) => ({ orgId: id, ...row })))
  }
  // the names of environment variables look like secrets themselves (API_TOKEN), and here they are what the person asked for
  ctx.archive.addJson('own-secrets.json', all)
  ctx.count(OWN_SECRETS_EXPORT_PART, all.length)
}

let isRegistered = false

/** Adds the part to every personal export, once in a process (main.ts, at the start of the worker). */
export function registerOwnSecretsExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', OWN_SECRETS_EXPORT_PART, ownSecretsPart)
  isRegistered = true
}
