/**
 * WEB-16 step 8: a local folder source (`sources:create` with `type: 'local'` or a `local` block) is accepted only for
 * a folder inside the checkouts folder (`NEXGILE_WORKSPACE_ROOT`), by real path; any other path (the runner's home,
 * `~/…`, a relative path, a link out of the workspace) is refused with "Only folders in this cloud workspace can be
 * used" (`HANDLER_ERROR`) before core writes anything. MCP and API sources pass unchanged.
 */
import { readlink, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, resolve } from 'node:path'
import { CodedError } from '@nexgile/shared/protocol'
import type { ChannelOverride } from '../channel-guard.ts'
import { isInside } from '../config.ts'
import { logEvent } from '../log.ts'

export const ONLY_WORKSPACE_FOLDERS = 'Only folders in this cloud workspace can be used'

async function realOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path)
  } catch {
    return null
  }
}

/** As many links as Linux follows. */
const MOST_LINKS = 40

/**
 * The real path of a folder that may not exist yet: its nearest existing parent's, plus the rest. A link that leads to nothing counts as the place
 * that it leads to, which somebody may make later; null for one that leads in circles.
 */
async function realPathOf(path: string, links = 0): Promise<string | null> {
  const real = await realOrNull(path)
  if (real) return real
  const parent = dirname(path)
  if (parent === path) return path
  const above = await realPathOf(parent, links)
  if (above === null) return null
  const to = await readlink(join(above, basename(path))).catch(() => null)
  if (to === null) return join(above, basename(path))
  return links < MOST_LINKS ? realPathOf(resolve(above, to), links + 1) : null
}

/** Whether `path` names a folder inside `workspaceRoot` (or the root itself), by real path. */
export async function insideCloudWorkspace(path: unknown, workspaceRoot: string | null): Promise<boolean> {
  if (!workspaceRoot || typeof path !== 'string' || !path.trim() || !isAbsolute(path.trim())) return false
  const root = await realOrNull(workspaceRoot)
  if (!root) return false
  const real = await realPathOf(normalize(path.trim()))
  return real !== null && isInside(real, root)
}

export function localFolderSourceOverride(workspaceRoot: () => string | null): ChannelOverride {
  return core => async (ctx, workspaceId: unknown, rawConfig: unknown, ...rest: unknown[]) => {
    const config = rawConfig && typeof rawConfig === 'object' ? rawConfig as { type?: unknown; local?: { path?: unknown } | null } : {}
    if (config.type === 'local' || (config.local !== undefined && config.local !== null)) {
      if (!(await insideCloudWorkspace(config.local?.path, workspaceRoot()))) {
        logEvent('source.folder_refused', { sub: ctx.principal?.sub ?? null }, 'warn')
        throw new CodedError('HANDLER_ERROR', ONLY_WORKSPACE_FOLDERS)
      }
    }
    return core(ctx, workspaceId, rawConfig, ...rest)
  }
}
