/**
 * TIM-4: an answer whose workspace cannot run now, because all are busy, waits in line and begins by itself (modules/runners/line/).
 *
 * The answer stays `streaming`, and says that it waits (`code_read.wait` with `for: 'line'`). Its instance lets go of it. Once a workspace is free the job
 * `agent_chat.line_start` starts the turn again from its first step, in any worker: the prompt is made then, so a question that was changed meanwhile, a
 * document that somebody wrote in, or rights that were taken away count. The answer's time counts from there too (`timeOfAnswer`, for the watchdog).
 * Whatever ends the answer takes it out of the line (service.ts `finishTurnIn`). `changeWaiting` gives a question other words while it waits.
 */
import type { OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Line } from '../../modules/runners/line/line.ts'
import type { LineKind, LineRank } from '../../modules/runners/line/order.ts'
import { leaveLine, openRow } from '../../modules/runners/line/store.ts'
import { chatSubject, takePlace, timeSinceLine, type Taken } from '../../modules/runners/line/work.ts'
import { MAX_STARTING_MS } from '../../modules/runners/call-runner.ts'
import { AGENT_CHAT_LIMITS } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { noteChanged, noteInLine, waitedUntil } from './code-read.ts'
import { configuredAgentChatEnv } from './env.ts'
import { isArchived } from '../authz.ts'
import { finishTurn, type AgentChatEnv, type AgentChatTurnStart } from './service.ts'
import { ownChat, readMessage, streamingMessage, type AgentChatMessageRow } from './store.ts'

/** The PLT-02 job that starts the turn of an answer whose place is free (payload: the turn, ids and numbers only). */
export const AGENT_CHAT_LINE_JOB = 'agent_chat.line_start'
const MAX_ATTEMPTS = 3

const ID = '01a2273d-97a2-7000-9e62-918f72541c99'
const SAMPLE: AgentChatTurnStart = { orgId: ID, projectId: ID, chatId: ID, userId: ID, questionId: ID, messageId: ID, maxCostUsd: 1, startedAt: 0 }

/** A question of a person comes first; what an automation or a long run does waits behind it. */
async function kindOf(tx: OrgTx, turn: AgentChatTurnStart): Promise<{ kind: LineKind; rank: LineRank }> {
  if (turn.recovery) return { kind: 'run', rank: 3 }
  const [row] = await tx.named('specs.agent_chat.line_kind')<{ automation: boolean }>`
    select automation_run_id is not null and automation_message_id = ${turn.messageId} as automation from spec_agent_chats where id = ${turn.chatId} and org_id = ${tx.orgId}`
  return row?.automation ? { kind: 'automation', rank: 3 } : { kind: 'chat', rank: 1 }
}

/** A job holds ids and numbers only: what the parts of a longer answer (TIM-1) said is read again when it begins. */
const withoutText = (turn: AgentChatTurnStart): AgentChatTurnStart => (turn.work ? { ...turn, work: { ...turn.work, text: '' } } : turn)

/**
 * A place for the turn. `waiting`: the answer says so, and its instance has nothing to do any more. `waited`: it did wait, and its time counts from now.
 * Rejects when its workspace may not start at all.
 */
export async function placeForTurn(env: AgentChatEnv, line: Line | undefined, turn: AgentChatTurnStart, workspaceId: string, repositories: number): Promise<Taken> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(turn.orgId, work, { name: `specs.agent_chat.line_${name}` })
  const at = () => new Date(env.now())
  const isOn = line?.isOn(turn.orgId) ?? false
  const work = isOn ? await inOrg('kind', (tx) => kindOf(tx, turn)) : null
  const taken = await takePlace(line, env.logger, turn.orgId, workspaceId, {
    subject: chatSubject(turn.messageId),
    ...(work ?? { kind: 'chat', rank: 1 }),
    userId: turn.userId,
    projectId: turn.projectId,
    resume: { kind: AGENT_CHAT_LINE_JOB, payload: { turn: withoutText(turn) }, maxAttempts: MAX_ATTEMPTS },
    reason: 'platform_call',
    actor: { type: 'system', id: 'platform:specs-agent' },
  })
  if (taken.state === 'waiting') {
    env.logger.info('Ask the agent: the answer waits in line for a workspace', { event: 'specs.agent_chat.waits_in_line', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId, blocked_by: taken.blockedBy })
    // stopped or deleted in this moment: nobody waits for it any more
    await inOrg('waits', async (tx) => {
      if (!(await noteInLine(tx, turn, repositories, 'getting', at()))) await leaveLine(tx, chatSubject(turn.messageId), at(), 'gone')
    })
  } else await inOrg('over', (tx) => noteInLine(tx, turn, repositories, 'over', at()))
  return taken
}

/** From when the time of a streaming answer counts that had to wait, for its workspace or for the code; null for one that did not. */
export async function timeOfAnswer(tx: OrgTx, message: Pick<AgentChatMessageRow, 'id' | 'codeRead'>, nowMs: number): Promise<number | null> {
  const wait = message.codeRead?.wait
  if (wait?.for === 'line' && wait.state === 'getting') {
    const since = await timeSinceLine(tx, chatSubject(message.id), new Date(nowMs))
    if (since) return since.getTime()
  }
  return waitedUntil(message.codeRead, nowMs, MAX_STARTING_MS)
}

/**
 * The person's other words for a question whose answer waits in line. The prompt is made when the turn starts, and the row of the line is locked here, so
 * the agent gets the new words or this is refused: 409 `not_queued`. The answers to a card of questions are what was chosen there, and stay as they are.
 * So does a question that an earlier part of a longer answer (TIM-1) worked on.
 */
export async function changeWaiting(env: AgentChatEnv, orgId: string, userId: string, chatId: string, messageId: string, change: { text: string; was: string }): Promise<{ projectId: string; message: AgentChatMessageRow }> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, chatId, userId, { lock: true })
      const message = await readMessage(tx, messageId, { lock: true })
      if (!message || message.chatId !== chat.id || message.role !== 'person') throw new ApiError('not_found')
      const answer = await streamingMessage(tx, chat.id, { lock: true })
      const row = answer && (await openRow(tx, chatSubject(answer.id)))
      const turn = row?.resume?.payload.turn as AgentChatTurnStart | undefined
      if (!answer || row?.state !== 'waiting' || turn?.questionId !== message.id || message.answers || (turn.work?.part ?? 1) > 1) throw new ApiError('not_queued')
      const newLines = (text: string) => text.replace(/\r\n?/g, '\n')
      if (newLines(change.was) !== newLines(message.text)) throw new ApiError('conflict', 'This question was changed meanwhile.', { details: { reason: 'changed' } })
      // DSI-6: as when it was sent
      const text = await enforceText(tx, newLines(change.text), AGENT_CHAT_LIMITS.messageChars)
      if (text !== message.text) {
        await tx.named('specs.agent_chat.waiting_changed')`update spec_agent_chat_messages set text = ${text} where id = ${message.id} and org_id = ${tx.orgId}`
        await noteChanged(tx, turn, new Date(env.now()))
      }
      return { projectId: chat.projectId, message: { ...message, text } }
    },
    { userId, name: 'specs.agent_chat.change_waiting' },
  )
}

export function registerAgentChatLineJob(registry: JobRegistry, here: { shuttingDown: () => boolean; holds: (messageId: string) => boolean }): void {
  if (registry.has(AGENT_CHAT_LINE_JOB)) return
  registry.register(AGENT_CHAT_LINE_JOB, {
    samplePayload: { turn: { ...SAMPLE } },
    maxAttempts: MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const turn = payload.turn as AgentChatTurnStart | undefined
      if (!ctx.orgId || !turn || turn.orgId !== ctx.orgId) return
      if (here.shuttingDown()) throw new Error('This instance shuts down: another one goes on with the answer that waited in line')
      const env = configuredAgentChatEnv()
      if (!env?.startTurn) throw new Error('Ask the agent is not configured in this process (configureAgentChat)')
      const state = await ctx.db.withOrg(
        ctx.orgId,
        async (tx): Promise<AgentChatTurnStart | 'over' | 'deleted'> => {
          const answer = await readMessage(tx, turn.messageId)
          if (answer?.status === 'streaming') {
            if (await isArchived(tx, turn.projectId)) return 'deleted'
            if (turn.work === undefined) return turn
            // TIM-1: another part of the answer began meanwhile
            return answer.work?.part === turn.work.part ? { ...turn, work: { ...turn.work, text: answer.text, waited: true } } : 'over'
          }
          await leaveLine(tx, chatSubject(turn.messageId), new Date(env.now()), 'gone')
          return 'over'
        },
        { name: 'specs.agent_chat.line_start' },
      )
      // nobody reads the answer in a project that was deleted while it waited
      if (state === 'deleted') await finishTurn(env, { orgId: turn.orgId, messageId: turn.messageId, status: 'canceled', queue: 'keep' })
      else if (state !== 'over' && !here.holds(turn.messageId)) env.startTurn(state)
    },
  })
}
