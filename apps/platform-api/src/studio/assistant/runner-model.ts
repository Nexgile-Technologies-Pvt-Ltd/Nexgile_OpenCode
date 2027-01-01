/**
 * The model that reads the documents of a chat (STU-3) for `@nexgile/agent-ontology/from-documents`: each question is a job on the runner
 * of the assistant (`specs:runAgentJob`), with nothing but the question. Such a session has no tool at all, so whatever a document says,
 * there is nothing that it could make the model do.
 */
import type { DraftModel, DraftModelRequest } from '@nexgile/agent-ontology/from-sql'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/shared/specs'
import { SPEC_AGENT_BUDGET_ENDED } from '@nexgile/shared/specs/agent-chat-runner'
import type { StudioAnswerError } from '@nexgile/platform-client'
import type { RunnerCallDeps, RunnerCallTarget } from '../../modules/runners/call-runner.ts'
import { unreachableCode } from '../../specs/agent-jobs/runner-workspace.ts'
import { resultOfPush } from '../../specs/agent-jobs/dispatcher.ts'

const SERVICE = 'specs-agent'
const SEND_TIMEOUT_MS = 60_000
/** One question takes a minute or two. */
const QUESTION_TIMEOUT_MS = 600_000
/** Below this a question has no chance. */
const LEAST_COST_USD = 0.01
/** How long the runner has to say what stopped questions cost. */
const LAST_WORDS_MS = 5_000

/** Why the documents were not read to the end. */
export class ReadingEnded extends Error {
  override name = 'ReadingEnded'
  constructor(readonly code: StudioAnswerError) {
    super(`the documents were not read to the end: ${code}`)
  }
}

export interface RunnerModelOptions {
  runnerCalls: RunnerCallDeps
  target: RunnerCallTarget
  /** The workspace as the runner calls it. */
  workspace: string
  userId: string
  /** What the questions may still cost, and until when. */
  leftUsd: () => number
  deadline: number
  /** Questions side by side: each may use a part of what is left. */
  atOnce: number
  /** Which model answers. Without it, the one that the workspace has. */
  answers?: Pick<SpecAgentJobRequest, 'llmConnection' | 'model'>
  /** Told of each question that cost something, also of one that was stopped. */
  spent: (costUsd: number) => Promise<void>
}

export interface RunnerModel extends DraftModel {
  /** Stops the open questions, and every later one fails with this. */
  end(why: ReadingEnded): void
  /** Waits until the runner has said what the stopped questions cost. */
  close(): Promise<void>
}

interface Open {
  answered(result: SpecAgentJobResult): void
  failed(why: ReadingEnded): void
}

const promptOf = ({ instructions, answer, text }: DraftModelRequest): string =>
  `${instructions}\n\nAnswer with one JSON object that fits this JSON Schema, and with nothing before or after it:\n${JSON.stringify(answer)}\n\n# What you read\n\n${text}`

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0)

export function runnerModel({ runnerCalls, target, workspace, userId, leftUsd, deadline, atOnce, answers, spent }: RunnerModelOptions): RunnerModel {
  const actingFor = { userId }
  const open = new Map<string, Open>()
  /** Stopped questions whose cost the runner has not said yet. */
  const stopped = new Set<string>()
  let ended: ReadingEnded | null = null
  const listening = new AbortController()

  const end = (why: ReadingEnded): void => {
    ended ??= why
    for (const [jobId, { failed }] of open) {
      stopped.add(jobId)
      failed(ended)
      void runnerCalls.callRunner(target, 'specs:cancelAgentJob', [workspace, jobId], { service: SERVICE, actingFor, wake: false, timeoutMs: 10_000 }).catch(() => stopped.delete(jobId))
    }
    open.clear()
  }

  const listen = async (): Promise<void> => {
    try {
      for await (const push of runnerCalls.subscribeRunner(target, 'specs:agentJobFinished', { service: SERVICE, actingFor, signal: listening.signal })) {
        const result = resultOfPush(push)
        if (!result || (!open.has(result.jobId) && !stopped.has(result.jobId))) continue
        const waiting = open.get(result.jobId)
        open.delete(result.jobId)
        const cost = count(result.usage.costUsd)
        if (cost > 0) await spent(cost)
        stopped.delete(result.jobId)
        waiting?.answered(result)
      }
    } catch {
      // the connection to the runner is lost
    }
    if (!listening.signal.aborted) end(new ReadingEnded('runner_unavailable'))
  }
  const listened = listen()

  const job = (prompt: string): Promise<SpecAgentJobResult> => {
    if (ended) throw ended
    const timeoutMs = Math.min(QUESTION_TIMEOUT_MS, Math.floor(deadline - Date.now()))
    if (timeoutMs < 1_000) throw new ReadingEnded('timeout')
    const maxCostUsd = leftUsd() / atOnce
    if (maxCostUsd < LEAST_COST_USD) throw new ReadingEnded('cost_limit')
    const request: SpecAgentJobRequest = { jobId: Bun.randomUUIDv7(), prompt, maxCostUsd, timeoutMs, ...answers }
    const { promise, resolve, reject } = Promise.withResolvers<SpecAgentJobResult>()
    open.set(request.jobId, { answered: resolve, failed: reject })
    runnerCalls.callRunner(target, 'specs:runAgentJob', [workspace, request], { service: SERVICE, actingFor, timeoutMs: SEND_TIMEOUT_MS }).catch((error: unknown) => {
      if (open.delete(request.jobId)) reject(new ReadingEnded(unreachableCode(error)))
    })
    return promise
  }

  return {
    async ask(request) {
      const prompt = promptOf(request)
      for (let tries = 1; ; tries++) {
        const { ok, reply, error, detail, usage } = await job(prompt)
        const said = { model: usage.model || 'unknown', usage: { input: count(usage.inputTokens), output: count(usage.outputTokens) } }
        if (ok) return { text: (reply ?? '').toWellFormed().replaceAll('\0', ''), ...said }
        // no answer that can be read: the piece is asked again in halves
        if (detail === 'reply_too_large') return { text: '', ...said }
        if (error === 'cost_limit' || error === 'timeout') throw new ReadingEnded(error)
        if (detail === SPEC_AGENT_BUDGET_ENDED) throw new ReadingEnded(SPEC_AGENT_BUDGET_ENDED)
        // a model that is overloaded for a moment
        if (tries >= 2) throw new ReadingEnded('turn_failed')
      }
    },
    end,
    async close() {
      end(new ReadingEnded('lost'))
      const until = Date.now() + LAST_WORDS_MS
      while (stopped.size > 0 && Date.now() < until) await Bun.sleep(50)
      listening.abort()
      await listened
    },
  }
}
