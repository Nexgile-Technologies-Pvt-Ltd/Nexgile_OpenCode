/**
 * Which files the agent may hand to a page (`upload`, `drop`), RUN-06 step 5.
 *
 * A page is untrusted: a prompt-injected agent could upload a runner file to a site. Each path is
 * checked as on desktop with server-core's `validateFilePath` (home, the temporary folder, the
 * workspace root and its working directory; never `.ssh/`, `.env`, `credentials.json`, `.pem`…),
 * then the cloud's own refusals, by the path given and by the real file a link leads to: the
 * runner's files under `/proc`, `/sys`, `/run/nexgile`, `/run/nexgile-bootstrap`, the agent
 * engine's `~/.claude`, the config folder outside the workspace root, and other keys and tool
 * credentials (`id_rsa`, `.netrc`, `.npmrc`, `.aws/`, `.kube/`, `.docker/`, `.config/gcloud`,
 * `.p12`, `.key`…).
 */

import { realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, normalize, relative } from 'node:path'
import { validateFilePath } from '@nexgile/server-core/handlers'

/** The runner's own folders: nothing under them is ever given to a page. */
export const RUNNER_FILE_DIRS = ['/proc', '/sys', '/run/nexgile', '/run/nexgile-bootstrap'] as const

/** Names that are keys or credentials wherever they are, beyond server-core's list. */
const CLOUD_SENSITIVE_NAMES = [
  /(^|[\\/])id_(rsa|dsa|ecdsa|ed25519)$/,
  /(^|[\\/])\.netrc$/,
  /(^|[\\/])\.git-credentials$/,
  /(^|[\\/])\.(npmrc|pypirc)$/,
  /(^|[\\/])\.(aws|kube|gnupg|docker)([\\/]|$)/,
  /(^|[\\/])\.config[\\/](gcloud|gh)([\\/]|$)/,
  /\.(p12|pfx|key)$/i,
]

export interface UploadRules {
  /** The folders a file may come from besides home and the temporary folder (the workspace's). */
  allowedDirs: string[]
  /** The runner's config folder (`NEXGILE_CONFIG_DIR`): refused outside the workspace root. */
  configDir?: string
  /** The workspace root, the one part of the config folder a file may come from. */
  workspaceRoot?: string | null
  /** The agent engine's folder (`~/.claude`); home's by default. */
  engineDir?: string
}

function inside(dir: string, path: string): boolean {
  const rel = relative(normalize(dir), normalize(path))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

async function realOf(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    return path
  }
}

/** Why no page may be given `path`: one of the runner's own files, a key or credentials, or null. */
function refusalOf(path: string, rules: UploadRules): 'runner' | 'credentials' | null {
  const refusedDirs = [...RUNNER_FILE_DIRS, rules.engineDir ?? join(homedir(), '.claude')]
  if (refusedDirs.some(dir => inside(dir, path))) return 'runner'
  if (rules.configDir && inside(rules.configDir, path) && !(rules.workspaceRoot && inside(rules.workspaceRoot, path))) return 'runner'
  if (CLOUD_SENSITIVE_NAMES.some(pattern => pattern.test(path))) return 'credentials'
  return null
}

function refusalError(given: string, refusal: 'runner' | 'credentials'): Error {
  return new Error(refusal === 'runner'
    ? `Access denied: ${given} is one of the runner's own files, which no page may be given.`
    : `Access denied: ${given} is a key or credentials file, which no page may be given.`)
}

/**
 * The files to give the page, each checked; throws "Access denied: …" (or "File not found: …")
 * for the first one refused, before anything is given to the page.
 */
export async function checkUploadPaths(paths: readonly string[], rules: UploadRules): Promise<string[]> {
  // A real path is compared with the real folders: a config folder reached through a link (on macOS
  // every temp folder is, /var being /private/var) did not hold the real path of a link into it (DSK-12)
  const realRules: UploadRules = {
    ...rules,
    configDir: rules.configDir && await realOf(rules.configDir),
    workspaceRoot: rules.workspaceRoot && await realOf(rules.workspaceRoot),
    engineDir: await realOf(rules.engineDir ?? join(homedir(), '.claude')),
  }
  const safe: string[] = []
  for (const given of paths) {
    const asNamed = normalize(given.startsWith('~') ? given.replace(/^~/, homedir()) : given)
    // Before the shared check: its "outside allowed directories" would hide which rule refused it
    if (isAbsolute(asNamed)) {
      const refusal = refusalOf(asNamed, rules) ?? refusalOf(await realOf(asNamed), realRules)
      if (refusal) throw refusalError(given, refusal)
    }
    const checked = await validateFilePath(given, rules.allowedDirs)
    const refusal = refusalOf(await realOf(checked), realRules)
    if (refusal) throw refusalError(given, refusal)
    const real = await realOf(checked)
    let info
    try {
      info = await stat(real)
    } catch {
      throw new Error(`File not found: ${given}`)
    }
    if (!info.isFile()) throw new Error(`Access denied: ${given} is not a regular file.`)
    safe.push(checked)
  }
  return safe
}
