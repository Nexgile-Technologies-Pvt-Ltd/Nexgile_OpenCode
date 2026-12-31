/** Who of an organisation accepted the licence of the Android tools (MCH-8; migration 0765_phone_licences.sql says what the row means). */
import type { OrgTx } from '@nexgile/db'
import { ANDROID_LICENCE, type OrgPhones } from '@nexgile/platform-client'

/** One of an older text is as good as none. */
export async function licenceOf(tx: OrgTx): Promise<OrgPhones> {
  const [row] = await tx.named('phones.licence')<{ at: Date; by: string | null }>`
    select l.accepted_at as at, left(u.display_name, 200) as by from org_phone_licences l left join users u on u.id = l.accepted_by where l.org_id = ${tx.orgId} and l.licence = ${ANDROID_LICENCE.date}::date`
  return { accepted: row ? { at: row.at.toISOString(), by: row.by } : null }
}

export async function isLicenceAccepted(tx: OrgTx): Promise<boolean> {
  return (await tx.named('phones.is_accepted')`select 1 from org_phone_licences where org_id = ${tx.orgId} and licence = ${ANDROID_LICENCE.date}::date`).length > 0
}

/** False when it stood already: of two who accept at once, one did. */
export async function acceptLicence(tx: OrgTx, by: string, at: Date): Promise<boolean> {
  const rows = await tx.named('phones.accept')`
    insert into org_phone_licences as l (org_id, licence, accepted_by, accepted_at) values (${tx.orgId}, ${ANDROID_LICENCE.date}::date, ${by}, ${at})
    on conflict (org_id) do update set licence = excluded.licence, accepted_by = excluded.accepted_by, accepted_at = excluded.accepted_at where l.licence <> excluded.licence returning 1`
  return rows.length > 0
}

export async function withdrawLicence(tx: OrgTx): Promise<boolean> {
  return (await tx.named('phones.withdraw')`delete from org_phone_licences where org_id = ${tx.orgId} returning 1`).length > 0
}
