/**
 * LST-3 (#2403), CTL-1: a run of an automation that begins by itself while its budget is used up begins no chat, and its history says why
 * (docs/cloud/budgets.md, "In a workspace"). Without this each time of a schedule left a chat in which nothing happened, and "done" in the history.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BudgetEndNotice } from '@nexgile/core/types'
import { AUTOMATIONS_HISTORY_FILE } from '@nexgile/shared/automations/constants'
import { resolveAutomationsConfigPath } from '@nexgile/shared/automations/resolve-config-path'
import { addWorkspace } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { SessionManager } from './SessionManager.ts'
import { setTurnBudgets, type RunToBegin } from './session-manager/budget-end.ts'

const END: BudgetEndNotice = { scope: 'person', work: 'all', period: 'month', amountUsd: 10, resetsAt: '2099-02-01T00:00:00.000Z', timeZone: 'UTC' }
const WORDS = "Not started: This month's budget of the person whom this work is for is used."
let root: string
let sm: SessionManager
let started: string[]
let asked: RunToBegin[]
let answer: () => Promise<BudgetEndNotice | null>

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'run-without-money-'))
  sm = new SessionManager()
  sm.sessionsGate.markReady()
  started = []
  asked = []
  ;(sm as any).executePromptAutomation = async (opts: { prompt: string }) => { started.push(opts.prompt); return { sessionId: 's1' } }
  setTurnBudgets(null, run => { asked.push(run); return answer() })
})
afterEach(() => {
  setTurnBudgets(null)
  rmSync(root, { recursive: true, force: true })
})
const history = async (): Promise<Array<{ skipped?: string; sessionId?: string; ok?: boolean }>> => {
  await new Promise(resolve => setTimeout(resolve, 20))
  const path = join(root, AUTOMATIONS_HISTORY_FILE)
  return existsSync(path) ? readFileSync(path, 'utf-8').trim().split('\n').map(line => JSON.parse(line)) : []
}

describe('a run that begins by itself while its budget is used up', () => {
  const prompts = () => (sm as any).runReadyPrompts('ws', root, [{ matcherId: 'm1', automationName: 'Nightly', prompt: 'Look.', llmConnection: 'ours', model: 'small' }])

  it('at its time, and its history says why; with money again it begins', async () => {
    answer = async () => END
    await prompts()
    expect([started, asked]).toEqual([[], [{ automationId: 'm1', connection: 'ours', model: 'small' }]])
    expect(await history()).toEqual([expect.objectContaining({ ok: true, skipped: expect.stringContaining(WORDS) })])
    // the amount is only for whoever it belongs to
    expect((await history())[0]!.skipped).not.toContain('10')
    answer = async () => null
    await prompts()
    expect([started.length, (await history()).at(-1)]).toEqual([1, expect.objectContaining({ sessionId: 's1' })])
  })

  it('begins when nobody can say now whether there is money: its chat asks again', async () => {
    answer = async () => { throw new Error('away') }
    await prompts()
    expect(started).toHaveLength(1)
  })

  it('so does a wake link; whoever presses Run now reads it in the chat, and the platform asked for what came from outside', async () => {
    if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
    const workspace = addWorkspace({ name: 'run-without-money', rootPath: root })
    root = workspace.rootPath.replace(/^~(?=$|[\\/])/, homedir())
    mkdirSync(root, { recursive: true })
    writeFileSync(resolveAutomationsConfigPath(root), JSON.stringify({ automations: { SchedulerTick: [{ id: 't1', name: 'Nightly', cron: '0 9 * * *', actions: [{ type: 'prompt', prompt: 'Look.' }] }] } }))
    const run = (trigger: string, more = {}) => (sm as any).runScheduledTask({ workspaceId: workspace.id, taskId: 't1', trigger, ...more })
    answer = async () => END
    for (const trigger of ['schedule', 'wake_link']) expect([trigger, await run(trigger)]).toEqual([trigger, { skipped: expect.stringContaining(WORDS) }])
    expect([started, asked.at(-1)]).toEqual([[], { automationId: 't1' }])
    expect((await history()).map(({ skipped }) => skipped)).toEqual([expect.stringContaining(WORDS), expect.stringContaining(WORDS)])
    expect(await run('run_now')).toEqual({ sessionId: 's1' })
  })
})
