/**
 * What a person has in the editor of every workspace of an organisation (SHW-6): their settings files and the names of their extensions, as one text that
 * is encrypted with the organisation's key, because a settings file can hold a token. The runners of the workspaces where they use the editor say what
 * changed; what somebody took away there is away here.
 */
import type { OrgTx } from '@nexgile/db'
import { WEB_EDITOR_KEPT_CHARS, WEB_EDITOR_KEPT_EXTENSIONS, WEB_EDITOR_KEPT_FILES, type WebEditorChange, WebEditorProfile } from '@nexgile/platform-client/internal'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import type { KeyServices } from '../keys/index.ts'
import { storedSetting } from '../../stored-setting.ts'

export const WEB_EDITOR_PROFILE_LABEL = 'web-editor-profile'
export const EMPTY_PROFILE: WebEditorProfile = { files: {}, extensions: {} }
/** Below the check of the column, with room for what encryption adds. */
const MOST_BYTES = 2_000_000

type Keys = Pick<KeyServices, 'encryptForOrg' | 'decryptForOrg'>

interface Row {
  id: string
  sealed: Uint8Array
  updatedAt: Date
}

const read = async (tx: OrgTx, userId: string, isLocked: boolean): Promise<Row | null> => {
  const [row] = await tx.named('web_editor.profile')<Row>`
    select id, profile_encrypted as sealed, updated_at as "updatedAt" from web_editor_profiles where org_id = ${tx.orgId} and user_id = ${userId} ${isLocked ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

const unseal = async (tx: OrgTx, keys: Keys, row: Row): Promise<WebEditorProfile> =>
  storedSetting(WebEditorProfile, JSON.parse(new TextDecoder().decode(await keys.decryptForOrg(tx, { label: WEB_EDITOR_PROFILE_LABEL, id: row.id }, unpackEncrypted(new Uint8Array(row.sealed))))))

export async function readProfile(tx: OrgTx, keys: Keys, userId: string): Promise<{ profile: WebEditorProfile; keptAt: Date | null }> {
  const row = await read(tx, userId, false)
  return row ? { profile: await unseal(tx, keys, row), keptAt: row.updatedAt } : { profile: EMPTY_PROFILE, keptAt: null }
}

export async function keptAt(tx: OrgTx, userId: string): Promise<Date | null> {
  return (await read(tx, userId, false))?.updatedAt ?? null
}

const apply = <T>(before: Record<string, T>, change: Record<string, T | null>): Record<string, T> => {
  const next = new Map(Object.entries(before))
  for (const [key, value] of Object.entries(change)) {
    if (value === null) next.delete(key)
    else next.set(key, value)
  }
  return Object.fromEntries([...next].sort(([a], [b]) => (a < b ? -1 : 1)))
}

/** Null: more than is kept for one person. */
export function changedProfile(before: WebEditorProfile, change: WebEditorChange): WebEditorProfile | null {
  const next = { files: apply(before.files, change.files), extensions: apply(before.extensions, change.extensions) }
  const chars = Object.entries(next.files).reduce((sum, [name, text]) => sum + name.length + text.length, 0)
  const fits = chars <= WEB_EDITOR_KEPT_CHARS && Object.keys(next.files).length <= WEB_EDITOR_KEPT_FILES && Object.keys(next.extensions).length <= WEB_EDITOR_KEPT_EXTENSIONS
  return fits && Buffer.byteLength(JSON.stringify(next)) <= MOST_BYTES ? next : null
}

/** One change after another, also when two workspaces of the person say something at the same moment. */
export async function changeProfile(tx: OrgTx, keys: Keys, userId: string, change: WebEditorChange, at: Date): Promise<'kept' | 'too_large'> {
  const seal = async (id: string, profile: WebEditorProfile) => packEncrypted(await keys.encryptForOrg(tx, { label: WEB_EDITOR_PROFILE_LABEL, id }, JSON.stringify(profile)))
  let row = await read(tx, userId, true)
  if (!row) {
    const id = Bun.randomUUIDv7()
    const first = changedProfile(EMPTY_PROFILE, change)
    if (!first) return 'too_large'
    const made = await tx.named('web_editor.profile_first')`
      insert into web_editor_profiles (org_id, user_id, id, profile_encrypted, created_at, updated_at) values (${tx.orgId}, ${userId}, ${id}, ${await seal(id, first)}, ${at}, ${at})
      on conflict (org_id, user_id) do nothing returning id`
    if (made.length > 0) return 'kept'
    row = (await read(tx, userId, true))!
  }
  const before = await unseal(tx, keys, row)
  const next = changedProfile(before, change)
  if (!next) return 'too_large'
  if (JSON.stringify(next) === JSON.stringify(before)) return 'kept'
  await tx.named('web_editor.profile_change')`
    update web_editor_profiles set profile_encrypted = ${await seal(row.id, next)}, revision = revision + 1, updated_at = ${at} where org_id = ${tx.orgId} and user_id = ${userId}`
  return 'kept'
}

/** False: nothing was kept. */
export async function forgetProfile(tx: OrgTx, userId: string): Promise<boolean> {
  return (await tx.named('web_editor.profile_forget')`delete from web_editor_profiles where org_id = ${tx.orgId} and user_id = ${userId} returning id`).length > 0
}
