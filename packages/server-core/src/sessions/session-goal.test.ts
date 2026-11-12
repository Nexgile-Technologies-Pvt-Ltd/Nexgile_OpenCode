/**
 * `/goal` on the session side (MSH-09, Claude Code's /goal): the goal saved in goal.json, what the
 * judge's verdicts do to it, a turn that fails, the `/goal` status report, and a reopened session
 * (a goal still in force carries over with its counters reset; one achieved does not come back).
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { GOAL_CONDITION_MAX_CHARS, type SessionGoalReport } from '@nexgile/shared/slash-commands/goal'
import { createGoalHandler, readSessionGoal, runEditorCommand } from './session-manager/editor-commands'

const root = mkdtempSync(join(tmpdir(), 'goal-test-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

function setup(id = `s-${Math.random().toString(36).slice(2)}`) {
  const managed: any = {
    id,
    workspace: { id: 'ws', rootPath: root },
    messages: [
      { id: 'u1', role: 'user', content: '/goal tests pass', timestamp: 1 },
      { id: 't1', role: 'tool', content: '', timestamp: 2, toolName: 'Bash', toolInput: { command: 'bun test' }, toolResult: '3 pass', isError: false },
      { id: 'a1', role: 'assistant', content: 'All three pass.', timestamp: 3 },
    ],
    tokenUsage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, contextTokens: 100, costUsd: 0 },
  }
  const manager: any = { sessions: new Map([[id, managed]]) }
  const file = join(root, 'sessions', id, 'goal.json')
  const saved = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf-8')) : null)
  return { managed, manager, file, saved, handler: createGoalHandler(managed) }
}

describe('/goal on the session', () => {
  it('sets the goal with its token baseline, and /goal reports time and spend', async () => {
    const { managed, manager, handler, saved } = setup()
    handler.setGoal!('tests pass')
    expect(handler.getActiveCondition()).toBe('tests pass')
    expect(saved()).toMatchObject({ condition: 'tests pass', status: 'active', attempts: 0, evaluations: 0, tokensAtStart: 120 })
    managed.tokenUsage = { ...managed.tokenUsage, inputTokens: 1_100, outputTokens: 120 }
    const report = await runEditorCommand.call(manager, managed.id, { kind: 'goalGet' }) as SessionGoalReport | null
    expect(report).toMatchObject({ condition: 'tests pass', status: 'active', tokensSpent: 1_100 })
    expect(report!.elapsedMs).toBeGreaterThanOrEqual(0)
    // The judge reads the conversation from the session's messages
    expect(handler.conversation!()).toContain('AGENT TOOL Bash: {"command":"bun test"}\nRESULT: 3 pass')
  })

  it('counts "not met" verdicts, then records the goal as met with its final figures', () => {
    const { managed, handler, saved } = setup()
    handler.setGoal!('tests pass')
    handler.recordVerdict({ verdict: 'not_met', reason: '1 fails' }, {})
    expect(saved()).toMatchObject({ status: 'active', attempts: 1, evaluations: 1, lastVerdict: 'not_met', lastReason: '1 fails' })
    managed.tokenUsage = { ...managed.tokenUsage, inputTokens: 600 }
    handler.recordVerdict({ verdict: 'met', reason: 'all pass' }, {})
    expect(saved()).toMatchObject({ status: 'met', attempts: 1, evaluations: 2, lastVerdict: 'met', tokensSpent: 500 })
    expect(typeof saved().endedAt).toBe('number')
    expect(handler.getActiveCondition()).toBeNull()
  })

  it('records an impossible goal as failed', () => {
    const { handler, saved } = setup()
    handler.setGoal!('x')
    handler.recordVerdict({ verdict: 'impossible', reason: 'no network' }, {})
    expect(saved()).toMatchObject({ status: 'impossible', lastReason: 'no network' })
    expect(handler.getActiveCondition()).toBeNull()
  })

  it('pauses on no progress or an unreachable judge, and the user\'s next message resumes it', () => {
    const { handler, saved } = setup()
    handler.setGoal!('x')
    handler.recordVerdict({ verdict: 'not_met', reason: 'nothing changed' }, { stop: 'stalled' })
    expect(saved()).toMatchObject({ status: 'paused', attempts: 1 })
    expect(handler.getActiveCondition()).toBeNull()
    expect(handler.resumeIfPaused!()).toBe(true)
    expect(handler.getActiveCondition()).toBe('x')
    expect(handler.resumeIfPaused!()).toBe(false)
    handler.recordVerdict(null, { error: '429 rate limit', judge: 'paused' })
    expect(saved()).toMatchObject({ status: 'paused', lastReason: '429 rate limit' })
    handler.resumeIfPaused!()
    handler.recordVerdict(null, { error: '402 Insufficient Balance', judge: 'cleared' })
    expect(saved()).toBeNull()
  })

  it('a failed turn clears the goal (an error only the user can fix) or pauses it', () => {
    const { handler, saved } = setup()
    handler.setGoal!('x')
    handler.turnFailed!('paused', 'Connection error')
    expect(saved()).toMatchObject({ status: 'paused', lastReason: 'Connection error' })
    handler.turnFailed!('cleared', '402 Insufficient Balance')
    expect(saved()).toBeNull()
  })

  it('refuses a condition over 4,000 characters', async () => {
    const { managed, manager } = setup()
    await expect(runEditorCommand.call(manager, managed.id, { kind: 'goalSet', condition: 'x'.repeat(GOAL_CONDITION_MAX_CHARS + 1) })).rejects.toThrow('The limit is 4,000')
    expect(readSessionGoal(managed)).toBeNull()
  })

  it('a reopened session carries an active goal over with its counters reset; an achieved one does not come back', () => {
    const write = (id: string, goal: object) => {
      mkdirSync(join(root, 'sessions', id), { recursive: true })
      writeFileSync(join(root, 'sessions', id, 'goal.json'), JSON.stringify(goal))
    }
    write('reopened-active', { condition: 'tests pass', status: 'paused', setAt: 1, attempts: 4, evaluations: 6, tokensAtStart: 5 })
    const active = setup('reopened-active')
    expect(readSessionGoal(active.managed)).toMatchObject({ condition: 'tests pass', status: 'active', attempts: 0, evaluations: 0, tokensAtStart: 120 })
    expect(active.saved().setAt).toBeGreaterThan(1)

    write('reopened-met', { condition: 'tests pass', status: 'met', setAt: 1, attempts: 1 })
    const met = setup('reopened-met')
    expect(readSessionGoal(met.managed)).toBeNull()
    expect(existsSync(met.file)).toBe(false)
  })
})
