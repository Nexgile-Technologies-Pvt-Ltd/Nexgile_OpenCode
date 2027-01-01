/**
 * CTL-7 (#2387) in a person's own export: `source-sign-ins.json`, the sources where they signed in with their own account, by organisation.
 * Never a token or a key. The organisation's export has what was chosen for each source (privacy/export-tables.ts). The columns are
 * `EXPORTED_COLUMNS.personal`.
 */
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'

export const SOURCE_SIGN_INS_EXPORT_PART = 'source_sign_ins'

interface SignIn {
  orgId: string
  id: string
  sourceId: string
  userId: string
  kind: string
  name: string
  address: string
  account: string | null
  signedInAt: Date
  expiresAt: Date | null
  renews: boolean
  endedAt: Date | null
  usedAt: Date | null
}
const iso = (at: Date | null): string | null => (at ? new Date(at).toISOString() : null)

export async function sourceSignInsPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('person_sources.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'person_sources.export_orgs' },
  )
  const all: object[] = []
  for (const { id } of orgs) {
    const rows = await ctx.db.withOrg(
      id,
      (tx) => tx.named('person_sources.export')<SignIn>`
        select i.org_id as "orgId", i.id, i.source_id as "sourceId", i.user_id as "userId", s.kind, s.name, s.address, i.account, i.signed_in_at as "signedInAt", i.expires_at as "expiresAt",
          i.renews, i.ended_at as "endedAt", i.used_at as "usedAt"
        from person_source_sign_ins i join person_sources s on s.org_id = i.org_id and s.id = i.source_id
        where i.org_id = ${tx.orgId} and i.user_id = ${ctx.userId} order by i.signed_in_at, i.id`,
      { name: 'person_sources.export', userId: ctx.userId },
    )
    all.push(...rows.map((r) => ({ ...r, signedInAt: iso(r.signedInAt), expiresAt: iso(r.expiresAt), endedAt: iso(r.endedAt), usedAt: iso(r.usedAt) })))
  }
  ctx.archive.addRedactedJson('source-sign-ins.json', all)
  ctx.count(SOURCE_SIGN_INS_EXPORT_PART, all.length)
}

let isRegistered = false

/** Adds the part to every personal export, once in a process (main.ts, at the start of the worker). */
export function registerSourceSignInsExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', SOURCE_SIGN_INS_EXPORT_PART, sourceSignInsPart)
  isRegistered = true
}
