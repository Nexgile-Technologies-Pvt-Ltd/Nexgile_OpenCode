import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TASK_COMPLETED_ACK } from '@nexgile/shared/modes/completion'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { checkAttemptCompletion, completeTopLevelTask } from './session-manager/attempt-completion.ts'

// attempt_completion's checks in every chat, in the Coding Agent's order
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function setup(mode: string) {
  const root = mkdtempSync(join(tmpdir(), 'attempt-completion-'))
  dirs.push(root)
  const workspace = { id: 'ws_done', name: 'Done', rootPath: root, createdAt: Date.now() }
  const sm = new SessionManager()
  const internals = sm as unknown as { sessions: Map<string, unknown>; persistSession: (m: unknown) => void; sendEvent: (e: unknown) => void }
  internals.persistSession = () => {}
  internals.sendEvent = () => {}
  const managed = createManagedSession({ id: 's_done', modeSlug: mode, workingDirectory: root }, workspace as never)
  internals.sessions.set(managed.id, managed)
  const check = (result: string) => checkAttemptCompletion.call(sm, managed, result)
  return { sm, managed, root, check }
}

const tool = (toolName: string, toolInput: Record<string, unknown>, toolResult = ''): never =>
  ({ id: `t${Math.random()}`, role: 'tool', content: '', toolName, toolInput, toolResult, toolStatus: 'completed', timestamp: Date.now() }) as never

describe('attempt_completion checks (Coding Agent parity)', () => {
  it('Chat: an answer that ends with an offer is refused once', async () => {
    const { check } = setup('chat')
    const answer = 'The bug is in `parse()`: it drops the last line.\n\nWould you like me to fix it?'
    expect(await check(answer)).toStartWith('Not completed: your answer ends with an offer:')
    expect(await check(answer)).toBeUndefined()
    expect(await check('The bug is in `parse()`: it drops the last line.')).toBeUndefined()
  })

  it('a command reported as run that did not run is refused; one that ran is not', async () => {
    const { check, managed } = setup('code')
    expect(await check('Fixed the parser. `bun test` passed.')).toStartWith('Not completed: your result describes these commands as run, but no command in this task ran them:\n- `bun test`')
    const second = setup('code')
    second.managed.messages.push(tool('Bash', { command: 'bun test' }, '12 pass'))
    expect(await second.check('Fixed the parser. `bun test` passed.')).toBeUndefined()
    // Commands a sub-task ran are not in this chat: nothing is checked
    managed.messages.push(tool('mcp__session__new_task', { mode: 'code', message: 'x' }, 'done'))
    expect(await check('`npm run lint` passed.')).toBeUndefined()
  })

  it('Reviewer: a verdict milder than its own issues is refused', async () => {
    const { check } = setup('reviewer')
    const report = ['## Verdict', 'changes_requested', '', '## Coverage', 'fully_addresses', '', '## Issues', '- [critical; security] SQL injection in login', '', '## Summary', 'One paragraph.'].join('\n')
    expect(await check(report)).toStartWith('Not completed: your Issues list 1 critical issue, but the verdict is changes_requested.')
  })

  it('a link to a line that does not hold the code it names is refused', async () => {
    const { check, root } = setup('code')
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'src', 'a.ts'), 'const x = 1\n\nexport function parseLine() {}\n')
    const refusal = await check('I changed [`parseLine()`](src/a.ts:1).')
    expect(refusal).toContain('parseLine')
    expect(refusal).toContain('src/a.ts')
    expect(await check('I changed [`parseLine()`](src/a.ts:3).')).toBeUndefined()
  })

  it('Spec mode: an approved document changed since its checkpoint goes back through it first', async () => {
    const { check, managed, root } = setup('spec')
    const file = join(root, '.nexgile', 'specs', 'cart', 'requirements.md')
    mkdirSync(join(root, '.nexgile', 'specs', 'cart'), { recursive: true })
    writeFileSync(file, 'changed')
    managed.specReviews = { [file]: { spec: 'cart', phase: 'requirements', relative: '.nexgile/specs/cart/requirements.md', answeredAt: Date.now() - 1000, fingerprint: 'old' } }
    managed.messages.push(tool('Edit', { file_path: file }))
    expect(await check('The spec is done.')).toStartWith('The user approved .nexgile/specs/cart/requirements.md at a checkpoint, and it has changed since. Call spec_checkpoint with spec cart and phase requirements before you finish')
  })

  it('an accepted result is the turn\'s answer', async () => {
    const { sm, managed } = setup('code')
    expect(await completeTopLevelTask.call(sm, managed, 'Done.')).toEqual({ message: TASK_COMPLETED_ACK })
    expect(managed.turnCompletionResult).toBe('Done.')
  })
})
