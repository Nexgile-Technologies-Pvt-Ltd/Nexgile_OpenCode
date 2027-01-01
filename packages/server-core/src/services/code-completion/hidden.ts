/**
 * The files that a suggestion never reads and never sends (SHW-7): those whose name or folder says that they hold secrets (`.env`, keys, `secrets/`), those that
 * the agent's ignore files name, and those that Git ignores. The same lists that hold for the agent, and nobody can be asked here, so there is no exception.
 */
import { stat } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { basename, dirname, sep } from 'node:path'
import { isSecretsExempt, isSensitiveFile } from '@nexgile/shared/agent/sensitive-files'
import { getAgentIgnoreChecker } from '@nexgile/shared/ignore'
import { ignoredNames } from '../explorer'

/** Somebody types: an answer of Git counts for this long. */
const KNOWN_MS = 10_000
const MOST_KNOWN = 500

const real = (path: string): string | null => {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}

export interface HiddenFiles {
  /** Whether a model may not see this file of the folder. A file outside of it, or one that cannot be judged, is hidden too. `person`: who types; null: nobody the host knows. */
  isHidden(root: string, path: string, person: string | null): Promise<boolean>
}

export function createHiddenFiles(now: () => number = Date.now): HiddenFiles {
  const known = new Map<string, { at: number; isIgnored: boolean }>()

  const isGitIgnored = async (path: string): Promise<boolean> => {
    const before = known.get(path)
    if (before && now() - before.at < KNOWN_MS) return before.isIgnored
    const isIgnored = (await ignoredNames(dirname(path), [basename(path)])).size > 0
    known.delete(path)
    known.set(path, { at: now(), isIgnored })
    if (known.size > MOST_KNOWN) known.delete(known.keys().next().value!)
    return isIgnored
  }

  return {
    async isHidden(root, path) {
      // A file that was never saved has no place of its own yet: its folder has
      const place = real(path) ?? (real(dirname(path)) ? `${real(dirname(path))}${sep}${basename(path)}` : null)
      const folder = real(root)
      if (!place || !folder || !(place + sep).startsWith(folder.endsWith(sep) ? folder : folder + sep)) return true
      if (isSensitiveFile(path, root, { exempt: isSecretsExempt })) return true
      const checker = getAgentIgnoreChecker({ projectRoot: folder })
      if (checker.check(path, { isDir: false }) || (place !== path && checker.check(place, { isDir: false }))) return true
      return (await isGitIgnored(place)) || (place !== path && (await isGitIgnored(path)))
    },
  }
}

/** The folder of a repository that a file is in, looked for upwards but not above `stop`; the file's own folder when there is none. */
export async function repositoryOf(path: string, stop?: string): Promise<string> {
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    if (await stat(`${folder}${sep}.git`).then(() => true, () => false)) return folder
    if (folder === stop || folder === dirname(folder)) return stop ?? dirname(path)
  }
}
