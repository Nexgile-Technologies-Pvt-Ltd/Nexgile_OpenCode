/**
 * "Generate plan" of a new task: the chat that writes the plan becomes the task's own, which its card opens. It showed
 * the app's instructions, and the one that asks for a repair, as messages of the person (dev172, #1120).
 */
import { afterAll, beforeAll, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { RPC_CHANNELS, type TaskGenerateAck } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../../../sessions/SessionManager'
import { registerTasksHandlers } from '../tasks'

const WORKSPACE = 'ws-tasks-generate'
const GOAL = 'List the classes that count a shift'
const PLAN = '```yaml\nid: list-classes\ntitle: List the classes\ngoal: List them\nnodes:\n  - id: look\n    prompt: Look\n```'
let root = ''

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'tasks-generate-'))
  const config = loadStoredConfig() ?? { workspaces: [], activeWorkspaceId: null, activeSessionId: null }
  saveConfig({ ...config, workspaces: [...config.workspaces, { id: WORKSPACE, name: 'Tasks', slug: WORKSPACE, rootPath: root, createdAt: Date.now() }] } as never)
})
afterAll(() => {
  const config = loadStoredConfig()!
  saveConfig({ ...config, workspaces: config.workspaces.filter(workspace => workspace.id !== WORKSPACE) })
  rmSync(root, { recursive: true, force: true })
})

it("shows the person's goal once, and neither the app's prompts nor the plan as text", async () => {
  const answers = ['no plan at all', PLAN]
  const sent: Array<{ message: string; options: Record<string, unknown> }> = []
  const done = new Set<(event: SessionCompletionEvent) => void>()
  const sessionManager = {
    createSession: async () => ({ id: 'task-chat' }),
    onSessionComplete: (listener: (event: SessionCompletionEvent) => void) => { done.add(listener); return () => { done.delete(listener) } },
    onSessionActivity: () => () => {},
    sendMessage: async (_id: string, message: string, _files: unknown, _stored: unknown, options: Record<string, unknown>) => {
      sent.push({ message, options })
      const finalText = answers.shift()
      setTimeout(() => { for (const listener of [...done]) listener({ sessionId: 'task-chat', workspaceId: WORKSPACE, reason: 'complete', finalText } as SessionCompletionEvent) }, 0)
    },
  }
  let generate: (ctx: unknown, workspaceId: string, request: { goal: string }) => Promise<TaskGenerateAck>
  const generated = new Promise<{ validation: { valid: boolean } }>(resolve => {
    registerTasksHandlers(
      {
        handle: (channel: string, handler: never) => { if (channel === RPC_CHANNELS.tasks.GENERATE) generate = handler },
        push: (channel: string, _target: unknown, _workspaceId: string, result: never) => { if (channel === RPC_CHANNELS.tasks.GENERATED) resolve(result) },
      } as never,
      { sessionManager, platform: { logger: { info() {}, warn() {}, error() {}, debug() {} } } } as never,
    )
  })

  expect(await generate!({}, WORKSPACE, { goal: GOAL })).toEqual({ orchestratorSessionId: 'task-chat' })
  expect((await generated).validation.valid).toBe(true)
  expect(sent).toHaveLength(2)
  expect(sent[0]!.message).not.toBe(GOAL)
  expect(sent[0]!.options).toMatchObject({ hidden: true, shownAs: GOAL, appReadsAnswer: true })
  expect(sent[1]!.options).toMatchObject({ hidden: true, appReadsAnswer: true })
  expect(sent[1]!.options).not.toHaveProperty('shownAs')
})
