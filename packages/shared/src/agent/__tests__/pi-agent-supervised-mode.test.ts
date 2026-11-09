import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PiAgent } from '../pi-agent.ts'
import { cleanupModeState, initializeModeState } from '../mode-manager.ts'
import type { BackendConfig } from '../backend/types.ts'

const SESSION = '261109-pi-supervised'

let root: string
let workspace: string
let project: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pi-supervised-'))
  workspace = join(root, 'ws')
  project = join(root, 'project')
  mkdirSync(workspace, { recursive: true })
  mkdirSync(project, { recursive: true })
  initializeModeState(SESSION, 'allow-all')
})

afterEach(() => {
  cleanupModeState(SESSION)
  rmSync(root, { recursive: true, force: true })
})

function createAgent() {
  const config = {
    provider: 'pi',
    workspace: { id: 'ws-test', name: 'Test Workspace', rootPath: workspace },
    session: { id: SESSION, workspaceRootPath: workspace, createdAt: Date.now(), lastUsedAt: Date.now(), workingDirectory: project },
    isHeadless: true,
  } as unknown as BackendConfig
  const agent = new PiAgent(config)
  const sent: Array<Record<string, unknown>> = []
  ;(agent as any).send = (message: Record<string, unknown>) => { sent.push(message) }
  ;(agent as any).emitAutomationEvent = async () => {}
  return { agent, sent }
}

/** Step 1 writes a file; the response to `request` of step 2 is returned with the prompts shown. */
async function writeThenNextStep(agent: PiAgent, sent: Array<Record<string, unknown>>, answer: boolean) {
  const target = join(project, 'notes.txt')
  writeFileSync(target, 'before\n')
  ;(agent as any).supervisedStep = 1
  await (agent as any).handlePreToolUseRequest({ requestId: 'w1', toolName: 'Write', toolCallId: 'call-w1', input: { file_path: target, content: 'after\n' } })
  expect(sent.at(-1)).toMatchObject({ requestId: 'w1', action: 'allow' })
  writeFileSync(target, 'after\n') // the tool runs

  const prompts: Array<Record<string, unknown>> = []
  agent.onPermissionRequest = (request) => {
    prompts.push(request)
    agent.respondToPermission(request.requestId, answer, false)
  }
  ;(agent as any).supervisedStep = 2
  await (agent as any).handlePreToolUseRequest({ requestId: 'r2', toolName: 'Read', toolCallId: 'call-r2', input: { file_path: target } })
  return { prompts, response: sent.at(-1), target }
}

describe('PiAgent Supervised mode', () => {
  it('pauses the next step for a review of the files the last step edited', async () => {
    const { agent, sent } = createAgent()
    agent.setSupervised(true)
    const { prompts, response, target } = await writeThenNextStep(agent, sent, true)
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toMatchObject({ type: 'supervised_review', reviewToolCallIds: ['call-w1'], reviewFiles: [target], canRemember: false })
    expect(response).toMatchObject({ requestId: 'r2', action: 'allow' })
    expect(readFileSync(target, 'utf-8')).toBe('after\n')
  })

  it('turns the waiting call away when the user stops', async () => {
    const { agent, sent } = createAgent()
    agent.setSupervised(true)
    const { prompts, response } = await writeThenNextStep(agent, sent, false)
    expect(prompts).toHaveLength(1)
    expect(response).toMatchObject({ requestId: 'r2', action: 'block' })
    expect(String((response as { reason?: string }).reason)).toContain('stopped the task')
  })

  it('does not pause when Supervised mode is off', async () => {
    const { agent, sent } = createAgent()
    const { prompts, response } = await writeThenNextStep(agent, sent, true)
    expect(prompts).toHaveLength(0)
    expect(response).toMatchObject({ requestId: 'r2', action: 'allow' })
  })
})
