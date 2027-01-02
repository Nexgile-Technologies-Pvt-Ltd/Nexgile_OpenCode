/**
 * A model for the work of an answer that is asked in pieces: the documents of a chat (reading.ts), and the texts of tools (tool-texts/work.ts). The pieces
 * count in the time and the cost of the answer. They end when the answer ends: by its person, by another instance, by its limits, or when Studio is
 * turned off.
 */
import { throughOutage, type OrgTx } from '@nexgile/db'
import type { RunnerCallTarget } from '../../modules/runners/call-runner.ts'
import { ReadingEnded, runnerModel, type RunnerModel, type RunnerModelOptions } from './runner-model.ts'
import type { AssistantEnv, AssistantTurn } from './service.ts'
import { isStreaming, keepReadingCost } from './store.ts'
import type { AssistantTurnsDeps } from './turns.ts'

/** Questions to the model side by side. */
export const AT_ONCE = 4

export interface ReadingRunner {
  target: RunnerCallTarget
  workspace: string
}
type InOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => Promise<T>

export interface TurnModel {
  model: RunnerModel
  costUsd(): number
  /** The answer has ended elsewhere. */
  isLost(): void
  /** The work is over: waits until the runner has said what it cost. */
  close(): Promise<void>
}

/** A transaction in the answer's organisation, which waits for a database that is away for a moment. */
export const inOrgOf = (env: AssistantEnv, turn: AssistantTurn): InOrg => (name, work) =>
  throughOutage(() => env.db.withOrg(turn.orgId, work, { userId: turn.userId, name: `studio.assistant.${name}` }), {
    onAway: ({ reason }) => env.logger.warn('Studio assistant: the database did not answer while the model was asked; it is asked again', {
      event: 'studio.assistant.db_away', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId, reason,
    }),
  })

export function modelOfTurn(
  env: AssistantEnv, deps: AssistantTurnsDeps, turn: AssistantTurn, runner: ReadingRunner, { signal, deadline, answers, spent }: { signal: AbortSignal; deadline: number; answers?: RunnerModelOptions['answers']; spent?: (tx: OrgTx, more: number) => Promise<void> },
): TurnModel {
  const inOrg = inOrgOf(env, turn)
  let costUsd = 0
  const model = runnerModel({
    runnerCalls: deps.runnerCalls, ...runner, userId: turn.userId, deadline, atOnce: AT_ONCE, ...(answers && { answers }),
    leftUsd: () => turn.maxCostUsd - costUsd,
    async spent(more) {
      costUsd += more
      const all = costUsd
      await inOrg('reading_cost', async (tx) => {
        // in the order in which the chats of a person go who deletes them all: what a chat names, then its messages
        await spent?.(tx, more)
        await keepReadingCost(tx, turn.messageId, all)
      })
    },
  })
  const isLost = () => model.end(new ReadingEnded('lost'))
  if (signal.aborted) isLost()
  signal.addEventListener('abort', isLost)

  // the answer can be ended by another instance, by its time, or by Studio being turned off
  let isOver = false
  const watch = async () => {
    let flagAt = Date.now()
    for (;;) {
      await Bun.sleep(Math.max(0, Math.min(deps.statusPollMs ?? 2_000, deadline - Date.now())))
      if (isOver) return
      const now = Date.now()
      if (now >= deadline) return model.end(new ReadingEnded('timeout'))
      if (now - flagAt >= (deps.flagPollMs ?? 10_000)) {
        flagAt = now
        if (!deps.enabled(turn.orgId, turn.userId)) return model.end(new ReadingEnded('feature_disabled'))
      }
      if (!(await inOrg('reading_status', (tx) => isStreaming(tx, turn.messageId)).catch(() => true))) return isLost()
    }
  }
  void watch()
  return {
    model, isLost,
    costUsd: () => costUsd,
    async close() {
      isOver = true
      signal.removeEventListener('abort', isLost)
      await model.close()
    },
  }
}
