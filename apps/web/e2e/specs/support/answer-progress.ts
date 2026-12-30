/**
 * LIV-2: plays what an agent does while it writes an answer, without a runner: the steps, the to-do list, its helpers (LIV-4)
 * and the text go through the platform's own code (`TurnSteps`, `writeProgress`, `endSteps`, `endHelpers`) into the answer that a question started, so the
 * page gets them with the stream as from a real turn. One process holds the database for the whole answer, with the stack's
 * own login (never printed), so that what is played is there at once.
 *
 * A stack that has runners would answer the question itself: the test gives the chat a model that never answers.
 */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { AgentChatProposal, AgentChatTodo, AgentWorkEnd } from '@nexgile/platform-client'
import type { SpecAgentChatStep } from '@nexgile/shared/specs/agent-chat-steps'
import type { SpecAgentChatHelper } from '@nexgile/shared/specs/agent-helpers'
import { REPO_ROOT } from '../../support/people.ts'

export interface Played {
  steps?: readonly SpecAgentChatStep[]
  todo?: AgentChatTodo
  /** LIV-4: helpers of the answer, each as it is now. */
  helpers?: readonly SpecAgentChatHelper[]
  /** Words that go after those the answer has; `from`: the answer goes back to these words first. */
  text?: string
  from?: string
  /** TIM-1: what changes in the work of a request to write, as `spec_agent_chat_messages.work` holds it: the platform made it when the question was asked. */
  work?: { startedAt?: string; spentUsd?: number; maxCostUsd?: number; part?: number; waitsUntil?: string | null; endedWhy?: AgentWorkEnd; needsUsd?: number }
  /** TIM-1: the pages that it writes, as `written_pages` holds them. */
  pages?: ReadonlyArray<{ key: string; title: string; documentId: string | null; proposalId: string | null; unit: 'requirements' | 'parts'; planned: readonly string[]; written: readonly string[] }>
  /** TIM-1: its proposals so far. */
  proposals?: readonly AgentChatProposal[]
  /** The answer ends. */
  end?: { status: 'done' | 'failed' | 'canceled'; errorCode?: string; costUsd?: number }
}

export interface AnswerPlayer {
  /** Resolves once it is stored and the streams were told. */
  play(what: Played): Promise<void>
  close(): Promise<void>
}

const PLAYER = `
import { createInterface } from 'node:readline'
import { loadConfig } from './src/config.ts'
import { connectDatabase } from './src/database.ts'
import { endHelpers } from './src/specs/agent-chat/helpers.ts'
import { endSteps, TurnSteps, writeProgress } from './src/specs/agent-chat/steps.ts'
import { notifyAnswer, readChat, readMessage } from './src/specs/agent-chat/store.ts'
const [orgId, chatId] = process.argv.slice(-2)
const db = await connectDatabase(loadConfig(process.env))
const steps = new TurnSteps(Date.now)
let turn = null
for await (const line of createInterface({ input: process.stdin })) {
  const what = JSON.parse(line)
  await db.withOrg(orgId, async (tx) => {
    if (!turn) {
      const [m] = await tx.named('e2e.progress.answer')\`select id from spec_agent_chat_messages where chat_id = \${chatId} and role = 'agent' and status = 'streaming' order by created_at desc limit 1\`
      const chat = await readChat(tx, chatId)
      turn = { chatId, messageId: m.id, projectId: chat.projectId, userId: chat.userId }
    }
    for (const step of what.steps ?? []) steps.step(step)
    if (what.todo) steps.todo(what.todo)
    for (const helper of what.helpers ?? []) steps.helper(helper)
    if (steps.pending || what.text !== undefined || what.from !== undefined) {
      const wrote = await writeProgress(tx, turn, { text: what.text ?? '', from: what.from ?? null, ...steps.take() })
      if (wrote === null) throw new Error('the answer is not being written any more')
    }
    if (what.work || what.pages || what.proposals) {
      const [now] = await tx.named('e2e.progress.work')\`update spec_agent_chat_messages set seq = seq + 1,
        work = case when \${what.work !== undefined} then jsonb_strip_nulls(work || \${JSON.stringify(what.work ?? {})}::text::jsonb) else work end,
        written_pages = case when \${what.pages !== undefined} then \${JSON.stringify(what.pages ?? [])}::text::jsonb else written_pages end,
        proposals = case when \${what.proposals !== undefined} then \${JSON.stringify(what.proposals ?? [])}::text::jsonb else proposals end
        where id = \${turn.messageId} and org_id = \${orgId} and status = 'streaming' and work is not null returning seq\`
      if (!now) throw new Error('the answer is no longer work, or is not being written any more')
      await notifyAnswer(tx, chatId, turn.messageId, now.seq)
    }
    if (what.end) {
      const message = await readMessage(tx, turn.messageId)
      const at = new Date()
      const ended = await endSteps(tx, message, { state: what.end.status === 'done' ? 'done' : 'stopped', at })
      const helpers = await endHelpers(tx, { id: message.id, seq: message.seq + ended }, at)
      const [done] = await tx.named('e2e.progress.end')\`update spec_agent_chat_messages set status = \${what.end.status}, error_code = \${what.end.errorCode ?? null}, finished_at = \${at}, seq = seq + \${ended + helpers + 1},
        cost_usd = \${what.end.costUsd ?? null}, helpers_seq = case when \${helpers > 0} then seq + \${ended + helpers} else helpers_seq end
        where id = \${turn.messageId} and org_id = \${orgId} and status = 'streaming' returning seq\`
      if (!done) throw new Error('the answer had ended')
      await notifyAnswer(tx, chatId, turn.messageId, done.seq)
      turn = null
    }
  }, { name: 'e2e.progress' })
  console.log('played')
}
await db.close()
`

/** Plays the chat's streaming answer (the next one, once it ended). */
export async function answerPlayer(orgId: string, chatId: string): Promise<AnswerPlayer> {
  const child = spawn('bun', ['--env-file=../../infra/.env.local', '-e', PLAYER, orgId, chatId], {
    cwd: join(REPO_ROOT, 'apps', 'platform-api'),
    env: { ...process.env, NEXGILE_REPO_ROOT: REPO_ROOT, DATABASE_POOL_MAX: '2' },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let errors = ''
  child.stderr.on('data', (d) => (errors = `${errors}${String(d)}`.slice(-2_000)))
  const waiting: Array<{ resolve(): void; reject(error: Error): void }> = []
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (line === 'played') waiting.shift()?.resolve()
  })
  const ended = new Promise<void>((resolve) =>
    child.once('exit', () => {
      for (const w of waiting.splice(0)) w.reject(new Error(`the player of the answer ended: ${errors}`))
      resolve()
    }),
  )
  return {
    play: (what) =>
      new Promise((resolve, reject) => {
        if (child.exitCode !== null) return reject(new Error(`the player of the answer ended: ${errors}`))
        waiting.push({ resolve, reject })
        child.stdin.write(`${JSON.stringify(what)}\n`)
      }),
    async close() {
      child.stdin.end()
      await ended
    },
  }
}
