/**
 * Folders outside the workspace whose files Settings opens in the editor (Settings > Skills, Slash Commands and
 * Agents). They lie in the app's config folder or in the app itself, so the editor's own list of folders
 * (`getWorkbenchAllowedDirs`) does not have them: in the cloud, "Skill created. Fill in its SKILL.md." opened a tab
 * that said the file could not be opened (#1113).
 */

import { join } from 'node:path'
import { resolveConfigDir } from '@nexgile/shared/config/paths'
import { ORG_PLUGINS_DIR } from '@nexgile/shared/plugins/paths'
import { builtinSkillsDir, globalNexgileSkillsDir, orgSkillsRoot, withModeSkillsDirs } from '@nexgile/shared/skills'
import { globalCommandsDir } from '@nexgile/shared/slash-commands/commands'

/** The global skills, commands and agents: the person writes them here, for every folder */
export function globalEditorDirs(): string[] {
  return [...withModeSkillsDirs([globalNexgileSkillsDir()]).map(entry => entry.dir), globalCommandsDir(), join(resolveConfigDir(), 'agents')]
}

/** Skills that ship with Nexgile or come from the organisation: opened to read, never to write */
export function readOnlyEditorDirs(): string[] {
  const builtin = builtinSkillsDir()
  return [orgSkillsRoot(), join(resolveConfigDir(), ORG_PLUGINS_DIR), ...(builtin ? [builtin] : [])]
}
