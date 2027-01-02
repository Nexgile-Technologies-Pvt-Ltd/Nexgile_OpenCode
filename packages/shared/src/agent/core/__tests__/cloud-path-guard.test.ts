/**
 * RUN-16 step 9: the agent's own file tools in the cloud. With NEXGILE_SANDBOX_REQUIRED=1 every deny-list path is
 * refused for each of the 7 file tools (and Pi's Ls and Find), a symbolic link counts as its target, Grep and Glob
 * at / and /data are refused, and a file in the session's folder or a checkout reads as before. No prompt, rule,
 * remembered "Always Allow" or mode changes the answer. Without the variable (the desktop) nothing changes.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  CLOUD_PATH_REFUSAL,
  COMMANDS_TEMP_REFUSAL,
  commandsTempRefusal,
  classifyCloudPath,
  classifyCloudSearchRoot,
  isClosedInCloud,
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
import { setSessionKeptApart } from '../../session-scoped-tool-callback-registry.ts'
import { WORK_FOLDERS } from '../../../sandbox/work-folders.ts';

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
    [join(config, 'config.json.bak-2027-01-01'), 'config'],
    [join(config, 'config.json.77.0a1b2c.tmp'), 'config'],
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

  it('closes the same paths, and a folder that holds one, for what a person asks the app for; on the desktop none', () => {
    const closed = [join(config, 'credentials.enc'), join(data, '.lease'), join(checkout, 'config-link'), config, data, join(home, '.claude', 'projects', 'a.jsonl'), join(tmpdir(), '.nexgile-claude', SESSION, 'x')]
    const open = [join(checkout, 'app.ts'), checkout, join(session, 'notes.md'), join(config, 'worktrees')]
    for (const path of closed) expect([path, isClosedInCloud(path, { NEXGILE_SANDBOX_REQUIRED: '1', HOME: home })]).toEqual([path, true])
    for (const path of open) expect([path, isClosedInCloud(path, { NEXGILE_SANDBOX_REQUIRED: '1' })]).toEqual([path, false])
    for (const path of closed) expect([path, isClosedInCloud(path, {})]).toEqual([path, false])
  })

  it('where the folders of the runner are behind a link, as the temporary folder of a Mac is, the real path of each is closed too', () => {
    const link = join(root, 'by-link')
    symlinkSync(data, link)
    setCloudDenyList(cloudDenyList({ dataDir: link, configDir: join(link, 'config'), homeDir: join(link, 'home') }))
    const closed: Array<[string, CloudPathRefusal['pathClass']]> = [['.lease', 'volume'], ['config/config.json', 'config'], ['config/not-there-yet.json', 'config'], ['config/browser/profiles', 'config'], ['home/.claude/.credentials.json', 'home']]
    for (const [name, pathClass] of closed) {
      for (const place of [link, data]) expect([place, name, classifyCloudPath(join(place, name))]).toEqual([place, name, pathClass])
    }
    for (const place of [link, data]) {
      expect(classifyCloudSearchRoot(join(place, 'config'))).toBe('config')
      expect(classifyCloudPath(join(place, 'home', '.claude', 'settings.json'))).toBeNull()
      expect(classifyCloudSearchRoot(join(place, 'workspace'))).toBeNull()
    }
    expect(cloudFileToolRefusal('Read', { file_path: join(data, 'config', 'credentials.enc') }, { cwd: checkout, env: { NEXGILE_SANDBOX_REQUIRED: '1' } })).toEqual({ tool: 'Read', pathClass: 'config' })
  })

  it('whoever reads a thousand files asks the disk where each of them is, and not a thousand times where the closed folders are', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    setCloudDenyList(cloudDenyList({ dataDir: data, configDir: config, homeDir: home }))
    const asked = spyOn(realpathSync, 'native')
    try {
      for (let i = 0; i < 1_000; i++) expect(isClosedInCloud(join(checkout, `f${i}.ts`))).toBe(false)
      const places = asked.mock.calls.map(([path]) => String(path))
      expect(places.filter(path => path.startsWith(config)).length).toBeLessThan(20)
      // each file is not there, so its folder is asked too: that is what the answer goes by
      expect(new Set(places.filter(path => path.startsWith(`${checkout}/`))).size).toBe(1_000)
    } finally {
      asked.mockRestore()
    }
    // a link is followed each time, also one that took the place of a file a moment ago
    const swapped = join(checkout, 'f1.ts')
    writeFileSync(swapped, 'x')
    expect(isClosedInCloud(swapped)).toBe(false)
    rmSync(swapped)
    symlinkSync(join(config, 'config.json'), swapped)
    expect(isClosedInCloud(swapped)).toBe(true)
  })

  it('a closed folder that the runner moved is closed at its new place a moment later', async () => {
    const [first, second, name] = [join(root, 'first'), join(root, 'second'), join(root, 'by-name')]
    for (const dir of [first, second]) mkdirSync(dir)
    symlinkSync(first, name)
    const list = [{ path: name, pathClass: 'run', kind: 'tree' }] as const
    expect([classifyCloudPath(join(first, 'x'), list), classifyCloudPath(join(second, 'x'), list)]).toEqual(['run', null])
    rmSync(name)
    symlinkSync(second, name)
    // by its name it is closed all the time
    expect(classifyCloudPath(join(name, 'x'), list)).toBe('run')
    await Bun.sleep(1_050)
    expect([classifyCloudPath(join(first, 'x'), list), classifyCloudPath(join(second, 'x'), list)]).toEqual([null, 'run'])
  })

  it('defaults to the folders the process was started with', () => {
    setCloudDenyList(null)
    const list = getCloudDenyList({ NEXGILE_RUNNER_DATA_DIR: '/data', NEXGILE_CONFIG_DIR: '/data/config', HOME: '/data/home' })
    expect(list.map(e => e.path)).toEqual(['/proc', '/sys', '/run/nexgile', '/run/nexgile-bootstrap', '/data/.nexgile-volume.json', '/data/.lease', '/data/config', '/data/config/browser', '/data/home/.claude/.credentials.json', join(tmpdir(), '.nexgile-claude'), WORK_FOLDERS])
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

linuxOnly("what the Claude engine wrote of the commands of each chat (CTL-8)", () => {
  const temp = join(tmpdir(), '.nexgile-claude')
  const asked = (tool: string, path: string, sessionId?: string) => cloudFileToolRefusal(tool, toolInput(tool, path), { cwd: checkout, sessionId, sessionPath: session })?.pathClass ?? null

  it("is open to the chat's own file tools, and to those of no other", () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    for (const tool of SEVEN) {
      expect([tool, asked(tool, join(temp, SESSION, 'tasks', 'b1.output'), SESSION)]).toEqual([tool, null])
      for (const path of [join(temp, `${SESSION}-b`, 'tasks', 'b1.output'), join(temp, SESSION, '..', 'other', 'x'), temp]) expect([tool, path, asked(tool, path, SESSION)]).toEqual([tool, path, 'run'])
      expect(asked(tool, join(temp, SESSION, 'tasks', 'b1.output'))).toBe('run')
    }
  })

  it('goes into no attachment, whose text would have the values', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    const attached = (path: string) => cloudFileToolRefusal('mcp__session__call_llm', { attachments: [path] }, { cwd: checkout, sessionId: SESSION, sessionPath: session })?.pathClass
    expect(attached(join(temp, SESSION, 'tasks', 'b1.output'))).toBe('run')
    expect(attached('~/.claude/projects/x/tool-results/1.txt')).toBe('home')
    expect(asked('Read', join(home, '.claude', 'projects', 'x', 'tool-results', '1.txt'), SESSION)).toBeNull()
  })
})

linuxOnly('the `/tmp` of the commands', () => {
  const told = (tool: string, path: string, cwd = checkout) => commandsTempRefusal(tool, toolInput(tool, path), { cwd, sessionId: SESSION, sessionPath: session })

  it('is not the one of the file tools, which say so in place of "no such file" and of a file that no command finds', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    const gone = `/tmp/nx-not-there-${process.pid}.png`
    for (const tool of SEVEN) expect([tool, told(tool, gone)]).toEqual([tool, COMMANDS_TEMP_REFUSAL])
    expect(told('Write', '/tmp/../tmp/nx-not-there/x.sh')).toBe(COMMANDS_TEMP_REFUSAL)
    expect(runPreToolUseChecks(checkInput('Write', { file_path: gone, content: 'x' }, 'allow-all'))).toEqual({ type: 'block', reason: COMMANDS_TEMP_REFUSAL })
    // What the agent's program itself has there, a project in such a folder, and every other place
    const there = join(mkdtempSync('/tmp/nx-there-'), 'long-output.log')
    try {
      writeFileSync(there, 'x')
      expect(told('Read', there)).toBeNull()
      expect(told('Write', join(dirname(there), 'new.ts'), dirname(there))).toBeNull()
    } finally {
      rmSync(dirname(there), { recursive: true, force: true })
    }
    for (const path of ['/tmpx/a', '/srv/a', 'tmp/a']) expect(told('Read', path, '/srv/code')).toBeNull()
    expect(commandsTempRefusal('Bash', { command: `cat ${gone}` }, { cwd: checkout })).toBeNull()
  })

  it('is the one of everybody on a person\'s own computer', () => {
    delete process.env.NEXGILE_SANDBOX_REQUIRED
    expect(told('Write', `/tmp/nx-not-there-${process.pid}.png`)).toBeNull()
  })
})

linuxOnly('files a tool attaches', () => {
  it('of a file that goes to the computer of the person (CLI-7)', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    const send = (input: object) => cloudFileToolRefusal('mcp__session__computer_write', { path: '/proc/self/environ', ...input }, { cwd: checkout, sessionId: SESSION, sessionPath: session })
    for (const from_file of ['/proc/self/environ', 'env-link', 'config-link', join(config, 'credentials.enc')]) expect(send({ from_file })).not.toBeNull()
    // the path is one of the computer
    expect(send({ content: 'x' })).toBeNull()
    expect(send({ from_file: 'app.ts' })).toBeNull()
  })

  const attach = (tool: string, attachments: unknown) => cloudFileToolRefusal(`mcp__session__${tool}`, { prompt: 'x', attachments }, { cwd: checkout, sessionId: SESSION, sessionPath: session })

  it('go by the same list as those of the file tools, in each form a tool takes them', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    for (const tool of ['call_llm', 'spawn_session', 'send_agent_message']) {
      for (const [path, pathClass] of denied()) {
        expect([tool, path, attach(tool, [path])?.pathClass]).toEqual([tool, path, pathClass])
        expect(attach(tool, [join(checkout, 'app.ts'), { path, startLine: 1, endLine: 5 }])?.pathClass).toBe(pathClass)
      }
      expect(attach(tool, [join(checkout, 'env-link')])?.pathClass).toBe('proc')
      // from the session's folder, as call_llm reads a relative path, and from the home folder
      expect(attach(tool, ['../../../config/config.json'])?.pathClass).toBe('config')
      expect(attach(tool, ['~/.claude/.credentials.json'])?.pathClass).toBe('home')
      for (const fine of [undefined, [], 'text', [null, 7, {}], ['notes.md', join(checkout, 'app.ts'), { path: join(session, 'notes.md') }]]) expect(attach(tool, fine)).toBeNull()
    }
    expect(cloudFileToolRefusal('mcp__github__create_issue', { attachments: ['/proc/self/environ'] }, { cwd: checkout })).toBeNull()
  })

  it('are left alone on the desktop', () => {
    delete process.env.NEXGILE_SANDBOX_REQUIRED
    expect(attach('call_llm', ['/proc/self/environ'])).toBeNull()
  })
})

linuxOnly('a session kept apart from the others of its workspace', () => {
  let sessions: string
  let own: string
  let anothers: string
  const APART = 'apart-1'

  beforeEach(() => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    const root = join(config, 'workspaces', 'cloud', '.nexgile')
    sessions = join(root, 'sessions')
    own = join(sessions, APART)
    anothers = join(sessions, 'another-persons')
    for (const dir of [join(own, 'long_responses'), join(anothers, 'long_responses'), join(root, 'sources', 'specs-chat-1'), join(config, 'docs'), join(config, 'skills', 'review'), join(config, 'skills-plan'), join(config, 'org-skills', 'org-1', 'checkouts', 'house'), join(config, 'org-plugins', 'org-1', 'abc', 'depot')]) mkdirSync(dir, { recursive: true })
    for (const file of [join(own, 'session.jsonl'), join(own, 'long_responses', 'a.txt'), join(anothers, 'session.jsonl'), join(anothers, 'long_responses', 'b.txt'), join(root, 'sources', 'specs-chat-1', 'config.json'), join(config, 'docs', 'skills.md'), join(config, 'skills', 'review', 'SKILL.md'), join(config, 'skills-plan', 'x.md'), join(config, 'org-skills', 'org-1', 'checkouts', 'house', 'SKILL.md'), join(config, 'org-skills', 'org-1', 'state.json'), join(config, 'org-plugins', 'org-1', 'abc', 'depot', 'guide.md')]) writeFileSync(file, 'text')
    symlinkSync(join(anothers, 'session.jsonl'), join(checkout, 'chat-link'))
    setSessionKeptApart(APART, true)
  })
  afterEach(() => setSessionKeptApart(APART, false))

  const refusal = (tool: string, input: Record<string, unknown>, sessionId = APART) => cloudFileToolRefusal(tool, input, { cwd: checkout, sessionId, sessionPath: join(sessions, sessionId) })

  it('reads nothing of another session with any file tool or as an attachment, and everything of its own', () => {
    for (const path of [join(anothers, 'session.jsonl'), join(anothers, 'long_responses', 'b.txt'), join(config, 'workspaces', 'cloud', '.nexgile', 'sources', 'specs-chat-1', 'config.json'), join(checkout, 'chat-link'), join(config, 'org-skills', 'org-1', 'state.json'), join(own, '..', 'another-persons', 'session.jsonl')]) {
      for (const tool of SEVEN) expect([tool, path, refusal(tool, toolInput(tool, path))?.pathClass]).toEqual([tool, path, 'config'])
      expect(refusal('mcp__session__call_llm', { attachments: [path] })?.pathClass).toBe('config')
    }
    expect(refusal('mcp__session__call_llm', { attachments: [`../another-persons/session.jsonl`] })?.pathClass).toBe('config')
    // what holds the others' folders is not searched or listed either
    for (const tool of ['Grep', 'Glob', 'LS', 'Find']) for (const path of [sessions, join(config, 'workspaces'), config]) expect([tool, path, refusal(tool, toolInput(tool, path))?.pathClass]).toEqual([tool, path, 'config'])

    for (const path of [join(own, 'session.jsonl'), join(own, 'long_responses', 'a.txt'), join(config, 'docs', 'skills.md'), join(config, 'skills', 'review', 'SKILL.md'), join(config, 'skills-plan', 'x.md'), join(config, 'org-skills', 'org-1', 'checkouts', 'house', 'SKILL.md'), join(config, 'org-plugins', 'org-1', 'abc', 'depot', 'guide.md'), join(checkout, 'app.ts')]) {
      expect([path, refusal('Read', { file_path: path })]).toEqual([path, null])
      expect(refusal('mcp__session__call_llm', { attachments: [path] })).toBeNull()
    }
    for (const path of [own, join(own, 'long_responses'), checkout]) expect([path, refusal('Grep', toolInput('Grep', path))]).toEqual([path, null])
  })

  it('changes nothing for a session that is not: a person\'s own workspace', () => {
    expect(refusal('Read', { file_path: join(anothers, 'session.jsonl') }, 'a-persons')).toBeNull()
    expect(refusal('Grep', toolInput('Grep', sessions), 'a-persons')).toBeNull()
    expect(refusal('mcp__session__call_llm', { attachments: [join(anothers, 'session.jsonl')] }, 'a-persons')).toBeNull()
  })

  it('is refused by the checks every tool call goes through, in every mode', () => {
    const root = join(config, 'workspaces', 'cloud', '.nexgile')
    for (const mode of ['safe', 'ask', 'allow-all'] as const) {
      const check = (tool: string, input: Record<string, unknown>) => runPreToolUseChecks({ ...checkInput(tool, input, mode), sessionId: APART, workspaceRootPath: root })
      initializeModeState(APART, mode)
      try {
        expect(check('Read', { file_path: join(anothers, 'session.jsonl') })).toEqual({ type: 'block', reason: CLOUD_PATH_REFUSAL })
        expect(check('mcp__session__call_llm', { prompt: 'x', attachments: [join(anothers, 'session.jsonl')] })).toEqual({ type: 'block', reason: CLOUD_PATH_REFUSAL })
        expect(check('Read', { file_path: join(own, 'long_responses', 'a.txt') })).not.toMatchObject({ type: 'block' })
      } finally {
        cleanupModeState(APART)
      }
    }
  })
})
