/**
 * The cloud workspace's engine workspace and its projects (RUN-03 step 7). Load it only after `NEXGILE_CONFIG_DIR`
 * points at the runner's folder: the engine reads the folder once, when its modules load.
 *
 * - When the config folder lists no workspace: `addWorkspace({ name, rootPath: <config>/workspaces/cloud })`, made
 *   active. A config folder that already lists one (a restart, an earlier runner version that rooted it at
 *   `NEXGILE_WORKSPACE_ROOT`, or one seeded with `scripts/dev-workspace.ts`) keeps it.
 * - The workspace's name is the platform's: a rename there reaches the engine at the next start.
 * - The workspace's default working directory, set when it has none, is where new sessions start: the checkout when the
 *   workspace has one repository (the folder its owner trusted), else `NEXGILE_WORKSPACE_ROOT`, among the checkouts. The
 *   runner's path checks (RUN-10) cover both.
 * - One project per connected repository, made once (`repository-projects.json` in the workspace's folder names those
 *   that had theirs), named after the repository, with "Threads open pull requests on GitHub" on (absent means on). A
 *   project the person deleted or gave another folder does not come back at the next start.
 *
 * Idempotent: a second start creates nothing.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { saveFileSync } from '@nexgile/shared/utils/files'
import { basename, join, resolve } from 'node:path'
import { logEvent } from '../log.ts'

export interface BootstrapResult {
  workspaceId: string
  rootPath: string
  created: boolean
  projectsCreated: string[]
}

const HAD_PROJECT_FILE = 'repository-projects.json'

/** The checkouts that had their project made; none when the file is missing or cannot be read. */
function readHadProject(rootPath: string): Set<string> {
  const file = join(rootPath, HAD_PROJECT_FILE)
  if (!existsSync(file)) return new Set()
  try {
    const { folders } = JSON.parse(readFileSync(file, 'utf8')) as { folders?: unknown }
    return new Set(Array.isArray(folders) ? folders.filter((f): f is string => typeof f === 'string') : [])
  } catch {
    return new Set()
  }
}

export async function bootstrapCloudWorkspace(opts: {
  name: string
  configDir: string
  workspaceRoot: string
  repositories: Array<{ nameWithOwner: string; path: string }>
}): Promise<BootstrapResult> {
  const { addWorkspace, ensureConfigDir, loadStoredConfig, saveConfig, setActiveWorkspace } = await import('@nexgile/shared/config')
  const { loadWorkspaceConfig, saveWorkspaceConfig } = await import('@nexgile/shared/workspaces')
  const { createProject, loadWorkspaceProjects } = await import('@nexgile/shared/projects')

  ensureConfigDir()
  const stored = loadStoredConfig()
  let workspace = stored?.workspaces?.find(w => w.id === stored.activeWorkspaceId) ?? stored?.workspaces?.[0]
  let created = false
  if (!workspace) {
    if (!stored) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null })
    const root = join(opts.configDir, 'workspaces', 'cloud')
    mkdirSync(root, { recursive: true, mode: 0o700 })
    workspace = addWorkspace({ name: opts.name.slice(0, 200) || 'Cloud workspace', rootPath: root })
    setActiveWorkspace(workspace.id)
    created = true
  }
  mkdirSync(opts.workspaceRoot, { recursive: true, mode: 0o700 })

  const config = loadWorkspaceConfig(workspace.rootPath)
  if (config) {
    const name = opts.name.slice(0, 200) || config.name
    const workingDirectory = config.defaults?.workingDirectory
      ?? (opts.repositories.length === 1 ? resolve(opts.repositories[0]!.path) : opts.workspaceRoot)
    if (name !== config.name || workingDirectory !== config.defaults?.workingDirectory) {
      saveWorkspaceConfig(workspace.rootPath, { ...config, name, defaults: { ...config.defaults, workingDirectory } })
    }
  }

  const projects = loadWorkspaceProjects(workspace.rootPath)
  const byDir = new Set(projects.map(p => p.config.workingDirectory).filter((d): d is string => !!d).map(d => resolve(d)))
  const names = new Set(projects.map(p => p.config.name.toLowerCase()))
  const hadProject = readHadProject(workspace.rootPath)
  const known = hadProject.size
  const projectsCreated: string[] = []
  for (const repo of opts.repositories) {
    const dir = resolve(repo.path)
    if (byDir.has(dir)) hadProject.add(dir)
    if (hadProject.has(dir)) continue
    const short = basename(repo.nameWithOwner)
    const name = names.has(short.toLowerCase()) ? repo.nameWithOwner : short
    createProject(workspace.rootPath, { name, workingDirectory: dir })
    hadProject.add(dir)
    names.add(name.toLowerCase())
    projectsCreated.push(repo.nameWithOwner)
  }
  if (hadProject.size !== known) saveFileSync(join(workspace.rootPath, HAD_PROJECT_FILE), `${JSON.stringify({ folders: [...hadProject] }, null, 2)}\n`)
  logEvent('github.workspace', { result: 'ok', workspace: created ? 'created' : 'existing', id: workspace.id, projectsCreated: projectsCreated.length })
  return { workspaceId: workspace.id, rootPath: workspace.rootPath, created, projectsCreated }
}
