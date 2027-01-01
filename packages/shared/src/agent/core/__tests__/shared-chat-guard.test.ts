/** SHW-4: somebody with whom one chat is shared alone gets nothing else of the workspace by asking its agent. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SESSION_TOOL_NAMES } from '@nexgile/session-tools-core'
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts'
import { permissionsConfigCache } from '../../permissions-config.ts'
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts'
import { isSharedChatTurn, setSharedChatTurn, sharedChatRefusal } from '../shared-chat-guard.ts'

const SESSION = 'shared-chat-guard-test'
let root: string
let repository: string
let changed: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'shared-chat-')))
  repository = join(root, 'shop')
  mkdirSync(join(repository, 'src'), { recursive: true })
  changed = join(repository, 'src', 'tax.ts')
  for (const file of [changed, join(repository, '.env'), join(repository, 'src', 'other.ts')]) writeFileSync(file, 'x')
  permissionsConfigCache.clear()
  initializeModeState(SESSION, 'allow-all')
})
afterEach(() => {
  setSharedChatTurn(SESSION, undefined)
  permissionsConfigCache.clear()
  cleanupModeState(SESSION)
  rmSync(root, { recursive: true, force: true })
})

const turn = (mayChange: boolean) => setSharedChatTurn(SESSION, { mayChange, files: () => [changed] })
const refusal = (tool: string, input: Record<string, unknown> = {}) => sharedChatRefusal(tool, input, { sessionId: SESSION, cwd: repository, env: { HOME: root } })

describe('a turn that answers a reader of a shared chat', () => {
  it('has the tools of the list and no other, whatever is added later', () => {
    turn(true)
    const open = [...SESSION_TOOL_NAMES].flatMap(name => [name, `mcp__session__${name}`]).filter(name => refusal(name) === null)
    expect(open.sort()).toEqual([
      'ask_followup_question', 'ask_questions', 'attempt_completion', 'mcp__session__ask_followup_question', 'mcp__session__ask_questions', 'mcp__session__attempt_completion',
      'mcp__session__report_to_project', 'report_to_project',
    ])
    for (const tool of [
      'Bash', 'BashOutput', 'KillShell', 'PowerShell', 'Glob', 'Grep', 'LS', 'LSP', 'Task', 'Agent', 'Skill', 'SlashCommand', 'WebFetch', 'WebSearch', 'mcp__github__get_me', 'mcp__session__a_tool_of_tomorrow',
      'a_tool_of_tomorrow', 'constructor', '__proto__', 'mcp__evil__ask_questions', 'mcp__evil__session__ask_questions', 'mcp__', '',
    ]) expect([tool, refusal(tool)]).toEqual([tool, expect.stringContaining('For this message you may only talk')])
    for (const tool of ['TodoWrite', 'AskUserQuestion', 'ToolSearch', 'mcp__threads__report_to_project']) expect([tool, refusal(tool)]).toEqual([tool, null])
  })

  it('reads the files that the chat changed, and changes them when the person may', () => {
    for (const mayChange of [false, true]) {
      turn(mayChange)
      for (const path of [changed, 'src/tax.ts', './src/../src/tax.ts', '~/shop/src/tax.ts']) {
        expect(refusal('Read', { file_path: path })).toBeNull()
        for (const tool of ['Write', 'Edit', 'MultiEdit']) expect([tool, path, refusal(tool, { file_path: path }) === null]).toEqual([tool, path, mayChange])
      }
      expect(refusal('NotebookEdit', { notebook_path: changed }) === null).toBe(mayChange)
      for (const path of [join(repository, '.env'), 'src/other.ts', 'src', '..', '/etc/passwd', '', '  ', 'src/tax.ts/../other.ts', 'SRC/TAX.TS', 7, null, undefined]) {
        for (const tool of ['Read', 'Write', 'Edit']) expect([tool, path, refusal(tool, { file_path: path }) === null]).toEqual([tool, path, false])
      }
    }
  })

  it('follows no link out of the chat\'s files', () => {
    rmSync(changed)
    symlinkSync(join(repository, '.env'), changed)
    turn(true)
    expect(refusal('Read', { file_path: changed })).toContain('can not be opened')
    rmSync(changed)
    // A folder on the way that leads somewhere else
    symlinkSync(join(repository, 'src'), join(repository, 'lib'))
    writeFileSync(changed, 'x')
    expect(refusal('Read', { file_path: 'lib/tax.ts' })).toBeNull()
    expect(refusal('Read', { file_path: 'lib/other.ts' })).not.toBeNull()
  })

  it('is over when the next turn is somebody else\'s', () => {
    turn(false)
    expect(isSharedChatTurn(SESSION)).toBe(true)
    setSharedChatTurn(SESSION, undefined)
    expect(isSharedChatTurn(SESSION)).toBe(false)
    expect(refusal('Bash', { command: 'ls' })).toBeNull()
  })

  it('holds in the checks before every tool, also where the chat asks for nothing', () => {
    const check = (toolName: string, input: Record<string, unknown>) => runPreToolUseChecks({
      toolName, input, sessionId: SESSION, permissionMode: 'allow-all', workspaceRootPath: root, workspaceId: 'cloud', workingDirectory: repository,
      activeSourceSlugs: [], allSourceSlugs: [], hasSourceActivation: false,
      permissionManager: { isCommandWhitelisted: () => true, getBaseCommand: c => c, isDomainWhitelisted: () => true },
    } satisfies PreToolUseInput)
    expect(check('Bash', { command: 'cat .env' }).type).not.toBe('block')
    turn(true)
    expect(check('Bash', { command: 'cat .env' })).toEqual({ type: 'block', reason: expect.stringContaining('sees this one chat') })
    expect(check('Read', { file_path: join(repository, '.env') }).type).toBe('block')
    expect(check('Read', { file_path: changed }).type).not.toBe('block')
  })
})
