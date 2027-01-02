/**
 * What waits in an area after a restore (SHP-2, #1438). The gateway looks for each action in its business system before it does it. What is
 * there already is written down as done. The rest waits for an operator, who opens the area for all of it, or answers for one action alone.
 */
import { askedAbout, wordsOfField } from '@nexgile/agent-spec/own-questions'
import type { Clock, RunScope } from '../contracts/index.ts'
import { OPERATOR_ROLE, type PostgresQuestions } from '../people/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addRecoveryQuestion, addTrouble, areasToTellOfRecovery, countWaitingActions, hasUntriedChanges, listRecoveries, listTroubles, listWaitingActions, type LookedFor, markRecoveryTold, noteTrouble, openAfterRestore, type RecoveryReason, type RecoveryRow,
  type Store, type WaitingAction,
} from '../store/index.ts'
import { endDoneSince } from './done-since.ts'
import type { Installation, OtherRuns } from './installation.ts'

/** An action that was asked for before the area was opened can come long after it, because somebody had to approve it first. */
const LOOK_FOR_MS = 60 * 86_400_000
/** A person has so long to answer for one action. When nobody did, they are asked again. */
const WAIT_MS = 30 * 86_400_000
const MOST_QUESTIONS = 12
const TROUBLE = 'area.recovering'
const AT_ONCE = 8

export interface RecoveriesDeps {
  store: Store
  questions: Pick<PostgresQuestions, 'ask' | 'end'>
  /** `RecordLists.lost`: the signed lists that only the other place still has. */
  lostLists(areaId: string): Promise<{ from: number; to: number } | null>
  clock: Pick<Clock, 'now'>
}

/** What an operator said about one action. `where`: where they looked, and what they saw there. */
export type OperatorsWord = { kind: 'waits'; questionId: string } | { kind: 'do_it' } | { kind: 'leave_it' } | { kind: 'it_happened'; person: string; where: string }

export interface AreaRecovery {
  /** The restore that is not over, or the last one. Null: there was none. */
  last: RecoveryRow | null
  waiting: Record<LookedFor, number>
  /** The oldest first. */
  actions: WaitingAction[]
  otherRuns: OtherRuns
}

/** `not_done_yet`: what people had taken away since the copy is not taken away again yet. */
export type Opened = { kind: 'opened' } | { kind: 'not_done_yet' } | { kind: 'not_waiting' } | { kind: 'other_runs' } | { kind: 'not_known_yet' }

/** How it stands with an area. `limit`: how many of the waiting actions. */
export async function recoveryOf({ store, installation }: { store: Store; installation: Pick<Installation, 'otherRuns'> }, areaId: string, limit?: number): Promise<AreaRecovery> {
  const { last, waiting, actions } = await store.inArea(areaId, async (tx) => ({ last: (await listRecoveries(tx, 1))[0] ?? null, waiting: await countWaitingActions(tx), actions: await listWaitingActions(tx, {}, limit) }), 'recovery.read')
  return { last, waiting, actions, otherRuns: last === null || last.openedAt !== null ? 'no' : await installation.otherRuns() }
}

/**
 * An operator has compared the business systems with what waits: actions may leave again. Those that the look did not find are done now, and
 * those that it could not tell go on to wait for a word of their own. The runs hear it by `Recoveries.wake`, or in the next round of a program.
 */
export async function openArea({ store, installation, clock }: { store: Store; installation: Pick<Installation, 'takeOver'>; clock: Pick<Clock, 'now'> }, areaId: string, { by, reason }: { by: { kind: 'person'; id: string } | { kind: 'server'; name: string }; reason: string }): Promise<Opened> {
  const recovery = await store.inArea(areaId, async (tx) => (await listRecoveries(tx, 1))[0], 'recovery.last')
  if (!recovery || recovery.openedAt !== null) return { kind: 'not_waiting' }
  // a hold for a legal case comes before the area opens, because then the times delete again
  if (await store.inArea(areaId, hasUntriedChanges, 'recovery.changes')) return { kind: 'not_done_yet' }
  const other = await installation.takeOver()
  if (other !== 'no') return { kind: other === 'yes' ? 'other_runs' : 'not_known_yet' }
  // from here on actions leave, and what the database of before said does not know them
  await endDoneSince(store.objects, clock.now())
  const isOpened = await store.inArea(areaId, async (tx) => {
    const at = clock.now()
    const who = by.kind === 'person' ? by.id : `server:${by.name}`
    if (!(await openAfterRestore(tx, recovery.id, { by: who, reason, at, lookUntil: new Date(at.getTime() + LOOK_FOR_MS) }))) return false
    for (const { id, times } of await listTroubles(tx, { codes: [TROUBLE] })) await noteTrouble(tx, id, { by: who, at, times })
    const waiting = await countWaitingActions(tx)
    await addAreaEvent(tx, clock, { type: 'area.opened', v: 1, actor: by.kind === 'person' ? by : { kind: 'system' }, details: { by: who, reason, why: recovery.why, backTo: recovery.backTo?.toISOString() ?? null, waiting } })
    return true
  }, 'recovery.open')
  return { kind: isOpened ? 'opened' : 'not_waiting' }
}

export class Recoveries {
  constructor(private readonly deps: RecoveriesDeps) {}

  /** The first answer counts. The same request gives the same question until then. */
  async ask({ scope, requestKey, recoveryId, action, title = action, key, saw, why }: { scope: RunScope; requestKey: string; recoveryId: string; action: string; /** What people call it. */ title?: string; key: readonly string[]; saw: LookedFor; why: string }): Promise<OperatorsWord> {
    const { store, questions, clock } = this.deps
    const kind = saw === 'not_there' ? 'restored_not_there' : 'restored_unclear'
    const words = wordsOfField(kind, 'answer')
    for (let n = 1; n <= MOST_QUESTIONS; n++) {
      const end = new Date(clock.now().getTime() + WAIT_MS).toISOString()
      const question = await questions.ask({
        scope,
        // of this restore: after the next one, it is another question
        requestKey: `${requestKey}/after-${recoveryId}-${n}`,
        ...askedAbout(kind, { action: title, key: key.join(', '), later: saw === 'not_there', why: why || null }),
        form: {
          type: 'object',
          properties: {
            answer: { type: 'string', title: words.title, enum: ['do_it', 'it_happened', 'leave_it'] },
            where: { type: 'string', title: wordsOfField(kind, 'where').title, minLength: 3, maxLength: 2000 },
          },
          required: ['answer', 'where'],
        },
        details: { answer: { options: { ...words.options } } },
        people: { role: OPERATOR_ROLE, standInRole: null, deadline: end, end },
      })
      if (question.state === 'answered') {
        const { answer, where } = question.answer as { answer: 'do_it' | 'it_happened' | 'leave_it'; where: string }
        return answer === 'it_happened' ? { kind: answer, person: question.answeredBy!, where } : { kind: answer }
      }
      if (question.state !== 'open') continue
      const { questionId } = question
      await store.inArea(scope.areaId, (tx) => addRecoveryQuestion(tx, { questionId, recoveryId, saw, action }), 'recovery.asked')
      return { kind: 'waits', questionId }
    }
    return { kind: 'leave_it' }
  }

  /** Tells the operators of a new restore, and the runs of an area that is open again. Whatever a stopped program left is done by the next one. */
  async round(): Promise<void> {
    const { store, clock } = this.deps
    for (const areaId of await store.asAdministrator((tx) => areasToTellOfRecovery(tx), 'recovery.areas')) {
      const lists = await this.deps.lostLists(areaId)
      await store.inArea(areaId, async (tx) => {
        const at = clock.now()
        const news = await markRecoveryTold(tx, { at, lists })
        if (!news) return
        const { why, backTo } = news
        await addTrouble(tx, { code: TROUBLE, about: {}, message: `${WHY[why]} No action leaves until an operator has opened the area again.`, at })
        await addAreaEvent(tx, clock, { type: 'area.recovering', v: 1, actor: { kind: 'system' }, details: { why, backTo: backTo?.toISOString() ?? null, lostLists: lists && [lists.from, lists.to] } })
      }, 'recovery.tell')
      await this.wake(areaId)
    }
  }

  /** The runs of an area that is open again go on, and those that wait for a question from before another restore ask anew. */
  async wake(areaId: string): Promise<void> {
    const { store, questions } = this.deps
    for (;;) {
      const waiting = await store.inArea(areaId, (tx) => listWaitingActions(tx, { isOver: true }, 200), 'recovery.waiting')
      if (waiting.length === 0) return
      await Promise.all(
        Array.from({ length: AT_ONCE }, async () => {
          for (let one = waiting.shift(); one !== undefined; one = waiting.shift()) await questions.end({ areaId, questionId: one.questionId, reason: 'The area was opened again, or the database came back from a backup once more.' })
        }),
      )
    }
  }
}

const WHY: Record<RecoveryReason, string> = {
  older: 'The database is older than the last work of this Runtime: it came back from a backup.',
  other: 'The object store belongs to another database than this one.',
  missing: 'The object store has lost the mark of this Runtime: it is another one, or was emptied.',
  by_hand: 'Somebody said on the server that the database came back from a backup.',
}
