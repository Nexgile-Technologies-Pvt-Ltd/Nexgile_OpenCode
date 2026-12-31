/**
 * Ask the agent with the line: the real services of the runners (line-world.ts) and a runner that is played, which only answers while its workspace runs.
 */
import { SentAgentChatMessage, type AgentChatCodeRead } from '@nexgile/platform-client'
import { checkSpecAgentChatRequest, type SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { shareAiConnection } from '../../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../../test/helpers/fake-runner-calls.ts'
import type { Person, WorldApp } from '../../../../../test/helpers/two-orgs.ts'
import { JobRegistry } from '../../../../jobs/registry.ts'
import { agentChatEnvOf, configureAgentChat } from '../../../../specs/agent-chat/env.ts'
import type { AgentChatEnv } from '../../../../specs/agent-chat/service.ts'
import { agentChatTurnsIdle, registerAgentChatTurnJobs, withAgentChatTurns } from '../../../../specs/agent-chat/turns.ts'
import { forgetRunnerWorkspace } from '../../../../specs/agent-jobs/runner-workspace.ts'
import { RunnerCallError, type RunnerCallDeps } from '../../call-runner.ts'
import { WorkspaceUnavailableError } from '../../errors.ts'
import type { RunnerServices } from '../../index.ts'
import type { LineWorld } from './line-world.ts'

export const ENGINE_WS = 'engine-ws-line'

/** `runner.deps`, but a call first gets the workspace to run, as `callRunner` does. */
export function overRunners(runner: FakeRunnerCalls, runners: RunnerServices): RunnerCallDeps {
  return {
    ...runner.deps,
    callRunner: async (target, channel, args, opts) => {
      try {
        if (opts.wake === false) {
          if (!(await runners.runningEndpoint(target.orgId, target.workspaceId))) throw new RunnerCallError('workspace_unavailable', 'not running', 'not_running')
        } else await runners.ensureRunning(target.orgId, target.workspaceId, 'platform_call', { actor: { type: 'system', id: 'platform:test' } })
      } catch (err) {
        if (err instanceof WorkspaceUnavailableError) throw new RunnerCallError('workspace_unavailable', err.message, err.reason, { cause: err })
        throw err
      }
      return (await runner.deps.callRunner(target, channel, args, opts)) as never
    },
  }
}

export interface Turn {
  req: SpecAgentChatRequest
  workspaceId: string
  /** The agent's last words: the answer ends, and its runner has nothing more to do. */
  answers(text?: string): Promise<void>
}

export interface AskWorld {
  env: AgentChatEnv
  registry: JobRegistry
  runners: RunnerServices
  runner: FakeRunnerCalls
  /** How the runner takes an answer of Specs, for a test that has the runner take others too. */
  sends: Parameters<FakeRunnerCalls['onCall']>[1]
  /** What reached a runner, in order. */
  turns: Turn[]
  /** Answers at once when set; otherwise the test calls `answers`. */
  script: { atOnce: boolean }
  ask(who: Person, projectId: string, text: string, chatId?: string): Promise<{ chatId: string; messageId: string }>
  message(id: string): Promise<{ status: string; text: string; errorCode: string | null; codeRead: AgentChatCodeRead | null }>
  ended(id: string): Promise<string>
  close(): Promise<void>
}

export async function askWorld(l: LineWorld, org: { orgId: string; owner: Person }): Promise<AskWorld> {
  const { w } = l
  const app: WorldApp = w.app()
  await shareAiConnection(app, org.owner, org.orgId)
  const runners = l.services()
  const runner = createFakeRunnerCalls()
  const turns: Turn[] = []
  const script = { atOnce: true }
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('codebaseIndex:status', () => [])
  const sends: AskWorld['sends'] = (args, call) => {
    const req = checkSpecAgentChatRequest(args[1])
    const orgId = call.target.orgId
    const turn: Turn = {
      req,
      workspaceId: call.target.workspaceId,
      async answers(text = 'It is in the settings.') {
        runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: 1, kind: 'done', text, usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.001, model: 'scripted', toolCalls: 0 }, toolsUnreachable: false, ...(req.repositories?.length ? { commits: Object.fromEntries(req.repositories.map((name) => [name, 'c'.repeat(40)])) } : {}) }])
        const until = performance.now() + 5_000
        while ((await self.message(req.messageId)).status === 'streaming' && performance.now() < until) await Bun.sleep(10)
        await l.saysIdle(orgId, turn.workspaceId)
      },
    }
    turns.push(turn)
    if (script.atOnce) setTimeout(() => void turn.answers().catch(() => undefined), 5)
    return { sessionId: `s-${turns.length}`, continued: false, toolsReachable: true }
  }
  runner.onCall('specs:agentChatSend', sends)
  runner.onCall('specs:agentChatCancel', () => ({ stopped: true }))
  const base = agentChatEnvOf(app.deps)
  const env = withAgentChatTurns(
    { ...base, now: () => w.clock.now, flagEnabled: () => true },
    { runnerCalls: overRunners(runner, runners), runners, toolFlag: () => false, mcpUrl: 'http://runner-reachable.test/mcp', flushMs: 20, statusPollMs: 50, busyRetryMs: 20 },
  )
  configureAgentChat(env)
  const registry = new JobRegistry()
  registerAgentChatTurnJobs(registry)
  const path = `/api/v1/orgs/${org.orgId}`
  const self: AskWorld = {
    env, registry, runners, runner, turns, script, sends,
    async ask(who, projectId, text, chatId) {
      if (!chatId) {
        const made = await app.call(who, 'POST', `${path}/spec-projects/${projectId}/agent-chats`, {})
        if (made.status !== 201) throw new Error(`create answered ${made.status} ${made.text}`)
        chatId = made.body.chat.id as string
      }
      const sent = await app.call(who, 'POST', `${path}/agent-chats/${chatId}/messages`, { text })
      if (sent.status !== 202) throw new Error(`send answered ${sent.status} ${sent.text}`)
      return { chatId, messageId: SentAgentChatMessage.parse(sent.body).answer.id }
    },
    async message(id) {
      const [row] = (await w.t.admin`select status, text, error_code as "errorCode", code_read as "codeRead" from spec_agent_chat_messages where id = ${id}`) as Array<Awaited<ReturnType<AskWorld['message']>>>
      if (!row) throw new Error('no such message')
      return row
    },
    async ended(id) {
      const until = performance.now() + 15_000
      for (;;) {
        const m = await self.message(id)
        if (m.status !== 'streaming') return m.status
        if (performance.now() > until) throw new Error('the answer did not end')
        await Bun.sleep(10)
      }
    },
    async close() {
      for (const t of turns.splice(0)) await t.answers().catch(() => undefined)
      await w.t.admin`update spec_agent_chat_messages set status = 'failed', finished_at = now() where status = 'streaming'`
      await agentChatTurnsIdle()
      configureAgentChat(null)
      forgetRunnerWorkspace()
    },
  }
  return self
}
