/**
 * What a piece of work does around its place in the line (TIM-4): it asks for one, lets go when it has to wait, keeps the place while it goes to its
 * runner, and says when it began there. Its request ends with `leaveLine` in the transaction that ends the work.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { Logger } from '../../../observability/logger.ts'
import type { Line, LineAnswer, LineRequest } from './line.ts'
import { leaveLine, NOT_BEGUN_MS, openRow, type LineRow } from './store.ts'

/** An answer of the agent in a chat, as the line knows it. */
export const chatSubject = (messageId: string): string => `chat:${messageId}`
/** An agent job (specs/agent-jobs). */
export const jobSubject = (jobId: string): string => `job:${jobId}`
/** The test agent's work on a test run (testing/agent-run.ts), one test case after the other. */
export const testSubject = (agentRunId: string): string => `test:${agentRunId}`
/** A walk of the test agent through a program (specs/lost-programs). */
export const sessionSubject = (sessionId: string): string => `session:${sessionId}`

/** An answer of Studio's assistant (studio/assistant). */
export const studioSubject = (messageId: string): string => `studio:${messageId}`

/** Four times within the time after which work that does not begin is given to another instance. */
const HOLD_EVERY_MS = NOT_BEGUN_MS / 4

export interface Place {
  /** The work began in its workspace: from now on nobody begins it a second time. */
  began(): Promise<void>
  /** The work is over, or it never began. */
  stop(): void
}

export type Taken = { state: 'started'; place: Place } | Extract<LineAnswer, { state: 'waiting' }>

const NO_PLACE: Place = { began: async () => {}, stop: () => {} }

/**
 * A place for a piece of work. `started`: go on, and call `began` and `stop`. `waiting`: let go of it, the job in `resume` goes on. With the switch off
 * nobody waits. Rejects like `ensureRunning` when the workspace may not start at all.
 */
export async function takePlace(line: Pick<Line, 'isOn' | 'take' | 'holds'> | undefined, logger: Pick<Logger, 'warn'>, orgId: string, workspaceId: string, request: LineRequest): Promise<Taken> {
  if (!line?.isOn(orgId)) return { state: 'started', place: NO_PLACE }
  const answer = await line.take(orgId, workspaceId, request)
  if (answer.state === 'waiting') return answer
  let begun = false
  const say = () =>
    line.holds(orgId, request.subject, begun).catch((err: unknown) => logger.warn('A place in the line was not kept', { event: 'runner_line_not_kept', org_id: orgId, subject: request.subject, error: err instanceof Error ? err.name : 'error' }))
  const timer = setInterval(() => void say(), HOLD_EVERY_MS)
  timer.unref?.()
  return {
    state: 'started',
    place: {
      async began() {
        begun = true
        clearInterval(timer)
        await say()
      },
      stop: () => clearInterval(timer),
    },
  }
}

/**
 * The same for work whose job lets go of it while it waits: `rests` puts it back to where the job of `resume` finds it, false when nobody wants it any
 * more. Null: it waits, and this job is over.
 */
export async function placeOrRest(
  env: { db: Db; now: () => number; logger: Logger; line: Line | undefined },
  orgId: string,
  workspaceId: string,
  request: LineRequest & { resume: NonNullable<LineRequest['resume']> },
  rests: (tx: OrgTx) => Promise<boolean>,
): Promise<Place | null> {
  const taken = await takePlace(env.line, env.logger, orgId, workspaceId, request)
  if (taken.state === 'started') return taken.place
  await env.db.withOrg(
    orgId,
    async (tx) => {
      if (!(await rests(tx))) return void (await leaveLine(tx, request.subject, new Date(env.now()), 'gone'))
      // it got its place before it rested: the job that was to go on with it found nothing to do
      const row = await openRow(tx, request.subject)
      if (row?.state !== 'started' || row.begunAt) return
      await createJobQueue(env.db).enqueue({ ...request.resume, dedupeKey: `line:${row.id}:${Bun.randomUUIDv7()}` }, tx)
    },
    { name: 'runners.line_rests' },
  )
  env.logger.info('Work waits in line for a workspace', { event: 'runner_line_waits', org_id: orgId, subject: request.subject, blocked_by: taken.blockedBy })
  return null
}

/** Where a piece of work stands: in line, or with a place since `startedAt`; null when it asked for none, or is over. */
export async function whereInLine(tx: OrgTx, subject: string): Promise<Pick<LineRow, 'state' | 'askedAt' | 'startedAt' | 'begunAt'> | null> {
  return openRow(tx, subject)
}

/**
 * From when the time of a piece of work counts that may be in line: `now` while it waits, the moment it got its place while it is on its way to its
 * runner; null when the line has nothing to say about it.
 */
export async function timeSinceLine(tx: OrgTx, subject: string, now: Date): Promise<Date | null> {
  const row = await openRow(tx, subject)
  return row === null ? null : row.state === 'waiting' ? now : row.startedAt
}
