/**
 * `~/.nexgile-opencode` on the runner.
 *
 * The system prompt, the app's guides and what the app writes for the agent all name the app's folder by the place it
 * has on a person's computer (`~/.nexgile-opencode/docs/skills.md`, `~/.nexgile-opencode/skills/<name>/`). On the runner
 * that folder is `NEXGILE_CONFIG_DIR`, so the home folder gets a link of that name to it. The rules for the agent's paths
 * (`cloud-path-guard.ts`) judge a link by its target, so nothing more can be read through it.
 */
import { lstatSync, rmdirSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DEFAULT_CONFIG_DIR_NAME } from '@nexgile/shared/config/paths'

export type AppFolderLink = 'made' | 'there' | 'folder' | 'failed'

/** Makes the link; `folder`: something of that name with files in it is there already, and stays. */
export function linkAppFolder(homeDir: string, configDir: string): AppFolderLink {
  const link = join(homeDir, DEFAULT_CONFIG_DIR_NAME)
  if (resolve(link) === resolve(configDir)) return 'there'
  try {
    if (lstatSync(link).isSymbolicLink()) return 'there'
    // An empty folder says nothing; rmdir refuses one that has files
    rmdirSync(link)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return 'folder'
  }
  try {
    symlinkSync(resolve(configDir), link, 'dir')
    return 'made'
  } catch {
    return 'failed'
  }
}
