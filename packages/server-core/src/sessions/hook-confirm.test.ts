/**
 * Answering an Agent Stop hook's confirm card (E7-5, KR-90).
 */
import { afterEach, afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { HookConfirmState, Message } from '@nexgile/core/types'
import { respondHookConfirm } from './session-manager/hook-confirm.ts'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { approveAllProjectHooks } from '@nexgile/shared/hooks'

// Project hook files load only from trusted folders (#15): trust the temp folders.
beforeAll(() => { addTrustedFolder(tmpdir()) })
afterAll(() => { removeTrustedFolder(tmpdir()) })

// A hook file's shell command runs through sh, or cmd.exe on Windows (docs/hooks.md), so each command
// is written for the shell that runs it.
const onWindows = process.platform === 'win32'
const WRITES_CHOICE_THEN_PASSES = onWindows
  ? 'echo ran %NEXGILE_CONFIRM_VALUE%> ran.txt& echo 3 passed'
  : 'echo "ran $NEXGILE_CONFIRM_VALUE" > ran.txt; echo "3 passed"'
const FAILS_WITH_REPORT = onWindows
  ? 'echo 1 failed: login 1>&2& exit 1'
  : 'echo "1 failed: login" >&2; exit 1'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function setup(hooks: Record<string, unknown>, options: HookConfirmState['options'] = [{ label: 'Unit', value: 'unit' }, { label: 'All', value: 'all' }]) {
  const root = mkdtempSync(join(tmpdir(), 'nexgile-hook-confirm-'))
  dirs.push(root)
  mkdirSync(join(root, '.nexgile', 'hooks'), { recursive: true })
  for (const [id, hook] of Object.entries(hooks)) writeFileSync(join(root, '.nexgile', 'hooks', `${id}.json`), JSON.stringify(hook))
  approveAllProjectHooks(root) // MSH-15: project hooks run once approved
  const card: Message = {
    id: 'hookconfirm-1',
    role: 'info',
    content: 'Run the tests?',
    timestamp: 1,
    hookConfirm: { hookId: 'tests', scope: 'project', hookName: 'Tests', actionType: 'shell', message: 'Run the tests?', options, status: 'pending' },
  }
  const managed = { id: 's1', workspace: { id: 'ws1', rootPath: root }, workingDirectory: root, messages: [card] }
  const events: Array<{ type: string; message: Message }> = []
  const sent: Array<{ text: string; options: unknown }> = []
  let persisted = 0
  const manager = {
    sessions: new Map([['s1', managed]]),
    persistSession: () => { persisted++ },
    sendEvent: (event: { type: string; message: Message }) => events.push(event),
    sendMessage: async (_sessionId: string, text: string, _a: unknown, _b: unknown, opts: unknown) => { sent.push({ text, options: opts }) },
  }
  const respond = (value: string | null, messageId = 'hookconfirm-1') =>
    respondHookConfirm.call(manager as never, 's1', messageId, value)
  return { root, card, events, sent, respond, persisted: () => persisted }
}

describe('respondHookConfirm', () => {
  it('runs the hook with the chosen option and reports the result on the card', async () => {
    const { root, card, events, sent, respond, persisted } = setup({
      tests: { name: 'Tests', trigger: 'agentStop', confirm: true, action: { type: 'shell', command: WRITES_CHOICE_THEN_PASSES } },
    })
    const state = await respond('unit')
    expect(state).toMatchObject({ status: 'done', choice: { label: 'Unit', value: 'unit' }, result: '3 passed' })
    expect(readFileSync(join(root, 'ran.txt'), 'utf-8').trim()).toBe('ran unit')
    expect(card.hookConfirm?.status).toBe('done')
    // running, then done: each state goes to the renderer and is saved
    expect(events.map(e => e.message.hookConfirm?.status)).toEqual(['running', 'done'])
    expect(events.every(e => e.type === 'hook_confirm')).toBe(true)
    expect(persisted()).toBe(2)
    // A command that passes does not wake the agent
    expect(sent).toEqual([])
    // Answering again does nothing
    expect(await respond('all')).toMatchObject({ status: 'done', choice: { value: 'unit' } })
    expect(events).toHaveLength(2)
  })

  it('skips without running anything', async () => {
    const { root, events, respond } = setup({
      tests: { name: 'Tests', trigger: 'agentStop', confirm: true, action: { type: 'shell', command: 'echo x > ran.txt' } },
    })
    expect(await respond(null)).toMatchObject({ status: 'skipped' })
    expect(events.map(e => e.message.hookConfirm?.status)).toEqual(['skipped'])
    expect(() => readFileSync(join(root, 'ran.txt'))).toThrow()
  })

  it('sends an agent action to the agent with the choice filled in', async () => {
    const { sent, respond } = setup({
      tests: { name: 'Tests', trigger: 'agentStop', confirm: true, action: { type: 'agent', prompt: 'Run the {{confirm.value}} tests and fix failures.' } },
    })
    const state = await respond('all')
    expect(state).toMatchObject({ status: 'done', result: 'Asked the agent.' })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toBe('<hook_follow_up trigger="agentStop" hook="Tests" choice="All">\nRun the all tests and fix failures.\n</hook_follow_up>')
    expect(sent[0]!.options).toEqual({ hidden: true })
  })

  it('asks the agent to fix what a failing command reports', async () => {
    const { sent, respond } = setup({
      tests: { name: 'Tests', trigger: 'agentStop', confirm: true, action: { type: 'shell', command: FAILS_WITH_REPORT } },
    })
    const state = await respond('unit')
    expect(state).toMatchObject({ status: 'failed', result: 'Exit code 1: 1 failed: login' })
    await Promise.resolve()
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain('The "Tests" hook failed (exit code 1)')
  })

  it('fails the card when the hook is gone, and rejects unknown options and cards', async () => {
    const { respond } = setup({})
    expect(await respond('unit')).toMatchObject({ status: 'failed', result: 'The hook no longer exists or is turned off.' })
    const other = setup({ tests: { name: 'Tests', trigger: 'agentStop', confirm: true, action: { type: 'shell', command: 'true' } } })
    await expect(other.respond('nope')).rejects.toThrow('"nope" is not one of this hook\'s options')
    await expect(other.respond('unit', 'missing')).rejects.toThrow('no longer in the session')
  })
})
