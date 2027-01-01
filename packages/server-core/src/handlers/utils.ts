import { basename, dirname, isAbsolute, join, normalize, sep } from 'path'
import { homedir, tmpdir } from 'os'
import { realpath } from 'fs/promises'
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
    // Limit length (200 chars is safe for all filesystems)
    .slice(0, 200)
    // Fallback if name is empty after sanitization
    || 'unnamed'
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

  // Define allowed base directories. Each counts as written and as its real path: an existing
  // file resolves to its real path, while home or temp can be a Windows short name
  // (C:\Users\ADMINI~1\...) or a link (/var -> /private/var).
  const allowedDirs = (await Promise.all([
    homedir(),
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

  // Check if the real path is within an allowed directory (cross-platform; Windows paths ignore case)
  const comparable = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path
  const normalizedReal = comparable(normalize(realFilePath))
  const isAllowed = allowedDirs.some(dir => {
    const normalizedDir = comparable(dir)
    return normalizedReal.startsWith(normalizedDir + sep) || normalizedReal === normalizedDir
  })

  if (!isAllowed || isClosedInCloud(realFilePath)) {
    throw new Error('Access denied: file path is outside allowed directories')
  }

  // Block sensitive files even within allowed directories (by the name used and by the real file).
  if (isSensitivePath(realFilePath) || isSensitivePath(normalizedPath)) {
    throw new Error('Access denied: cannot read sensitive files')
  }

  // The path as the caller named it: the checks above are on the real file, while callers keep the
  // name they opened it by (a tab, a project's folder), not a Windows short name or link resolved away.
  return normalizedPath
}

/** The real path of `path`; for one that doesn't exist, its nearest existing folder's real path plus the rest. */
async function realPathOf(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    const parent = dirname(path)
    if (parent === path) return path
    return join(await realPathOf(parent), basename(path))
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
