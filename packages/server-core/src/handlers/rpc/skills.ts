import { join } from 'path'
import { existsSync, readdirSync, statSync } from 'fs'
import { RPC_CHANNELS, type SkillFile } from '@nexgile/shared/protocol'
import type { SkillScanProgress } from '@nexgile/shared/skills/skill-scan'
import type { SkillsPolicySummary } from '@nexgile/shared/skills/skills-policy'
import type { MarketplaceInstallState, SkillDetailResult, SkillInstallRequest, SkillInstallResult, SkillResolveUrlResult, SkillsMarketplacePage, SkillsMarketplaceQuery } from '@nexgile/shared/skills/marketplace/types'
import { getWorkspaceByNameOrId, getWorkspaces } from '@nexgile/shared/config'
import type { OrgSkillsRepositoryInput } from '@nexgile/shared/skills/org-skills-types'
import type { SkillExportBundleRequest, SkillExportedBundle, SkillPublishRequest, SkillPublishResult } from '@nexgile/shared/skills/library-publish-types'
import type { LibraryCatalogResult, LibraryInstallForMeResult } from '@nexgile/shared/skills/library-install-types'
import type { SkillMcpDecision } from '@nexgile/shared/skills/skill-mcp-types'
import { isFolderName, requireFolderName } from '@nexgile/shared/utils/folder-name'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { watchSkillFolders } from './skill-file-watcher'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.skills.GET,
  RPC_CHANNELS.skills.GET_FILES,
  RPC_CHANNELS.skills.DELETE,
  RPC_CHANNELS.skills.OPEN_EDITOR,
  RPC_CHANNELS.skills.OPEN_FINDER,
  RPC_CHANNELS.skills.GET_SETTINGS,
  RPC_CHANNELS.skills.SET_OVERRIDE,
  RPC_CHANNELS.skills.SET_LIST_BUDGET,
  RPC_CHANNELS.skills.SET_SHELL_ENABLED,
  RPC_CHANNELS.skills.SET_SUGGESTIONS_ENABLED,
  RPC_CHANNELS.skills.CREATE,
  RPC_CHANNELS.skills.DELETE_AT,
  RPC_CHANNELS.skills.SET_MODES,
  RPC_CHANNELS.skills.MARKETPLACE_SEARCH,
  RPC_CHANNELS.skills.MARKETPLACE_SET_GITHUB_TOKEN,
  RPC_CHANNELS.skills.MARKETPLACE_DETAIL,
  RPC_CHANNELS.skills.MARKETPLACE_INSTALL,
  RPC_CHANNELS.skills.MARKETPLACE_UPDATE,
  RPC_CHANNELS.skills.MARKETPLACE_UNINSTALL,
  RPC_CHANNELS.skills.MARKETPLACE_INSTALLED,
  RPC_CHANNELS.skills.MARKETPLACE_RESOLVE_URL,
  RPC_CHANNELS.skills.MARKETPLACE_SCAN_CANCEL,
  RPC_CHANNELS.skills.GET_POLICY,
  RPC_CHANNELS.skills.ORG_SYNC,
  RPC_CHANNELS.skills.ORG_ADD,
  RPC_CHANNELS.skills.ORG_REMOVE,
  RPC_CHANNELS.skills.PUBLISH_TO_LIBRARY,
  RPC_CHANNELS.skills.LIBRARY_CATALOG,
  RPC_CHANNELS.skills.LIBRARY_INSTALL_FOR_ME,
  RPC_CHANNELS.skills.EXPORT_BUNDLE,
  RPC_CHANNELS.skills.SYNC_LIBRARY,
  RPC_CHANNELS.skills.MCP_LIST,
  RPC_CHANNELS.skills.MCP_DECIDE,
] as const

const GITHUB_TOKEN_ID = { type: 'github_token' } as const

async function readGithubToken(): Promise<string | null> {
  try {
    const { getCredentialManager } = await import('@nexgile/shared/credentials')
    return (await getCredentialManager().get(GITHUB_TOKEN_ID))?.value?.trim() || null
  } catch {
    return null
  }
}

/** Tell the workspace's windows that its skills (or their choices) changed. */
export async function pushSkillsChanged(server: RpcServer, workspaceId: string, workspaceRoot: string): Promise<void> {
  const { annotateSkillOverrides, invalidateSkillsCache, loadAllSkills } = await import('@nexgile/shared/skills')
  invalidateSkillsCache()
  pushTyped(server, RPC_CHANNELS.skills.CHANGED, { to: 'workspace', workspaceId }, workspaceId, annotateSkillOverrides(loadAllSkills(workspaceRoot), workspaceRoot))
}

const OVERRIDE_SCOPES = new Set(['machine', 'workspace'])

// ============================================================
// The install scan's progress line and Cancel (SKL-04)
// ============================================================

/** How often the progress line may change */
const SCAN_PROGRESS_INTERVAL_MS = 150
/** Request ids are the app's own: a short random string */
const MAX_REQUEST_ID_LENGTH = 200
const runningScans = new Map<string, AbortController>()

interface ScanSession {
  signal: AbortSignal
  onScanProgress: (progress: SkillScanProgress) => void
  end(): void
}

/**
 * A scan session for one preview, install or update. Without a request id there is
 * nothing to cancel it by and nothing to show progress against: it still runs.
 */
function startScanSession(server: RpcServer, clientId: string, requestId: unknown): ScanSession {
  const controller = new AbortController()
  const key = typeof requestId === 'string' && requestId && requestId.length <= MAX_REQUEST_ID_LENGTH ? requestId : undefined
  let lastSent = 0
  let ended = false
  if (key) {
    runningScans.get(key)?.abort()
    runningScans.set(key, controller)
  }
  return {
    signal: controller.signal,
    onScanProgress: (progress) => {
      if (!key || ended) return
      const now = Date.now()
      if (progress.done !== progress.total && progress.done !== 0 && now - lastSent < SCAN_PROGRESS_INTERVAL_MS) return
      lastSent = now
      pushTyped(server, RPC_CHANNELS.skills.MARKETPLACE_SCAN_PROGRESS, { to: 'client', clientId }, { requestId: key, progress })
    },
    end: () => {
      ended = true
      if (key && runningScans.get(key) === controller) runningScans.delete(key)
    },
  }
}

/** For tests: how many scans can be cancelled now */
export function runningSkillScanCount(): number {
  return runningScans.size
}

/** Where the managed skills policy came from, for the banner's file line */
async function skillsPolicyLocation(): Promise<string | undefined> {
  try {
    const { getManagedSettingsState } = await import('@nexgile/shared/managed-settings')
    return getManagedSettingsState().origins.skillsPolicy
  } catch {
    return undefined
  }
}

/** The session's folder from the app, when it exists on this server (a Project install's target) */
function existingFolder(dir: unknown): string | undefined {
  return typeof dir === 'string' && dir && existsSync(dir) ? dir : undefined
}
const CREATE_LOCATIONS = new Set(['workspace', 'global', 'project'])

/** The context window of the default connection's model: what the automatic skill list size assumes. */
async function defaultContextWindow(): Promise<number | undefined> {
  try {
    const { getDefaultLlmConnection, getLlmConnection } = await import('@nexgile/shared/config/storage')
    const { getModelContextWindow } = await import('@nexgile/shared/config/models')
    const slug = getDefaultLlmConnection()
    const model = slug ? getLlmConnection(slug)?.defaultModel : undefined
    return model ? getModelContextWindow(model) : undefined
  } catch {
    return undefined
  }
}

/** The organisation skills sync (SKL-06): started once, for the life of the server. */
let orgSkillsStarted = false

/**
 * Organisation skills (SKL-06): sync at start, every six hours and when the managed policy
 * changes; a new commit (or an entry added or removed) reloads every workspace's skills.
 */
async function startOrgSkills(server: RpcServer, deps: HandlerDeps): Promise<void> {
  if (orgSkillsStarted) return
  orgSkillsStarted = true
  const { onOrgSkillsChanged, startOrgSkillsSync } = await import('@nexgile/shared/skills')
  const { onManagedSettingsChanged } = await import('@nexgile/shared/managed-settings')
  onOrgSkillsChanged(() => {
    deps.platform.logger?.info('SKILLS: organisation skills changed')
    for (const workspace of getWorkspaces()) void pushSkillsChanged(server, workspace.id, workspace.rootPath)
  })
  startOrgSkillsSync(listener => onManagedSettingsChanged(() => listener()))
}

let skillMcpWatched = false

/** Servers started by skills (MCP-11): a load, a state or an answer tells the workspace's windows. */
async function watchSkillMcp(server: RpcServer): Promise<void> {
  if (skillMcpWatched) return
  skillMcpWatched = true
  const { onSkillMcpChanged } = await import('@nexgile/shared/skills/skill-mcp')
  onSkillMcpChanged((workspaceRootPath) => {
    const workspace = getWorkspaces().find(w => w.rootPath === workspaceRootPath)
    if (workspace) pushTyped(server, RPC_CHANNELS.skills.MCP_CHANGED, { to: 'workspace', workspaceId: workspace.id }, workspace.id)
  })
}

export function registerSkillsHandlers(server: RpcServer, deps: HandlerDeps): void {
  void watchSkillMcp(server).catch(error => deps.platform.logger?.error(`SKILLS: skill MCP servers could not be watched: ${error instanceof Error ? error.message : String(error)}`))

  // The servers skills started in the workspace's sessions, waiting ones first (MCP-11)
  server.handle(RPC_CHANNELS.skills.MCP_LIST, async (_ctx, workspaceId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return []
    const { listSkillMcpServers } = await import('@nexgile/shared/skills/skill-mcp')
    return listSkillMcpServers(workspace.rootPath)
  })

  // The person's answer to a review: approve (it starts in every session waiting on it) or decline
  server.handle(RPC_CHANNELS.skills.MCP_DECIDE, async (_ctx, decision: SkillMcpDecision) => {
    const { decideSkillMcp } = await import('@nexgile/shared/skills/skill-mcp')
    if (!decision || typeof decision !== 'object' || typeof decision.key !== 'string') return 0
    const count = decideSkillMcp({ key: decision.key, approve: decision.approve === true })
    deps.platform.logger?.info(`SKILLS: skill MCP server ${decision.approve === true ? 'approved' : 'declined'} (${count} session(s))`)
    return count
  })

  void startOrgSkills(server, deps).catch(error => deps.platform.logger?.error(`SKILLS: organisation skills sync could not start: ${error instanceof Error ? error.message : String(error)}`))

  // Organisation skills (SKL-06): Sync now, then the state Settings shows. The Skills Library's organisations are read
  // again first (SAG-03), so one the person joined since is listed
  server.handle(RPC_CHANNELS.skills.ORG_SYNC, async () => {
    const { getOrgSkillsState, syncOrgSkills } = await import('@nexgile/shared/skills')
    const { refreshCloudLibrarySkills } = await import('../../cloud/cloud-library-skills')
    await refreshCloudLibrarySkills()
    await syncOrgSkills()
    return getOrgSkillsState()
  })

  // Add one of your own repositories (refused while the policy sets the list), then sync it
  server.handle(RPC_CHANNELS.skills.ORG_ADD, async (_ctx, input: OrgSkillsRepositoryInput) => {
    const { addOwnOrgSkillsRepository, syncOrgSkills } = await import('@nexgile/shared/skills')
    const result = await addOwnOrgSkillsRepository(input && typeof input === 'object' ? input : { url: '' })
    if (result.ok) await syncOrgSkills()
    return result
  })

  // Remove one of your own repositories and its copy (a policy entry cannot be removed)
  server.handle(RPC_CHANNELS.skills.ORG_REMOVE, async (_ctx, id: string) => {
    const { removeOwnOrgSkillsRepository } = await import('@nexgile/shared/skills')
    return removeOwnOrgSkillsRepository(typeof id === 'string' ? id : '')
  })

  // Publish to organisation (SAG-03): the skill folder as a tar, sent with this computer's cloud account
  server.handle(RPC_CHANNELS.skills.PUBLISH_TO_LIBRARY, async (_ctx, workspaceId: string, request: SkillPublishRequest): Promise<SkillPublishResult> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return { ok: false, code: 'not_found', message: 'There is no such workspace.' }
    const [{ nexgileCloudAccount }, { publishSkillToLibrary }] = await Promise.all([
      import('../../cloud/cloud-account'),
      import('../../cloud/cloud-library-publish'),
    ])
    const logger = deps.platform.logger
    return publishSkillToLibrary({
      account: nexgileCloudAccount(),
      workspaceRoot: workspace.rootPath,
      request,
      log: { info: (message) => logger.info(message), warn: (message) => logger.warn(message) },
    })
  })

  // Install for me (SAG-03): an organisation's active library skills, and installing one for this person with this
  // computer's cloud account; after a change the library entries sync, so it loads (or stops) at once
  const libraryInstallOptions = async () => {
    const [{ nexgileCloudAccount }, { cloudLibrarySkills }] = await Promise.all([
      import('../../cloud/cloud-account'),
      import('../../cloud/cloud-library-skills'),
    ])
    const logger = deps.platform.logger
    return {
      account: nexgileCloudAccount(),
      log: { info: (message: string) => logger.info(message), warn: (message: string) => logger.warn(message) },
      afterChange: async () => {
        await cloudLibrarySkills()?.sync()
      },
    }
  }

  server.handle(RPC_CHANNELS.skills.LIBRARY_CATALOG, async (_ctx, orgId: string): Promise<LibraryCatalogResult> => {
    const { libraryCatalog } = await import('../../cloud/cloud-library-install')
    return libraryCatalog(await libraryInstallOptions(), orgId)
  })

  server.handle(RPC_CHANNELS.skills.LIBRARY_INSTALL_FOR_ME, async (_ctx, orgId: string, skillId: string, installed: boolean): Promise<LibraryInstallForMeResult> => {
    const { setLibraryInstallForMe } = await import('../../cloud/cloud-library-install')
    return setLibraryInstallForMe(await libraryInstallOptions(), orgId, skillId, installed === true)
  })

  // The Skills Library on a cloud runner (SAG-03), for platform-api's skills service only (the cloud table's callers):
  // a skill of the workspace as the library's tar for a person publishing it, and a sync after a change
  server.handle(RPC_CHANNELS.skills.EXPORT_BUNDLE, async (_ctx, workspaceId: string, request: SkillExportBundleRequest): Promise<SkillExportedBundle> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    const { exportSkillBundle, skillExportFolders } = await import('../../cloud/cloud-library-publish')
    if (!workspace) {
      const { CodedError } = await import('@nexgile/shared/protocol')
      throw new CodedError('HANDLER_ERROR', 'skill_not_found: There is no such workspace.', { reason: 'skill_not_found' })
    }
    return exportSkillBundle(workspace.rootPath, request, await skillExportFolders(workspace.rootPath))
  })

  server.handle(RPC_CHANNELS.skills.SYNC_LIBRARY, async (): Promise<{ revision: string | null }> => {
    const { syncLibraryEntries } = await import('@nexgile/shared/skills')
    const results = await syncLibraryEntries()
    // The runner has one entry, its organisation's; the revision in use once the sync is done (null: none yet)
    const result = results[0]
    if (result?.outcome === 'error') deps.platform.logger?.warn(`SKILLS: Skills Library sync failed: ${result.error?.code ?? 'error'}`)
    return { revision: result?.sha ?? null }
  })

  // Get all skills for a workspace (and optionally project-level skills from workingDirectory)
  server.handle(RPC_CHANNELS.skills.GET, async (_ctx, workspaceId: string, workingDirectory?: string) => {
    deps.platform.logger?.info(`SKILLS_GET: Loading skills for workspace: ${workspaceId}${workingDirectory ? `, workingDirectory: ${workingDirectory}` : ''}`)
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) {
      deps.platform.logger?.error(`SKILLS_GET: Workspace not found: ${workspaceId}`)
      return []
    }
    // Validate workingDirectory exists on this server — a thin client may pass
    // its local path which doesn't exist on the remote server's filesystem.
    const effectiveWorkingDir = workingDirectory && existsSync(workingDirectory)
      ? workingDirectory
      : undefined
    const { annotateSkillOverrides, globalSkillsDirs, loadAllSkills, projectSkillsDirs, withModeSkillsDirs } = await import('@nexgile/shared/skills')
    // Live reload (SKL-10): a skill added, changed or removed in the global or the folder's
    // `.nexgile/skills` / `.agents/skills` (and their `skills-<mode>` folders, SKL-09) makes the
    // clients list the skills again
    watchSkillFolders(workspace.id, effectiveWorkingDir ?? null, withModeSkillsDirs([
      ...globalSkillsDirs(),
      ...(effectiveWorkingDir ? projectSkillsDirs(effectiveWorkingDir) : []),
    ]).map(entry => entry.dir), () => {
      void pushSkillsChanged(server, workspace.id, workspace.rootPath)
    })
    const skills = loadAllSkills(workspace.rootPath, effectiveWorkingDir)
    deps.platform.logger?.info(`SKILLS_GET: Loaded ${skills.length} skills from ${workspace.rootPath}`)
    // With each skill's Settings → Skills choice (SKL-05): the composer leaves Off skills out
    return annotateSkillOverrides(skills, workspace.rootPath)
  })

  // Settings → Skills (SKL-05): every skill with its choice and uses, the list size and its counts, problems
  server.handle(RPC_CHANNELS.skills.GET_SETTINGS, async (_ctx, workspaceId: string, workingDirectory?: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return null
    const { buildSkillsSettingsView } = await import('@nexgile/shared/skills')
    return buildSkillsSettingsView({
      workspaceRoot: workspace.rootPath,
      projectRoot: workingDirectory && existsSync(workingDirectory) ? workingDirectory : undefined,
      contextWindow: await defaultContextWindow(),
    })
  })

  // Keep a skill's choice in one scope, or forget it (`state: null`); moving it forgets the old scope's
  server.handle(RPC_CHANNELS.skills.SET_OVERRIDE, async (_ctx, workspaceId: string, change: { name: string; scope: string; state: string | null; previousScope?: string }) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error('Workspace not found')
    const { isSkillOverrideState, setSkillOverride } = await import('@nexgile/shared/skills')
    if (!change || typeof change.name !== 'string' || !OVERRIDE_SCOPES.has(change.scope)) throw new Error('Invalid skill choice')
    if (change.state !== null && !isSkillOverrideState(change.state)) throw new Error('Invalid skill choice')
    const scope = change.scope as 'machine' | 'workspace'
    if (change.previousScope && change.previousScope !== scope && OVERRIDE_SCOPES.has(change.previousScope)) {
      setSkillOverride(change.previousScope as 'machine' | 'workspace', change.name, null, workspace.rootPath)
    }
    setSkillOverride(scope, change.name, change.state, workspace.rootPath)
    pushSkillsChanged(server, workspace.id, workspace.rootPath)
  })

  // The "Skill list size": 2,000 to 200,000 characters, or null for automatic
  server.handle(RPC_CHANNELS.skills.SET_LIST_BUDGET, async (_ctx, budget: number | null) => {
    const { setSkillListBudget } = await import('@nexgile/shared/config/storage')
    setSkillListBudget(budget)
  })

  // SKL-07: "Run commands in skills and commands" (on unless turned off)
  server.handle(RPC_CHANNELS.skills.SET_SHELL_ENABLED, async (_ctx, enabled: boolean) => {
    if (typeof enabled !== 'boolean') throw new Error('Invalid value')
    const { setSkillShellEnabled } = await import('@nexgile/shared/config/storage')
    setSkillShellEnabled(enabled)
  })

  // SKL-08: "Suggest skills from my work" (on unless turned off)
  server.handle(RPC_CHANNELS.skills.SET_SUGGESTIONS_ENABLED, async (_ctx, enabled: boolean) => {
    if (typeof enabled !== 'boolean') throw new Error('Invalid value')
    const { setSkillSuggestionsEnabled } = await import('@nexgile/shared/config/storage')
    setSkillSuggestionsEnabled(enabled)
  })

  // Add Skill → Write it myself: a skill folder with a stub SKILL.md
  server.handle(RPC_CHANNELS.skills.CREATE, async (_ctx, workspaceId: string, input: { name: string; description: string; location: string; workingDirectory?: string }) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error('Workspace not found')
    if (!input || !CREATE_LOCATIONS.has(input.location)) throw new Error('Invalid skill location')
    const { createSkillStub } = await import('@nexgile/shared/skills')
    const projectRoot = input.workingDirectory && existsSync(input.workingDirectory) ? input.workingDirectory : undefined
    const file = createSkillStub({
      name: String(input.name ?? ''),
      description: String(input.description ?? ''),
      location: input.location as 'workspace' | 'global' | 'project',
      workspaceRoot: workspace.rootPath,
      projectRoot,
    })
    deps.platform.logger?.info(`SKILLS_CREATE: ${file}`)
    pushSkillsChanged(server, workspace.id, workspace.rootPath)
    return { file }
  })

  // Delete a skill of any location but a plugin's (the page confirms first)
  server.handle(RPC_CHANNELS.skills.DELETE_AT, async (_ctx, workspaceId: string, input: { slug: string; source: string; workingDirectory?: string }) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error('Workspace not found')
    if (!input || typeof input.slug !== 'string' || !CREATE_LOCATIONS.has(input.source)) return false
    const { deleteSkillAt } = await import('@nexgile/shared/skills')
    const projectRoot = input.workingDirectory && existsSync(input.workingDirectory) ? input.workingDirectory : undefined
    const deleted = deleteSkillAt({ slug: input.slug, source: input.source as 'workspace' | 'global' | 'project', workspaceRoot: workspace.rootPath, projectRoot })
    if (deleted) {
      deps.platform.logger?.info(`Deleted skill: ${input.slug} (${input.source})`)
      pushSkillsChanged(server, workspace.id, workspace.rootPath)
    }
    return deleted
  })

  // Mode availability (SKL-09): the modes a skill is offered in, written to its SKILL.md
  server.handle(RPC_CHANNELS.skills.SET_MODES, async (_ctx, workspaceId: string, input: { slug: string; source: string; workingDirectory?: string; modeSlugs?: unknown }) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error('Workspace not found')
    if (!input || typeof input.slug !== 'string' || !CREATE_LOCATIONS.has(input.source)) return false
    const modeSlugs = Array.isArray(input.modeSlugs)
      ? input.modeSlugs.filter((slug): slug is string => typeof slug === 'string' && /^[a-zA-Z0-9-]+$/.test(slug))
      : undefined
    const { updateSkillModes } = await import('@nexgile/shared/skills')
    const projectRoot = input.workingDirectory && existsSync(input.workingDirectory) ? input.workingDirectory : undefined
    const updated = updateSkillModes({ slug: input.slug, source: input.source as 'workspace' | 'global' | 'project', workspaceRoot: workspace.rootPath, projectRoot, modeSlugs })
    if (updated) {
      deps.platform.logger?.info(`Skill modes: ${input.slug} (${input.source}) → ${modeSlugs?.length ? modeSlugs.join(', ') : 'any mode'}`)
      pushSkillsChanged(server, workspace.id, workspace.rootPath)
    }
    return updated
  })

  // Get files in a skill directory
  server.handle(RPC_CHANNELS.skills.GET_FILES, async (_ctx, workspaceId: string, skillSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) {
      deps.platform.logger?.error(`SKILLS_GET_FILES: Workspace not found: ${workspaceId}`)
      return []
    }

    // The name of one skill: a path would list any folder of the computer
    if (!isFolderName(skillSlug)) return []

    const { getWorkspaceSkillsPath } = await import('@nexgile/shared/workspaces')

    const skillsDir = getWorkspaceSkillsPath(workspace.rootPath)
    const skillDir = join(skillsDir, skillSlug)

    function scanDirectory(dirPath: string): SkillFile[] {
      try {
        const entries = readdirSync(dirPath, { withFileTypes: true })
        return entries
          .filter(entry => !entry.name.startsWith('.')) // Skip hidden files
          .map(entry => {
            const fullPath = join(dirPath, entry.name)
            if (entry.isDirectory()) {
              return {
                name: entry.name,
                type: 'directory' as const,
                children: scanDirectory(fullPath),
              }
            } else {
              const stats = statSync(fullPath)
              return {
                name: entry.name,
                type: 'file' as const,
                size: stats.size,
              }
            }
          })
          .sort((a, b) => {
            // Directories first, then files
            if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
            return a.name.localeCompare(b.name)
          })
      } catch (err) {
        deps.platform.logger?.error(`SKILLS_GET_FILES: Error scanning ${dirPath}:`, err)
        return []
      }
    }

    return scanDirectory(skillDir)
  })

  // Delete a skill from a workspace
  server.handle(RPC_CHANNELS.skills.DELETE, async (_ctx, workspaceId: string, skillSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error('Workspace not found')

    const { deleteSkill } = await import('@nexgile/shared/skills')
    deleteSkill(workspace.rootPath, skillSlug)
    deps.platform.logger?.info(`Deleted skill: ${skillSlug}`)
  })

  // Open skill SKILL.md in editor
  server.handle(RPC_CHANNELS.skills.OPEN_EDITOR, async (_ctx, workspaceId: string, skillSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error('Workspace not found')

    const { getWorkspaceSkillsPath } = await import('@nexgile/shared/workspaces')

    const skillsDir = getWorkspaceSkillsPath(workspace.rootPath)
    const skillFile = join(skillsDir, requireFolderName(skillSlug, 'skill'), 'SKILL.md')
    await deps.platform.openPath?.(skillFile)
  })

  // Open skill folder in Finder/Explorer
  server.handle(RPC_CHANNELS.skills.OPEN_FINDER, async (_ctx, workspaceId: string, skillSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error('Workspace not found')

    const { getWorkspaceSkillsPath } = await import('@nexgile/shared/workspaces')

    const skillsDir = getWorkspaceSkillsPath(workspace.rootPath)
    const skillDir = join(skillsDir, requireFolderName(skillSlug, 'skill'))
    await deps.platform.showItemInFolder?.(skillDir)
  })

  // Skills Marketplace (SKL-01): one page of the Official or Community tab
  server.handle(RPC_CHANNELS.skills.MARKETPLACE_SEARCH, async (_ctx, workspaceId: string, query: SkillsMarketplaceQuery): Promise<SkillsMarketplacePage> => {
    const tab = query?.tab === 'community' ? 'community' : 'official'
    const { searchSkillsMarketplace, markInstalledSkills, rememberMarketplaceSkills, listMarketplaceInstalls, annotateMarketplaceInstalls, tabAllowed, markNotAllowed } = await import('@nexgile/shared/skills/marketplace')
    const { currentSkillsPolicy } = await import('@nexgile/shared/skills')
    const githubToken = await readGithubToken()
    // A catalog the skills policy turned off is not asked at all (SKL-04)
    const decision = currentSkillsPolicy()
    if (!tabAllowed(decision, tab)) return { tab, skills: [], sources: [], status: 'ok', githubToken: !!githubToken, turnedOff: true }
    const result = await searchSkillsMarketplace({
      tab,
      query: typeof query?.query === 'string' ? query.query.slice(0, 200) : undefined,
      cursor: typeof query?.cursor === 'string' ? query.cursor : undefined,
      refresh: query?.refresh === true,
      githubToken,
    })
    // A preview or install names a skill by its key; the location stays on this side (SKL-02)
    rememberMarketplaceSkills(result.skills)
    const workspace = getWorkspaceByNameOrId(workspaceId)
    let skills = result.skills
    if (workspace) {
      const { loadAllSkills } = await import('@nexgile/shared/skills')
      const workingDirectory = query?.workingDirectory && existsSync(query.workingDirectory) ? query.workingDirectory : undefined
      const installed = loadAllSkills(workspace.rootPath, workingDirectory)
      // Built-in and organisation skills are not marketplace installs (SKL-06)
      const installable = installed.flatMap(skill => (skill.source === 'builtin' || skill.source === 'org' ? [] : [{ slug: skill.slug, name: skill.metadata.name, source: skill.source }]))
      skills = markInstalledSkills(skills, installable)
    }
    // Marketplace installs (SKL-03): their scopes, and Modified locally, by location
    skills = annotateMarketplaceInstalls(skills, await listMarketplaceInstalls({ projectRoot: existingFolder(query?.workingDirectory) }))
    // Entries the skills policy does not allow: preview only (SKL-04)
    skills = markNotAllowed(skills, decision)
    return { tab, ...result, skills, githubToken: !!githubToken }
  })

  server.handle(RPC_CHANNELS.skills.MARKETPLACE_SET_GITHUB_TOKEN, async (_ctx, token: string | null) => {
    const { getCredentialManager } = await import('@nexgile/shared/credentials')
    const { invalidateSkillsCatalogCache } = await import('@nexgile/shared/skills/marketplace')
    const value = typeof token === 'string' ? token.trim() : ''
    // Another character cannot be sent in a header: every catalogue would then look offline.
    if (value && !/^[\x21-\x7e]+$/.test(value)) throw new Error('This is not a GitHub token: it has a space or a character that a token cannot have.')
    if (value) await getCredentialManager().set(GITHUB_TOKEN_ID, { value })
    else await getCredentialManager().delete(GITHUB_TOKEN_ID)
    invalidateSkillsCatalogCache()
    return { githubToken: !!value }
  })

  // Skill detail preview (SKL-02): pinned to a commit, files downloaded to a temp folder only
  server.handle(RPC_CHANNELS.skills.MARKETPLACE_DETAIL, async (ctx, key: string, workingDirectory?: string, requestId?: string): Promise<SkillDetailResult> => {
    const { resolveSkillDetail, findMarketplaceSkill } = await import('@nexgile/shared/skills/marketplace')
    const id = typeof key === 'string' ? key : ''
    // An installed skill whose catalog did not load is found through its marker
    if (id) findMarketplaceSkill(id, { projectRoot: existingFolder(workingDirectory) })
    const session = startScanSession(server, ctx.clientId, requestId)
    try {
      return await resolveSkillDetail(id, { token: await readGithubToken(), signal: session.signal, onScanProgress: session.onScanProgress })
    } finally {
      session.end()
    }
  })

  // Cancel stops the downloads and the scan; the request then answers that nothing was installed (SKL-04)
  server.handle(RPC_CHANNELS.skills.MARKETPLACE_SCAN_CANCEL, async (_ctx, requestId: string) => {
    const controller = typeof requestId === 'string' ? runningScans.get(requestId) : undefined
    if (controller) {
      runningScans.delete(requestId)
      controller.abort()
    }
  })

  // The organisation's skills policy (SKL-04): what it turns off and what it keeps out of this folder
  server.handle(RPC_CHANNELS.skills.GET_POLICY, async (_ctx, workspaceId: string, workingDirectory?: string): Promise<SkillsPolicySummary> => {
    const { buildSkillsPolicySummary, loadAllSkills } = await import('@nexgile/shared/skills')
    const workspace = getWorkspaceByNameOrId(workspaceId)
    const projectRoot = existingFolder(workingDirectory)
    const location = await skillsPolicyLocation()
    return buildSkillsPolicySummary({
      workspaceRoot: workspace?.rootPath ?? '',
      projectRoot,
      ...(location ? { location } : {}),
      loaded: workspace ? loadAllSkills(workspace.rootPath, projectRoot) : [],
    })
  })

  // Install / update / uninstall a marketplace skill (SKL-03); the windows then see the new skill list
  const runInstallOp = async (clientId: string, op: 'install' | 'update' | 'uninstall', workspaceId: string, request: SkillInstallRequest): Promise<SkillInstallResult> => {
    const marketplace = await import('@nexgile/shared/skills/marketplace')
    const fn = op === 'install' ? marketplace.installMarketplaceSkill : op === 'update' ? marketplace.updateMarketplaceSkill : marketplace.uninstallMarketplaceSkill
    const session = startScanSession(server, clientId, request?.requestId)
    let result: SkillInstallResult
    try {
      result = await fn(request, { projectRoot: existingFolder(request?.workingDirectory), token: await readGithubToken(), signal: session.signal, onScanProgress: session.onScanProgress })
    } finally {
      session.end()
    }
    deps.platform.logger?.info(`SKILLS_MARKETPLACE_${op.toUpperCase()}: ${result.ok ? `${result.name} (${result.scope}) ${result.skillPath}` : `${result.key} failed: ${result.error.code}`}`)
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (result.ok && workspace) await pushSkillsChanged(server, workspace.id, workspace.rootPath)
    return result
  }
  server.handle(RPC_CHANNELS.skills.MARKETPLACE_INSTALL, (ctx, workspaceId: string, request: SkillInstallRequest) => runInstallOp(ctx.clientId, 'install', workspaceId, request))
  server.handle(RPC_CHANNELS.skills.MARKETPLACE_UPDATE, (ctx, workspaceId: string, request: SkillInstallRequest) => runInstallOp(ctx.clientId, 'update', workspaceId, request))
  server.handle(RPC_CHANNELS.skills.MARKETPLACE_UNINSTALL, (ctx, workspaceId: string, request: SkillInstallRequest) => runInstallOp(ctx.clientId, 'uninstall', workspaceId, request))

  server.handle(RPC_CHANNELS.skills.MARKETPLACE_INSTALLED, async (_ctx, _workspaceId: string, options?: { workingDirectory?: string; checkRemote?: boolean }): Promise<MarketplaceInstallState[]> => {
    const { listMarketplaceInstalls } = await import('@nexgile/shared/skills/marketplace')
    return listMarketplaceInstalls({ projectRoot: existingFolder(options?.workingDirectory), checkRemote: options?.checkRemote === true, token: await readGithubToken() })
  })

  server.handle(RPC_CHANNELS.skills.MARKETPLACE_RESOLVE_URL, async (_ctx, url: string): Promise<SkillResolveUrlResult> => {
    const { resolveGitHubSkillUrl } = await import('@nexgile/shared/skills/marketplace')
    return resolveGitHubSkillUrl(typeof url === 'string' ? url.slice(0, 2000) : '', { token: await readGithubToken() })
  })
}
