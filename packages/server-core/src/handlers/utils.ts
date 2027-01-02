import { basename, dirname, isAbsolute, join, normalize, resolve, sep } from 'path'
import { homedir, tmpdir } from 'os'
import { readlink, realpath } from 'fs/promises'
import { getWorkspaceByNameOrId, type Workspace } from '@nexgile/shared/config'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { isClosedInCloud } from '@nexgile/shared/agent/cloud-path-guard'
import type { PlatformServices } from '../runtime/platform'

/**
 * Get workspace by ID or name, throwing if not found.
 * Use this when a workspace must exist for the operation to proceed.
 */
export function getWorkspaceOrThrow(workspaceId: string): Workspace {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) {
    throw new Error(`Workspace not found: ${workspaceId}`)
  }
  return workspace
}

export function buildBackendHostRuntimeContext(platform: PlatformServices) {
  return {
    appRootPath: platform.appRootPath,
    resourcesPath: platform.resourcesPath,
    isPackaged: platform.isPackaged,
  }
}

/**
 * Sanitizes a filename to prevent path traversal and filesystem issues.
 * Removes dangerous characters and limits length.
 */
export function sanitizeFilename(name: string): string {
  return name
    // Remove path separators and traversal patterns
    .replace(/[/\\]/g, '_')
    // Remove Windows-forbidden characters: < > : " | ? *
    .replace(/[<>:"|?*]/g, '_')
    // Remove control characters (ASCII 0-31)
    .replace(/[\x00-\x1f]/g, '')
    // Collapse multiple dots (prevent hidden files and extension tricks)
    .replace(/\.{2,}/g, '.')
    // Remove leading/trailing dots and spaces (Windows issues)
    .replace(/^[.\s]+|[.\s]+$/g, '')
    // Limit length, keeping the ending: it says what kind of file it is
    .replace(/^.*$/u, withinFolder)
    // Fallback if name is empty after sanitization
    || 'unnamed'
}

/** A name in a folder has at most 255 bytes, and a letter of Chinese has three. What is written in front of it and behind it needs room too. */
const NAME_MAX_BYTES = 180
function withinFolder(name: string): string {
  if (Buffer.byteLength(name) <= NAME_MAX_BYTES) return name
  const ending = /\.[A-Za-z0-9]{1,10}$/.exec(name)?.[0] ?? ''
  let stem = ''
  let room = NAME_MAX_BYTES - ending.length
  for (const letter of name) {
    room -= Buffer.byteLength(letter)
    if (room < 0) break
    stem += letter
  }
  return stem + ending
}

/**
 * Resolve allowed directories for a workspace: its root path and configured
 * working directory (if set). Returns an empty array if the workspace is
 * unknown or has no relevant paths.
 */
export function getWorkspaceAllowedDirs(workspaceId?: string | null): string[] {
  if (!workspaceId) return []
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) return []

  const dirs: string[] = [workspace.rootPath]
  const config = loadWorkspaceConfig(workspace.rootPath)
  if (config?.defaults?.workingDirectory) {
    dirs.push(config.defaults.workingDirectory)
  }
  return dirs
}

/**
 * Validates that a file path is within allowed directories to prevent path traversal attacks.
 * Allowed directories: user's home directory, /tmp, and any additional dirs passed by the caller
 * (e.g. workspace root, workspace working directory). In the cloud, what the runner keeps in them for itself or for one
 * person is not theirs to open (`isClosedInCloud`).
 */
export async function validateFilePath(
  filePath: string,
  additionalAllowedDirs?: string[],
): Promise<string> {
  // Normalize the path to resolve . and .. components
  let normalizedPath = normalize(filePath)

  // Expand ~ to home directory
  if (normalizedPath.startsWith('~')) {
    normalizedPath = normalizedPath.replace(/^~/, homedir())
  }

  // Must be an absolute path
  if (!isAbsolute(normalizedPath)) {
    throw new Error('Only absolute file paths are allowed')
  }

  // Resolve symlinks to get the real path. A file that doesn't exist yet resolves through its
  // nearest existing folder, so a new file under a link is checked where it would be written.
  const realFilePath = await realPathOf(normalizedPath)

  const judge = await judgeOfPlaces(additionalAllowedDirs)
  judge(realFilePath)
  // By the name used as well
  if (isSensitivePath(normalizedPath)) throw new Error(SENSITIVE)

  // The path as the caller named it: the checks above are on the real file, while callers keep the
  // name they opened it by (a tab, a project's folder), not a Windows short name or link resolved away.
  return normalizedPath
}

const SENSITIVE = 'Access denied: cannot read sensitive files'

/** Judges the real path of a file or a folder: throws for one that is not theirs to open (see `validateFilePath`). */
export type PlaceJudge = (realPath: string) => void

export async function judgeOfPlaces(additionalAllowedDirs?: string[], { isHomeAllowed = true }: { isHomeAllowed?: boolean } = {}): Promise<PlaceJudge> {
  // Define allowed base directories. Each counts as written and as its real path: an existing
  // file resolves to its real path, while home or temp can be a Windows short name
  // (C:\Users\ADMINI~1\...) or a link (/var -> /private/var).
  const allowedDirs = (await Promise.all([
    isHomeAllowed ? homedir() : '',
    tmpdir(),
    ...(additionalAllowedDirs ?? []),
  ].filter(Boolean).map(async dir => {
    const normalizedDir = normalize(dir)
    try {
      return [normalizedDir, await realpath(normalizedDir)]
    } catch {
      return [normalizedDir]
    }
  }))).flat()

  return (realPath) => {
    // Check if the real path is within an allowed directory (cross-platform; Windows paths ignore case)
    const comparable = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path
    const normalizedReal = comparable(normalize(realPath))
    const isAllowed = allowedDirs.some(dir => {
      const normalizedDir = comparable(dir)
      return normalizedReal.startsWith(normalizedDir + sep) || normalizedReal === normalizedDir
    })
    if (!isAllowed || isClosedInCloud(realPath)) throw new Error('Access denied: file path is outside allowed directories')
    // Block sensitive files even within allowed directories
    if (isSensitivePath(realPath)) throw new Error(SENSITIVE)
  }
}

const LINKS_FOLLOWED = 40

/** The real path of `path`; for one that doesn't exist, its nearest existing folder's real path plus the rest. */
export async function realPathOf(path: string, links = 0): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    const parent = dirname(path)
    if (parent === path) return path
    const at = join(await realPathOf(parent, links), basename(path))
    // A link to a file that is not there: whoever writes through it makes the file where it leads
    const to = links < LINKS_FOLLOWED ? await readlink(at).catch(() => null) : null
    return to === null ? at : realPathOf(resolve(dirname(at), to), links + 1)
  }
}

// Use [\\/] to match both Unix / and Windows \ separators.
const SENSITIVE_PATH_PATTERNS = [
  /\.ssh[\\/]/,
  /\.gnupg[\\/]/,
  /\.aws[\\/]credentials/,
  /\.env$/,
  /\.env\./,
  /credentials\.json$/,
  /secrets?\./i,
  /\.pem$/,
  /\.key$/,
]

/** Files never served even within allowed directories (keys, credentials, env files). */
export function isSensitivePath(path: string): boolean {
  return SENSITIVE_PATH_PATTERNS.some(pattern => pattern.test(path))
}
