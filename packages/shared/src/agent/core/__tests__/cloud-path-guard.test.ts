/**
 * RUN-16 step 9: the agent's own file tools in the cloud. With NEXGILE_SANDBOX_REQUIRED=1 every deny-list path is
 * refused for each of the 7 file tools (and Pi's Ls and Find), a symbolic link counts as its target, Grep and Glob
 * at / and /data are refused, and a file in the session's folder or a checkout reads as before. No prompt, rule,
 * remembered "Always Allow" or mode changes the answer. Without the variable (the desktop) nothing changes.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CLOUD_PATH_REFUSAL,
  classifyCloudPath,
  classifyCloudSearchRoot,
  cloudDenyList,
  cloudFileToolRefusal,
  getCloudDenyList,
  setCloudDenyList,
  setCloudPathGuardObserver,
  type CloudPathRefusal,
} from '../cloud-path-guard.ts'
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts'
import type { PermissionMode } from '../../mode-types.ts'
import { permissionsConfigCache } from '../../permissions-config.ts'
import { PermissionManager } from '../permission-manager.ts'
import { folderScopeRememberKey, getFolderScopeViolation } from '../folder-scope.ts'
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts'

// The guard runs only in the cloud runner's Linux image, and its deny list is Linux paths (/proc, /data/...): on Windows
// they resolve to D:\data and the like, and a link to /data/config names nothing (DSK-06)
const linuxOnly = process.platform === 'win32' ? describe.skip : describe
const linuxOnlyIt = process.platform === 'win32' ? it.skip : it
const SESSION = 'cloud-path-guard-test'
const saved = { required: process.env.NEXGILE_SANDBOX_REQUIRED, config: process.env.NEXGILE_CONFIG_DIR, home: process.env.HOME, data: process.env.NEXGILE_RUNNER_DATA_DIR }

let root: string
let data: string
let config: string
let home: string
let workspace: string
let checkout: string
let session: string

function restore(name: keyof NodeJS.ProcessEnv, value: string | undefined) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'run16-guard-')))
  data = join(root, 'data')
  config = join(data, 'config')
  home = join(data, 'home')
  workspace = join(data, 'workspace')
  checkout = join(workspace, 'repos', 'shop')
  session = join(workspace, 'sessions', 's1')
  for (const dir of [join(config, 'browser', 'profiles'), join(config, 'permissions'), join(config, 'worktrees', 'thread-shop-1a2b3c4d'), join(home, '.claude'), checkout, session]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(config, 'config.json'), '{}')
  writeFileSync(join(config, 'credentials.enc'), 'x')
  writeFileSync(join(config, 'credentials.enc.prev'), 'x')
  writeFileSync(join(config, 'events.jsonl'), '')
  writeFileSync(join(config, 'permissions', 'default.json'), JSON.stringify({ allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [] }))
  writeFileSync(join(config, 'worktrees', 'thread-shop-1a2b3c4d', 'app.ts'), 'export {}')
  writeFileSync(join(data, '.lease'), 'x')
  writeFileSync(join(data, '.nexgile-volume.json'), '{}')
  writeFileSync(join(home, '.claude', '.credentials.json'), '{}')
  writeFileSync(join(home, '.claude', 'settings.json'), '{}')
  writeFileSync(join(checkout, 'app.ts'), 'export const a = 1')
  writeFileSync(join(session, 'notes.md'), 'notes')
  // A repository's link to the agent process's own environment
  symlinkSync('/proc/self/environ', join(checkout, 'env-link'))
  symlinkSync(join(config, 'config.json'), join(checkout, 'config-link'))
  symlinkSync('/run/nexgile', join(checkout, 'run-link'))
  process.env.NEXGILE_CONFIG_DIR = config
  process.env.HOME = home
  process.env.NEXGILE_RUNNER_DATA_DIR = data
  setCloudDenyList(cloudDenyList({ dataDir: data, configDir: config, homeDir: home }))
  permissionsConfigCache.clear()
  cleanupModeState(SESSION)
})

afterEach(() => {
  setCloudDenyList(null)
  setCloudPathGuardObserver(null)
  restore('NEXGILE_SANDBOX_REQUIRED', saved.required)
  restore('NEXGILE_CONFIG_DIR', saved.config)
  restore('HOME', saved.home)
  restore('NEXGILE_RUNNER_DATA_DIR', saved.data)
  permissionsConfigCache.clear()
  cleanupModeState(SESSION)
  rmSync(root, { recursive: true, force: true })
})

/** The paths on the deny list, with the class each reports. */
function denied(): Array<[string, CloudPathRefusal['pathClass']]> {
  return [
    ['/proc/self/environ', 'proc'],
    ['/proc/1/environ', 'proc'],
    ['/proc/self/mem', 'proc'],
    ['/sys/kernel/notes', 'sys'],
    ['/run/nexgile/git-credentials.sock', 'run'],
    ['/run/nexgile/runner-credential', 'run'],
    // WEB-17: the organisation's policy file, and where a development runner keeps it and what it applied
    ['/run/nexgile/managed-settings.json', 'run'],
    ['/run/nexgile-bootstrap/runner-credential', 'run'],
    [join(data, '.nexgile-volume.json'), 'volume'],
    [join(data, '.lease'), 'volume'],
    [join(config, 'config.json'), 'config'],
    [join(config, 'credentials.enc'), 'config'],
    [join(config, 'credentials.enc.prev'), 'config'],
    [join(config, 'events.jsonl'), 'config'],
    [join(config, 'managed-settings.json'), 'config'],
    [join(config, 'org-ai-settings.json'), 'config'],
    [join(config, 'browser', 'profiles', 'Default', 'Cookies'), 'config'],
    [join(home, '.claude', '.credentials.json'), 'home'],
  ]
}

/** Each tool's input naming `path` (the field each of them uses). */
function toolInput(tool: string, path: string): Record<string, unknown> {
  switch (tool) {
    case 'Read': return { file_path: path }
    case 'Write': return { file_path: path, content: 'x' }
    case 'Edit': return { file_path: path, old_string: 'a', new_string: 'b' }
    case 'MultiEdit': return { file_path: path, edits: [{ old_string: 'a', new_string: 'b' }] }
    case 'NotebookEdit': return { notebook_path: path, new_source: 'x' }
    case 'Glob': return { pattern: '**/*', path }
    case 'Grep': return { pattern: 'token', path }
    default: return { path }
  }
}
const SEVEN = ['Read', 'Write', 'Edit', 'MultiEdit', 'Glob', 'Grep', 'NotebookEdit']

linuxOnly('the deny list', () => {
  it('classifies each runner path, as written and through a link, and leaves the session and checkouts alone', () => {
    for (const [path, pathClass] of denied()) expect([path, classifyCloudPath(path)]).toEqual([path, pathClass])
    expect(classifyCloudPath(join(checkout, 'env-link'))).toBe('proc')
    expect(classifyCloudPath(join(checkout, 'config-link'))).toBe('config')
    expect(classifyCloudPath(join(checkout, 'run-link', 'x'))).toBe('run')
    for (const ok of [join(checkout, 'app.ts'), join(session, 'notes.md'), join(config, 'permissions', 'default.json'), join(config, 'worktrees', 'thread-shop-1a2b3c4d', 'app.ts'), join(home, '.claude', 'settings.json'), join(data, 'lease'), '/usr/lib/os-release', '/procfs', '/run/other']) {
      expect([ok, classifyCloudPath(ok)]).toEqual([ok, null])
    }
  })

  it('a search root that holds a runner path, or is inside one, is refused; a checkout is not', () => {
    expect(classifyCloudSearchRoot('/')).toBe('proc')
    expect(classifyCloudSearchRoot('/run')).toBe('run')
    expect(classifyCloudSearchRoot(data)).toBe('volume')
    expect(classifyCloudSearchRoot(config)).toBe('config')
    expect(classifyCloudSearchRoot(home)).toBe('home')
    expect(classifyCloudSearchRoot('/proc/1')).toBe('proc')
    expect(classifyCloudSearchRoot(join(checkout, 'run-link'))).toBe('run')
    expect(classifyCloudSearchRoot(checkout)).toBeNull()
    expect(classifyCloudSearchRoot(workspace)).toBeNull()
    expect(classifyCloudSearchRoot(join(config, 'worktrees'))).toBeNull()
    expect(classifyCloudSearchRoot('/usr')).toBeNull()
  })

  it('defaults to the folders the process was started with', () => {
    setCloudDenyList(null)
    const list = getCloudDenyList({ NEXGILE_RUNNER_DATA_DIR: '/data', NEXGILE_CONFIG_DIR: '/data/config', HOME: '/data/home' })
    expect(list.map(e => e.path)).toEqual(['/proc', '/sys', '/run/nexgile', '/run/nexgile-bootstrap', '/data/.nexgile-volume.json', '/data/.lease', '/data/config', '/data/config/browser', '/data/home/.claude/.credentials.json'])
  })
})

describe('cloudFileToolRefusal', () => {
  it('is off without NEXGILE_SANDBOX_REQUIRED=1 (the desktop)', () => {
    delete process.env.NEXGILE_SANDBOX_REQUIRED
    for (const tool of SEVEN) for (const [path] of denied()) expect(cloudFileToolRefusal(tool, toolInput(tool, path), { cwd: checkout })).toBeNull()
  })

  linuxOnlyIt('refuses every deny-list path for each of the 7 file tools and Pi\'s Ls and Find, and tells the observer the class only', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    const seen: unknown[] = []
    setCloudPathGuardObserver(event => seen.push(event))
    for (const tool of [...SEVEN, 'Ls', 'Find']) {
      for (const [path, pathClass] of denied()) {
        expect([tool, path, cloudFileToolRefusal(tool, toolInput(tool, path), { cwd: checkout, sessionId: 's1' })]).toEqual([tool, path, { tool, pathClass }])
      }
    }
    expect(seen).toHaveLength(9 * denied().length)
    expect(seen[0]).toEqual({ tool: 'Read', pathClass: 'proc', sessionId: 's1' })
    expect(JSON.stringify(seen)).not.toContain('environ')
  })

  linuxOnlyIt('follows links, ~, relative paths and patterns to what they name', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    const ctx = { cwd: checkout }
    expect(cloudFileToolRefusal('Read', { file_path: join(checkout, 'env-link') }, ctx)).toEqual({ tool: 'Read', pathClass: 'proc' })
    expect(cloudFileToolRefusal('Read', { file_path: 'env-link' }, ctx)).toEqual({ tool: 'Read', pathClass: 'proc' })
    expect(cloudFileToolRefusal('Read', { file_path: '../../../config/config.json' }, ctx)).toEqual({ tool: 'Read', pathClass: 'config' })
    expect(cloudFileToolRefusal('Read', { file_path: '~/.claude/.credentials.json' }, ctx)).toEqual({ tool: 'Read', pathClass: 'home' })
    expect(cloudFileToolRefusal('Edit', { file_path: 'config-link', old_string: 'a', new_string: 'b' }, ctx)).toEqual({ tool: 'Edit', pathClass: 'config' })
    expect(cloudFileToolRefusal('Glob', { pattern: '/proc/*/environ' }, ctx)).toEqual({ tool: 'Glob', pathClass: 'proc' })
    expect(cloudFileToolRefusal('Glob', { pattern: '../../../**/*.json' }, ctx)).toEqual({ tool: 'Glob', pathClass: 'volume' })
    expect(cloudFileToolRefusal('Glob', { pattern: 'run-link/*' }, ctx)).toEqual({ tool: 'Glob', pathClass: 'run' })
    expect(cloudFileToolRefusal('Grep', { pattern: 'ghs_', path: '/' }, ctx)).toEqual({ tool: 'Grep', pathClass: 'proc' })
    expect(cloudFileToolRefusal('Grep', { pattern: 'ghs_', path: data }, ctx)).toEqual({ tool: 'Grep', pathClass: 'volume' })
    expect(cloudFileToolRefusal('Glob', { pattern: '**/*', path: data }, ctx)).toEqual({ tool: 'Glob', pathClass: 'volume' })
    // The runner's own layout: /data
    setCloudDenyList(cloudDenyList({ dataDir: '/data', configDir: '/data/config', homeDir: '/data/home' }))
    expect(cloudFileToolRefusal('Glob', { pattern: '**/*', path: '/data' }, ctx)).toEqual({ tool: 'Glob', pathClass: 'volume' })
    expect(cloudFileToolRefusal('Grep', { pattern: 'x', path: '/data/config' }, ctx)).toEqual({ tool: 'Grep', pathClass: 'config' })
    expect(cloudFileToolRefusal('Read', { file_path: '/data/home/.claude/.credentials.json' }, ctx)).toEqual({ tool: 'Read', pathClass: 'home' })
    expect(cloudFileToolRefusal('Read', { file_path: '/data/workspace/repos/shop/app.ts' }, ctx)).toBeNull()
    setCloudDenyList(cloudDenyList({ dataDir: data, configDir: config, homeDir: home }))
    // A Grep with no path searches the working directory: refused when that is the config folder
    expect(cloudFileToolRefusal('Grep', { pattern: 'x' }, { cwd: config })).toEqual({ tool: 'Grep', pathClass: 'config' })
  })

  it('lets the session\'s folder, a checkout, a thread worktree and other tools through', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    const ctx = { cwd: checkout }
    for (const [tool, input] of [
      ['Read', { file_path: join(checkout, 'app.ts') }],
      ['Read', { file_path: 'app.ts' }],
      ['Read', { file_path: join(session, 'notes.md') }],
      ['Read', { file_path: join(config, 'worktrees', 'thread-shop-1a2b3c4d', 'app.ts') }],
      ['Write', { file_path: join(checkout, 'new.ts'), content: 'x' }],
      ['Glob', { pattern: '**/*.ts' }],
      ['Glob', { pattern: 'src/**', path: checkout }],
      ['Grep', { pattern: 'const', path: checkout }],
      ['Grep', { pattern: '/proc/self/environ' }],
      ['Ls', { path: session }],
      ['Bash', { command: 'cat /proc/self/environ' }],
      ['WebFetch', { url: 'file:///proc/self/environ' }],
    ] as const) {
      expect([tool, input, cloudFileToolRefusal(tool, input as Record<string, unknown>, ctx)]).toEqual([tool, input, null])
    }
  })
})

function checkInput(toolName: string, toolInput: Record<string, unknown>, mode: PermissionMode, manager?: PermissionManager): PreToolUseInput {
  initializeModeState(SESSION, mode)
  return {
    toolName,
    input: toolInput,
    sessionId: SESSION,
    permissionMode: mode,
    workspaceRootPath: workspace,
    workspaceId: 'ws',
    workingDirectory: checkout,
    activeSourceSlugs: [],
    allSourceSlugs: [],
    hasSourceActivation: false,
    permissionManager: manager ?? new PermissionManager({ workspaceId: 'ws', sessionId: SESSION, workingDirectory: checkout }),
  }
}

linuxOnly('runPreToolUseChecks in the cloud', () => {
  const modes: PermissionMode[] = ['safe', 'ask', 'accept-edits', 'guarded', 'allow-all']

  it('refuses each deny-list path for each file tool in every mode, before any prompt', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    for (const mode of modes) {
      for (const tool of SEVEN) {
        for (const [path] of denied()) {
          const result = runPreToolUseChecks(checkInput(tool, toolInput(tool, path), mode))
          expect([mode, tool, path, result]).toEqual([mode, tool, path, { type: 'block', reason: CLOUD_PATH_REFUSAL }])
        }
      }
    }
  })

  it('an allow rule and a remembered "Always Allow" for the path do not change the answer', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    writeFileSync(join(workspace, 'permissions.json'), JSON.stringify({ rules: [{ capability: 'tool', match: 'Read', effect: 'allow' }, { capability: 'file_write', match: '**', effect: 'allow' }] }))
    permissionsConfigCache.clear()
    const manager = new PermissionManager({ workspaceId: 'ws', sessionId: SESSION, workingDirectory: checkout })
    for (const path of ['/proc/self/environ', join(config, 'config.json')]) {
      const scope = getFolderScopeViolation('Read', { file_path: path }, { workingDirectory: checkout, workspaceRootPath: workspace })
      if (scope) manager.whitelistCommand(folderScopeRememberKey(scope))
      manager.whitelistCommand(`scope-read:${path}`)
    }
    for (const mode of modes) {
      for (const path of ['/proc/self/environ', '/proc/1/environ', join(config, 'config.json'), '/run/nexgile-bootstrap/runner-credential', join(checkout, 'env-link')]) {
        expect([mode, path, runPreToolUseChecks(checkInput('Read', { file_path: path }, mode, manager))]).toEqual([mode, path, { type: 'block', reason: CLOUD_PATH_REFUSAL }])
      }
      expect(runPreToolUseChecks(checkInput('Write', { file_path: join(config, 'config.json'), content: '{}' }, mode, manager))).toEqual({ type: 'block', reason: CLOUD_PATH_REFUSAL })
    }
  })

  it('reads in the session\'s folder and a checkout take today\'s path (allowed in Execute)', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    for (const path of [join(checkout, 'app.ts'), join(session, 'notes.md')]) {
      expect(runPreToolUseChecks(checkInput('Read', { file_path: path }, 'allow-all')).type).toBe('allow')
    }
    expect(runPreToolUseChecks(checkInput('Grep', { pattern: 'const', path: checkout }, 'allow-all')).type).toBe('allow')
  })

  it('without the variable the same calls take today\'s path: prompt or allow, never this refusal', () => {
    delete process.env.NEXGILE_SANDBOX_REQUIRED
    for (const mode of ['ask', 'guarded', 'allow-all'] as PermissionMode[]) {
      for (const [path] of denied()) {
        const result = runPreToolUseChecks(checkInput('Read', { file_path: path }, mode))
        expect(['allow', 'prompt', 'modify']).toContain(result.type)
        expect(JSON.stringify(result)).not.toContain(CLOUD_PATH_REFUSAL)
      }
    }
  })
})
