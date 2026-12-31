/** Which settings are kept in code (CLI-10): the token that said so, for the page that shows them (table `settings_marks`). */
import type { OrgTx } from '@nexgile/db'
import type { SettingsKind, SettingsMark } from '@nexgile/platform-client'

interface Row {
  kind: SettingsKind
  item_id: string
  token_id: string
  token_name: string
  marked_at: Date
}
export interface Mark {
  kind: SettingsKind
  id: string
  mark: SettingsMark
}

const markOf = (r: Row): Mark => ({ kind: r.kind, id: r.item_id, mark: { token: { id: r.token_id, name: r.token_name }, at: r.marked_at.toISOString() } })

/** The marks of these kinds, or of these items of one. A token that was revoked keeps nothing in code any more; one that only ended does until the next one says so. */
export async function readMarks(tx: OrgTx, kinds: readonly SettingsKind[], ids?: readonly string[]): Promise<Mark[]> {
  const rows = await tx.named('settings_api.marks')<Row>`
    select m.kind, m.item_id, m.token_id, t.name as token_name, m.marked_at
    from settings_marks m join api_tokens t on t.id = m.token_id and t.org_id = m.org_id and t.revoked_at is null
    where m.org_id = ${tx.orgId} and m.kind = any(${`{${kinds.join(',')}}`}::text[]) and (${ids ? JSON.stringify(ids) : null}::text is null or m.item_id in (select jsonb_array_elements_text(${ids ? JSON.stringify(ids) : null}::text::jsonb)))
    order by m.kind, m.item_id`
  return rows.map(markOf)
}

/** Says that a token keeps it in code. True: nobody had said so before. */
export async function setMark(tx: OrgTx, kind: SettingsKind, id: string, tokenId: string, now: Date): Promise<boolean> {
  const [row] = await tx.named('settings_api.mark')<{ is_new: boolean }>`
    insert into settings_marks (org_id, kind, item_id, token_id, marked_at) values (${tx.orgId}, ${kind}, ${id}, ${tokenId}, ${now})
    on conflict (org_id, kind, item_id) do update set token_id = excluded.token_id, marked_at = excluded.marked_at
    returning (xmax = 0) as is_new`
  return row?.is_new === true
}

/** Takes the mark away. True: there was one. */
export async function dropMark(tx: OrgTx, kind: SettingsKind, id: string): Promise<boolean> {
  const rows = await tx.named('settings_api.unmark')`delete from settings_marks where org_id = ${tx.orgId} and kind = ${kind} and item_id = ${id} returning 1`
  return rows.length > 0
}
