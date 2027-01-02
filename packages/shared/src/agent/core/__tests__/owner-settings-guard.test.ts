/** An editor cannot get what only the workspace's owner may change by asking the agent for it (#1116). */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts'
import { permissionsConfigCache } from '../../permissions-config.ts'
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts'
import { APP_RECORDS_REFUSAL, OWNER_SETTINGS_REFUSAL, mayChangeOwnerSettings, setTurnFromOwner } from '../owner-settings-guard.ts'

const SESSION = 'owner-settings-guard-test'
const saved = { required: process.env.NEXGILE_SANDBOX_REQUIRED, config: process.env.NEXGILE_CONFIG_DIR }

let root: string
let config: string
let workspace: string
let repository: string

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'owner-settings-')))
  config = join(root, 'config')
  workspace = join(config, 'workspaces', 'cloud', '.nexgile')
  repository = join(root, 'workspace', 'shop')
  for (const dir of [join(workspace, 'sources', 'tickets'), join(workspace, 'skills'), join(workspace, 'sessions', 's1'), join(config, 'worktrees', 'thread-1'), repository]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(workspace, 'sources', 'tickets', 'config.json'), '{}')
  symlinkSync(join(workspace, 'sources'), join(repository, 'notes'))
  process.env.NEXGILE_CONFIG_DIR = config
  process.env.NEXGILE_SANDBOX_REQUIRED = '1'
  permissionsConfigCache.clear()
  initializeModeState(SESSION, 'allow-all')
})

afterEach(() => {
  setTurnFromOwner(SESSION, undefined)
  restore('NEXGILE_SANDBOX_REQUIRED', saved.required)
  restore('NEXGILE_CONFIG_DIR', saved.config)
  permissionsConfigCache.clear()
  cleanupModeState(SESSION)
  rmSync(root, { recursive: true, force: true })
})

function check(toolName: string, input: Record<string, unknown>, permissionMode: PreToolUseInput['permissionMode'] = 'allow-all') {
  const result = runPreToolUseChecks({
    toolName, input, sessionId: SESSION, permissionMode, workspaceRootPath: workspace, workspaceId: 'cloud',
    workingDirectory: repository, activeSourceSlugs: [], allSourceSlugs: [], hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: c => c, isDomainWhitelisted: () => false },
  } satisfies PreToolUseInput)
  if (result.type === 'block' && result.reason === APP_RECORDS_REFUSAL) return 'the app\'s own'
  return result.type === 'block' && result.reason === OWNER_SETTINGS_REFUSAL ? 'refused' : result.type
}
const write = (path: string) => check('Write', { file_path: path, content: 'A page.' })

const owners = () => [
  join(workspace, 'sources', 'mine', 'guide.md'),
  join(workspace, 'hooks', 'after.sh'),
  join(workspace, 'agents', 'reviewer.md'),
  join(workspace, 'AGENTS.md'),
  join(config, 'permissions', 'notes.md'),
  // A plugin of the workspace, and the copy of one that the organisation gives out
  join(workspace, 'plugins', 'tickets', 'hooks', 'hooks.json'),
  join(config, 'org-plugins', 'acme', '0a', 'tickets', 'hooks', 'hooks.json'),
  // A link in the repository that leads there, and a path that goes round
  join(repository, 'notes', 'mine', 'guide.md'),
  '../../config/workspaces/cloud/.nexgile/sources/mine/guide.md',
]

describe('the owner\'s settings, when somebody else asks the agent', () => {
  it('refuses to write them, in every mode, for somebody else and for a turn that nobody known wrote', () => {
    for (const fromOwner of [false, undefined]) {
      setTurnFromOwner(SESSION, fromOwner)
      for (const path of owners()) expect([path, write(path)]).toEqual([path, 'refused'])
      expect(check('Edit', { file_path: join(workspace, 'sources', 'tickets', 'config.json'), old_string: '{', new_string: '{ ' })).toBe('refused')
      expect(check('Write', { file_path: join(workspace, 'automations.json'), content: '{}' })).toBe('refused')
      expect(check('mcp__session__update_user_preferences', { name: 'Ben' })).toBe('refused')
    }
  })

  it('leaves the owner\'s own turn alone', () => {
    setTurnFromOwner(SESSION, true)
    for (const path of owners()) expect([path, write(path)]).not.toEqual([path, 'refused'])
    expect(check('mcp__session__update_user_preferences', { name: 'Ana' })).not.toBe('refused')
  })

  it('leaves the rest of the workspace to its editors', () => {
    setTurnFromOwner(SESSION, false)
    for (const path of [
      join(repository, 'sources', 'tickets.ts'), join(repository, 'config.json'), join(workspace, 'skills', 'night', 'notes.md'),
      join(workspace, 'sessions', 's1', 'plans', 'plan.md'), join(config, 'worktrees', 'thread-1', 'app.ts'),
    ]) expect([path, write(path)]).not.toEqual([path, 'refused'])
    expect(check('Read', { file_path: join(workspace, 'sources', 'tickets', 'config.json') })).not.toBe('refused')
  })

  it('never asks who wrote outside a cloud workspace', () => {
    delete process.env.NEXGILE_SANDBOX_REQUIRED
    setTurnFromOwner(SESSION, false)
    expect(mayChangeOwnerSettings(SESSION)).toBe(true)
    for (const path of owners()) expect([path, write(path)]).not.toEqual([path, 'refused'])
  })
})

describe('what the app writes down of a workstream\'s threads (AUT-7)', () => {
  const threads = () => join(workspace, 'projects', 'shop', 'threads')

  it('no file tool changes the goal or a budget, in every mode, also for the owner', () => {
    mkdirSync(threads(), { recursive: true })
    symlinkSync(threads(), join(repository, 'threads-link'))
    const own = [
      join(threads(), 'memory-tidy.json'), join(threads(), 'goal.json'), join(threads(), 'threads.json'), join(threads(), 'chat.jsonl'), join(threads(), 'new', 'page.md'),
      // A link in the repository that leads there, and a path that goes round
      join(repository, 'threads-link', 'goal.json'), join(workspace, 'projects', 'shop', 'memory', '..', 'threads', 'goal.json'),
      '../../config/workspaces/cloud/.nexgile/projects/shop/threads/goal.json',
    ]
    for (const fromOwner of [true, false, undefined]) {
      setTurnFromOwner(SESSION, fromOwner)
      for (const mode of ['allow-all', 'guarded', 'accept-edits', 'ask', 'safe'] as const) {
        for (const path of own) {
          expect([mode, path, check('Write', { file_path: path, content: '{}' }, mode)]).toEqual([mode, path, 'the app\'s own'])
          expect([mode, path, check('Edit', { path, old_string: '4', new_string: '9' }, mode)]).toEqual([mode, path, 'the app\'s own'])
        }
        expect(check('NotebookEdit', { notebook_path: own[0], new_source: '' }, mode)).toBe('the app\'s own')
      }
    }
  })

  it('nor what people decided about the notes of the account memory (WIS-7): no file tool writes into the settings folder, whoever asks', () => {
    for (const fromOwner of [true, false]) {
      setTurnFromOwner(SESSION, fromOwner)
      for (const mode of ['allow-all', 'guarded', 'accept-edits', 'ask'] as const) expect([mode, check('Write', { file_path: join(config, 'memory-tidy.json'), content: '{}' }, mode)]).toEqual([mode, 'block'])
    }
    expect(check('Write', { file_path: join(repository, 'memory-tidy.json'), content: '{}' })).toBe('allow')
  })

  it('nor what people decided about the proposals of a look back (WIS-6), and what a model said of a chat', () => {
    const [ofAll, ofChat] = [join(workspace, 'look-back.json'), join(workspace, 'sessions', '261231-quick-otter', 'look-back.json')]
    for (const fromOwner of [true, false, undefined]) {
      setTurnFromOwner(SESSION, fromOwner)
      for (const mode of ['allow-all', 'guarded', 'accept-edits', 'ask'] as const) {
        expect([mode, check('Write', { file_path: ofChat, content: '{}' }, mode)]).toEqual([mode, 'the app\'s own'])
        expect([mode, check('Write', { file_path: ofAll, content: '{}' }, mode)]).toEqual([mode, fromOwner ? 'the app\'s own' : 'refused'])
      }
    }
    for (const path of [join(repository, 'look-back.json'), join(repository, 'sessions', 'a', 'look-back.json')]) expect([path, write(path)]).toEqual([path, 'allow'])
  })

  it('nor what people allowed a page, and what it is: the tools for pages write that', () => {
    const page = join(workspace, 'artifacts', 'costs');
    mkdirSync(page, { recursive: true });
    symlinkSync(page, join(repository, 'page-link'));
    for (const fromOwner of [true, false, undefined]) {
      setTurnFromOwner(SESSION, fromOwner);
      for (const mode of ['allow-all', 'guarded', 'accept-edits', 'ask'] as const) {
        for (const path of [join(page, 'page.json'), join(page, 'artifact.json'), join(workspace, 'artifacts', 'new', 'page.json'), join(repository, 'page-link', 'page.json')]) {
          expect([mode, path, check('Write', { file_path: path, content: '{}' }, mode)]).toEqual([mode, path, 'the app\'s own']);
        }
      }
    }
    for (const path of [join(page, 'index.html'), join(page, 'data', 'page.json'), join(repository, 'artifacts', 'costs', 'page.json')]) expect([path, write(path)]).toEqual([path, 'allow']);
  })

  it('leaves its notes, its files, and a folder of the same name in a repository to the agent', () => {
    setTurnFromOwner(SESSION, false)
    for (const path of [
      join(workspace, 'projects', 'shop', 'memory', 'prices.md'), join(workspace, 'projects', 'threads', 'context', 'notes.md'), join(workspace, 'projects', 'shop', 'threads.md'),
      join(repository, 'projects', 'shop', 'threads', 'goal.json'), join(repository, 'threads', 'pool.ts'),
    ]) expect([path, write(path)]).toEqual([path, 'allow'])
    expect(check('Read', { file_path: join(threads(), 'goal.json') })).not.toBe('the app\'s own')
  })

  it('refuses nothing on a desktop, where the files are the person\'s own', () => {
    delete process.env.NEXGILE_SANDBOX_REQUIRED
    expect(write(join(threads(), 'goal.json'))).not.toBe('the app\'s own')
  })
})
