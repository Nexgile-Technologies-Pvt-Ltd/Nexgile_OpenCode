/**
 * SHW-6 in a person's own export: `editor-settings.json`, the settings files and the extensions that they have in the editor of each organisation's
 * workspaces. What looks like a token or a password in a settings file is left out (`addRedactedJson`). The columns are `EXPORTED_COLUMNS.personal`.
 */
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import type { KeyServices } from '../keys/index.ts'
import { readProfile } from './profiles.ts'

export const EDITOR_SETTINGS_EXPORT_PART = 'editor_settings'

export const editorSettingsPart = (keys: Pick<KeyServices, 'encryptForOrg' | 'decryptForOrg'>) => async (ctx: ExportPartContext): Promise<void> => {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('web_editor.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'web_editor.export_orgs' },
  )
  const all: object[] = []
  for (const { id } of orgs) {
    const { profile, keptAt } = await ctx.db.withOrg(id, (tx) => readProfile(tx, keys, ctx.userId), { name: 'web_editor.export', userId: ctx.userId })
    if (keptAt) all.push({ orgId: id, userId: ctx.userId, updatedAt: keptAt.toISOString(), files: profile.files, extensions: Object.entries(profile.extensions).map(([name, { version }]) => ({ id: name, version })) })
  }
  ctx.archive.addRedactedJson('editor-settings.json', all)
  ctx.count(EDITOR_SETTINGS_EXPORT_PART, all.length)
}

let isRegistered = false

/** Adds the part to every personal export, once in a process (main.ts, at the start of the worker). */
export function registerEditorSettingsExportPart(keys: Pick<KeyServices, 'encryptForOrg' | 'decryptForOrg'>): void {
  if (isRegistered) return
  registerExportPart('personal', EDITOR_SETTINGS_EXPORT_PART, editorSettingsPart(keys))
  isRegistered = true
}
