import { join } from 'path'
import { existsSync, readdirSync, statSync } from 'fs'
import { RPC_CHANNELS, type SkillFile } from '@nexgile/shared/protocol'
import type { MarketplaceInstallState, SkillDetailResult, SkillInstallRequest, SkillInstallResult, SkillResolveUrlResult, SkillsMarketplacePage, SkillsMarketplaceQuery } from '@nexgile/shared/skills/marketplace/types'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.skills.GET,
  RPC_CHANNELS.skills.GET_FILES,
  RPC_CHANNELS.skills.DELETE,
  RPC_CHANNELS.skills.OPEN_EDITOR,
  RPC_CHANNELS.skills.OPEN_FINDER,
  RPC_CHANNELS.skills.GET_SETTINGS,
  RPC_CHANNELS.skills.SET_OVERRIDE,
  RPC_CHANNELS.skills.SET_LIST_BUDGET,
  RPC_CHANNELS.skills.CREATE,
  RPC_CHANNELS.skills.DELETE_AT,
  RPC_CHANNELS.skills.MARKETPLACE_SEARCH,
  RPC_CHANNELS.skills.MARKETPLACE_SET_GITHUB_TOKEN,
  RPC_CHANNELS.skills.MARKETPLACE_DETAIL,
  RPC_CHANNELS.skills.MARKETPLACE_INSTALL,
  RPC_CHANNELS.skills.MARKETPLACE_UPDATE,
  RPC_CHANNELS.skills.MARKETPLACE_UNINSTALL,
  RPC_CHANNELS.skills.MARKETPLACE_INSTALLED,
  RPC_CHANNELS.skills.MARKETPLACE_RESOLVE_URL,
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
async function pushSkillsChanged(server: RpcServer, workspaceId: string, workspaceRoot: string): Promise<void> {
  const { annotateSkillOverrides, invalidateSkillsCache, loadAllSkills } = await import('@nexgile/shared/skills')
  invalidateSkillsCache()
  pushTyped(server, RPC_CHANNELS.skills.CHANGED, { to: 'workspace', workspaceId }, workspaceId, annotateSkillOverrides(loadAllSkills(workspaceRoot), workspaceRoot))
}

const OVERRIDE_SCOPES = new Set(['machine', 'workspace'])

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

export function registerSkillsHandlers(server: RpcServer, deps: HandlerDeps): void {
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
    const { annotateSkillOverrides, loadAllSkills } = await import('@nexgile/shared/skills')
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

  // Get files in a skill directory
  server.handle(RPC_CHANNELS.skills.GET_FILES, async (_ctx, workspaceId: string, skillSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) {
      deps.platform.logger?.error(`SKILLS_GET_FILES: Workspace not found: ${workspaceId}`)
      return []
    }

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
    const skillFile = join(skillsDir, skillSlug, 'SKILL.md')
    await deps.platform.openPath?.(skillFile)
  })

  // Open skill folder in Finder/Explorer
  server.handle(RPC_CHANNELS.skills.OPEN_FINDER, async (_ctx, workspaceId: string, skillSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error('Workspace not found')

    const { getWorkspaceSkillsPath } = await import('@nexgile/shared/workspaces')

    const skillsDir = getWorkspaceSkillsPath(workspace.rootPath)
    const skillDir = join(skillsDir, skillSlug)
    await deps.platform.showItemInFolder?.(skillDir)
  })

  // Skills Marketplace (SKL-01): one page of the Official or Community tab
  server.handle(RPC_CHANNELS.skills.MARKETPLACE_SEARCH, async (_ctx, workspaceId: string, query: SkillsMarketplaceQuery): Promise<SkillsMarketplacePage> => {
    const tab = query?.tab === 'community' ? 'community' : 'official'
    const { searchSkillsMarketplace, markInstalledSkills, rememberMarketplaceSkills, listMarketplaceInstalls, annotateMarketplaceInstalls } = await import('@nexgile/shared/skills/marketplace')
    const githubToken = await readGithubToken()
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
      skills = markInstalledSkills(skills, installed.map(skill => ({ slug: skill.slug, name: skill.metadata.name, source: skill.source })))
    }
    // Marketplace installs (SKL-03): their scopes, and Modified locally, by location
    skills = annotateMarketplaceInstalls(skills, await listMarketplaceInstalls({ projectRoot: existingFolder(query?.workingDirectory) }))
    return { tab, ...result, skills, githubToken: !!githubToken }
  })

  server.handle(RPC_CHANNELS.skills.MARKETPLACE_SET_GITHUB_TOKEN, async (_ctx, token: string | null) => {
    const { getCredentialManager } = await import('@nexgile/shared/credentials')
    const { invalidateSkillsCatalogCache } = await import('@nexgile/shared/skills/marketplace')
    const value = typeof token === 'string' ? token.trim() : ''
    if (value) await getCredentialManager().set(GITHUB_TOKEN_ID, { value })
    else await getCredentialManager().delete(GITHUB_TOKEN_ID)
    invalidateSkillsCatalogCache()
    return { githubToken: !!value }
  })

  // Skill detail preview (SKL-02): pinned to a commit, files downloaded to a temp folder only
  server.handle(RPC_CHANNELS.skills.MARKETPLACE_DETAIL, async (_ctx, key: string, workingDirectory?: string): Promise<SkillDetailResult> => {
    const { resolveSkillDetail, findMarketplaceSkill } = await import('@nexgile/shared/skills/marketplace')
    const id = typeof key === 'string' ? key : ''
    // An installed skill whose catalog did not load is found through its marker
    if (id) findMarketplaceSkill(id, { projectRoot: existingFolder(workingDirectory) })
    return resolveSkillDetail(id, { token: await readGithubToken() })
  })

  // Install / update / uninstall a marketplace skill (SKL-03); the windows then see the new skill list
  const runInstallOp = async (op: 'install' | 'update' | 'uninstall', workspaceId: string, request: SkillInstallRequest): Promise<SkillInstallResult> => {
    const marketplace = await import('@nexgile/shared/skills/marketplace')
    const fn = op === 'install' ? marketplace.installMarketplaceSkill : op === 'update' ? marketplace.updateMarketplaceSkill : marketplace.uninstallMarketplaceSkill
    const result = await fn(request, { projectRoot: existingFolder(request?.workingDirectory), token: await readGithubToken() })
    deps.platform.logger?.info(`SKILLS_MARKETPLACE_${op.toUpperCase()}: ${result.ok ? `${result.name} (${result.scope}) ${result.skillPath}` : `${result.key} failed: ${result.error.code}`}`)
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (result.ok && workspace) await pushSkillsChanged(server, workspace.id, workspace.rootPath)
    return result
  }
  server.handle(RPC_CHANNELS.skills.MARKETPLACE_INSTALL, (_ctx, workspaceId: string, request: SkillInstallRequest) => runInstallOp('install', workspaceId, request))
  server.handle(RPC_CHANNELS.skills.MARKETPLACE_UPDATE, (_ctx, workspaceId: string, request: SkillInstallRequest) => runInstallOp('update', workspaceId, request))
  server.handle(RPC_CHANNELS.skills.MARKETPLACE_UNINSTALL, (_ctx, workspaceId: string, request: SkillInstallRequest) => runInstallOp('uninstall', workspaceId, request))

  server.handle(RPC_CHANNELS.skills.MARKETPLACE_INSTALLED, async (_ctx, _workspaceId: string, options?: { workingDirectory?: string; checkRemote?: boolean }): Promise<MarketplaceInstallState[]> => {
    const { listMarketplaceInstalls } = await import('@nexgile/shared/skills/marketplace')
    return listMarketplaceInstalls({ projectRoot: existingFolder(options?.workingDirectory), checkRemote: options?.checkRemote === true, token: await readGithubToken() })
  })

  server.handle(RPC_CHANNELS.skills.MARKETPLACE_RESOLVE_URL, async (_ctx, url: string): Promise<SkillResolveUrlResult> => {
    const { resolveGitHubSkillUrl } = await import('@nexgile/shared/skills/marketplace')
    return resolveGitHubSkillUrl(typeof url === 'string' ? url.slice(0, 2000) : '', { token: await readGithubToken() })
  })
}
