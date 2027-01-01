/**
 * LST-3 (#2403): work that begins by itself works for whoever the workspace belongs to, so it begins only while they may start work there
 * (docs/cloud/roles.md#what-the-agent-may-do-for-somebody).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setPersonRights } from '@nexgile/shared/agent/person-rights'
import { resolveAutomationsConfigPath } from '@nexgile/shared/automations/resolve-config-path'
import { addWorkspace } from '@nexgile/shared/config'
import { onRefusedWork, type RefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { AUTOMATIONS_HISTORY_FILE } from '@nexgile/shared/automations/constants'
import { SessionManager } from './SessionManager.ts'
import { ownerMayNotStart } from './session-manager/owner-may-start.ts'

let root: string
let sm: SessionManager
let started: string[]
/** What the platform said of the owner; `asked`: for whom and for what somebody asked. */
let owner: 'yes' | 'no' | 'later'
let asked: Array<[string[], string]>

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'owner-may-start-'))
  sm = new SessionManager()
  sm.sessionsGate.markReady()
  started = []
  asked = []
  ;(sm as any).executePromptAutomation = async (opts: { prompt: string }) => { started.push(opts.prompt); return { sessionId: 's1' } }
  setPersonRights({
    behind: () => [],
    refusal: (people, act) => { asked.push([[...people], act]); return owner === 'yes' ? undefined : 'They may not.' },
    known: () => owner !== 'later',
  })
})
afterEach(() => {
  setPersonRights(null)
  rmSync(root, { recursive: true, force: true })
})

const history = async (): Promise<Array<{ skipped?: string; sessionId?: string }>> => {
  await new Promise(resolve => setTimeout(resolve, 20))
  const path = join(root, AUTOMATIONS_HISTORY_FILE)
  return existsSync(path) ? readFileSync(path, 'utf-8').trim().split('\n').map(line => JSON.parse(line)) : []
}

describe('whether the owner may start work', () => {
  it('asks for nobody and for the right to start threads', async () => {
    const told: RefusedWork[] = []
    onRefusedWork(one => { told.push(one) })
    owner = 'yes'
    expect(await ownerMayNotStart()).toBeNull()
    expect([asked, told]).toEqual([[[[], 'threads']], []])
    owner = 'no'
    expect(await ownerMayNotStart()).toContain('do not have the right "Start threads", this workspace has a repository that they may not read at its Git host, or they left')
    onRefusedWork(null)
    expect(told).toEqual([{ by: 'right', what: 'threads' }])
  })

  it('waits for the first answer of the platform, and starts nothing without one', async () => {
    owner = 'later'
    setTimeout(() => { owner = 'yes' }, 30)
    expect(await ownerMayNotStart(5_000)).toBeNull()
    owner = 'later'
    expect(await ownerMayNotStart(20)).toContain('the platform did not say')
  })

  it('is always so where nobody asks for rights, such as in the desktop app', async () => {
    setPersonRights(null)
    expect(await ownerMayNotStart(0)).toBeNull()
  })
})

describe('what begins by itself', () => {
  const prompts = () => (sm as any).runReadyPrompts('ws', root, [{ matcherId: 'm1', automationName: 'Nightly', prompt: 'Look.' }, { matcherId: 'm2', automationName: 'Other', prompt: 'Look too.' }])

  it('a time or an event starts nothing for an owner who may not, and its history says why', async () => {
    owner = 'no'
    await prompts()
    expect(started).toEqual([])
    expect((await history()).map(entry => entry.skipped)).toEqual([expect.stringContaining('may not start work here'), expect.stringContaining('may not start work here')])
    owner = 'yes'
    await prompts()
    expect(started).toHaveLength(2)
  })

  it('so does a wake link, an event of the Git server and a start from outside; Run now is the click of a person', async () => {
    if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
    const workspace = addWorkspace({ name: 'owner-may-start', rootPath: root })
    root = workspace.rootPath.replace(/^~(?=$|[\\/])/, homedir())
    mkdirSync(root, { recursive: true })
    writeFileSync(resolveAutomationsConfigPath(root), JSON.stringify({ automations: { SchedulerTick: [{ id: 't1', name: 'Nightly', cron: '0 9 * * *', actions: [{ type: 'prompt', prompt: 'Look.' }] }] } }))
    const run = (trigger: string) => (sm as any).runScheduledTask({ workspaceId: workspace.id, taskId: 't1', trigger })
    owner = 'no'
    for (const trigger of ['schedule', 'wake_link', 'github', 'start']) expect([trigger, await run(trigger)]).toEqual([trigger, { skipped: expect.stringContaining('may not start work here') }])
    expect(started).toEqual([])
    expect(await run('run_now')).toEqual({ sessionId: 's1' })
    owner = 'yes'
    expect(await run('wake_link')).toEqual({ sessionId: 's1' })
    expect(started).toHaveLength(2)
  })
})
