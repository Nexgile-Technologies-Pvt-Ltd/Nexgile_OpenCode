/**
 * TIM-4: an answer of Studio's assistant whose workspace cannot run now, because all are busy, waits in line (modules/runners/line/). It stays an answer
 * that is written, without a word yet, and its time counts from its place.
 */
import type { OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Line } from '../../modules/runners/line/line.ts'
import { leaveLine } from '../../modules/runners/line/store.ts'
import { placeOrRest, studioSubject, timeSinceLine, type Place } from '../../modules/runners/line/work.ts'
import type { AssistantEnv, AssistantTurn } from './service.ts'
import { isStreaming } from './store.ts'

/** The job that goes on with an answer whose place is free (payload: the turn, ids and numbers only). */
export const STUDIO_LINE_JOB = 'studio.assistant.line_start'
const MAX_ATTEMPTS = 3
const ID = '01a2273d-97a2-7000-9e62-918f72541c99'
const SAMPLE: AssistantTurn = { orgId: ID, projectId: ID, chatId: ID, messageId: ID, userId: ID, maxCostUsd: 1, timeoutMs: 1 }

/** A place for the answer, or null: it waits. Rejects when its workspace may not start at all. */
export function placeForAnswer(env: AssistantEnv, line: Line | undefined, turn: AssistantTurn, workspaceId: string): Promise<Place | null> {
  return placeOrRest(
    { ...env, line },
    turn.orgId,
    workspaceId,
    {
      subject: studioSubject(turn.messageId),
      kind: 'studio',
      rank: 1,
      userId: turn.userId,
      resume: { kind: STUDIO_LINE_JOB, payload: { turn }, maxAttempts: MAX_ATTEMPTS },
      reason: 'platform_call',
      actor: { type: 'system', id: 'platform:studio-assistant' },
    },
    (tx) => isStreaming(tx, turn.messageId),
  )
}

/** When an answer that waited has to be over: its time counts from its place. Null: the line says nothing about it. */
export async function dueOfWaiting(tx: OrgTx, messageId: string, now: Date, afterMs: number): Promise<Date | null> {
  const since = await timeSinceLine(tx, studioSubject(messageId), now)
  return since && new Date(since.getTime() + afterMs)
}

export function registerStudioLineJob(registry: JobRegistry, env: () => AssistantEnv, isHere: (messageId: string) => boolean): void {
  registry.register(STUDIO_LINE_JOB, {
    samplePayload: { turn: { ...SAMPLE } },
    maxAttempts: MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const turn = payload.turn as AssistantTurn | undefined
      if (!ctx.orgId || turn?.orgId !== ctx.orgId) return
      const goesOn = await ctx.db.withOrg(
        ctx.orgId,
        async (tx) => {
          if (await isStreaming(tx, turn.messageId)) return true
          await leaveLine(tx, studioSubject(turn.messageId), ctx.now(), 'gone')
          return false
        },
        { name: 'studio.assistant.line_start' },
      )
      if (goesOn && !isHere(turn.messageId)) env().startTurn(turn)
    },
  })
}
