/**
 * LST-3: an agent merges for somebody by what holds at the moment of the merge. What the host heard of their rights can be half a minute old, and a
 * card can wait for an answer for hours.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts'
import { setRulesOfSessions } from '../../rule-sets/in-force.ts'
import type { BackendConfig } from '../backend/types.ts'
import { setPersonRights, type PersonAct } from '../core/person-rights.ts'
import { cleanupModeState, initializeModeState, type PermissionMode } from '../mode-manager.ts'
import { PiAgent } from '../pi-agent.ts'

const SESSION = 'pi-rights-session'
const MERGE = { requestId: 'req-1', toolName: 'Bash', input: { command: 'gh pr merge 12 --squash' } }

let heldNow: PersonAct[] // what the platform would refuse now
let asked: number

function agentIn(mode: PermissionMode) {
  initializeModeState(SESSION, mode)
  const agent = new PiAgent({
    provider: 'pi',
    workspace: { id: 'ws-test', name: 'Test Workspace', rootPath: '/tmp/pi-rights-ws' },
    session: { id: SESSION, workspaceRootPath: '/tmp/pi-rights-ws', createdAt: Date.now(), lastUsedAt: Date.now(), workingDirectory: '/tmp/pi-rights-project' },
    isHeadless: true,
  } as unknown as BackendConfig)
  const sent: Array<Record<string, unknown>> = []
  agent.send = (message: Record<string, unknown>) => void sent.push(message)
  Object.assign(agent, { emitAutomationEvent: async () => {} })
  return { agent, said: () => sent.filter((one) => one.type === 'pre_tool_use_response').map(({ action, reason }) => [action, ...(reason ? [reason] : [])]) }
}

beforeEach(() => {
  addTrustedFolder('/tmp/pi-rights-project')
  let known: PersonAct[] = []
  heldNow = []
  asked = 0
  setPersonRights({
    behind: () => ['mia'],
    refusal: (_, act) => (known.includes(act) ? `no ${act}` : undefined),
    known: () => true,
    askNow: async () => {
      asked++
      await Bun.sleep(1)
      known = heldNow
    },
  })
})
afterEach(() => {
  setPersonRights(null)
  setRulesOfSessions(null)
  cleanupModeState(SESSION)
  removeTrustedFolder('/tmp/pi-rights-project')
})

/** The call until its card stands; `allow` answers it. */
async function toTheCard(agent: PiAgent, call = MERGE): Promise<{ allow: () => Promise<void> }> {
  const card = new Promise<string>((resolve) => { agent.onPermissionRequest = ({ requestId }) => resolve(requestId) })
  const handled = agent.handlePreToolUseRequest(call)
  const id = await card
  return { allow: async () => { agent.respondToPermission(id, true, false); await handled } }
}

describe('PiAgent: a merge for somebody', () => {
  it('is refused when the right was taken away a second ago', async () => {
    const { agent, said } = agentIn('allow-all')
    heldNow = ['merge']
    await agent.handlePreToolUseRequest(MERGE)
    expect([asked, said()]).toEqual([1, [['block', 'no merge']]])
  })

  it('goes on when it was given back a second ago, and nothing else waits for an answer', async () => {
    const { agent, said } = agentIn('allow-all')
    heldNow = ['merge']
    await agent.handlePreToolUseRequest(MERGE)
    heldNow = []
    await agent.handlePreToolUseRequest(MERGE)
    expect(said()[1]![0]).not.toBe('block')
    await agent.handlePreToolUseRequest({ ...MERGE, input: { command: 'git push origin feature' } })
    expect([asked, said()[2]![0] === 'block']).toEqual([2, false])
  })

  it('does not run when the right went while the card waited, whoever pressed Allow', async () => {
    const { agent, said } = agentIn('ask')
    const { allow } = await toTheCard(agent)
    heldNow = ['merge']
    await allow()
    expect(said()).toEqual([['block', 'no merge']])
  })

  it('runs after Allow when nothing changed', async () => {
    const { agent, said } = agentIn('ask')
    await (await toTheCard(agent)).allow()
    expect(said()).toHaveLength(1)
    expect(said()[0]![0]).not.toBe('block')
  })

  it('does not run when a set of rules came while the card waited', async () => {
    const { agent, said } = agentIn('ask')
    const { allow } = await toTheCard(agent)
    setRulesOfSessions(() => ({ rules: { mergeWhenReady: false }, saidBy: { mergeWhenReady: ['Strict'] } }))
    await allow()
    expect(said()).toHaveLength(1)
    expect(said()[0]).toEqual(['block', expect.stringContaining('do not let an agent merge')])
  })
})
