/** What a person does with a plan that goes on (FLW-7): they say something to its planner, or stop one of its workers. */
import { type ContentNote, noteEvent, ofAnswer, saysSomething } from '../content-checks/note.ts'
import type { Problem, RunEvent, RunScope } from '../contracts/index.ts'
import { harmRefused } from '../people/harm.ts'
import { heldFor, LONGEST_REASON, type PeopleDeps, STOPPED_WORKER, takeBack, tellRun } from '../people/index.ts'
import { sayOf, whyNotTaken } from '../people/refusals.ts'
import { type AreaTx, FINAL_RUN_STATES, getPlanPlace, getRun, getWorkerPlace, type HeldRun, holdRun, isSaveable } from '../store/index.ts'

/** `no_plan`, `no_worker`: there is none of this name. `over`: the run, the plan or the worker is through. */
export const PLAN_REFUSALS = ['no_run', 'no_plan', 'no_worker', 'over', 'words_missing', 'too_long', 'bad_character', 'content_refused'] as const
export type PlanRefusal = (typeof PLAN_REFUSALS)[number]
export type PlanAnswered = { kind: 'done' } | { kind: 'refused'; problem: Problem & { code: PlanRefusal } }

const DONE: PlanAnswered = { kind: 'done' }
const refused = (code: PlanRefusal, message: string): PlanAnswered => ({ kind: 'refused', problem: { code, message } })
const NO_RUN = refused('no_run', 'There is no such run in this area.')
const NO_PLAN = refused('no_plan', 'This step of the run has no plan.')
const PLAN_OVER = refused('over', 'Nobody works on this plan any more, so nobody would read it.')
const isOver = ({ state }: Pick<HeldRun, 'state'>): boolean => (FINAL_RUN_STATES as readonly string[]).includes(state)

export class PlanDesk {
  constructor(private readonly deps: PeopleDeps) {}

  /**
   * No other worker begins, those that are at work go on, and then the planner reads these words and looks at its plan once more. `step`: the key of
   * the step that plans. `key`: the name of the request, so that the same one that comes twice is written once.
   */
  async tell({ areaId, runId, step, person, words: typed, key }: { areaId: string; runId: string; step: string; person: string; words: string; key: string }): Promise<PlanAnswered> {
    const words = typed.trim()
    if (words === '') return refused('words_missing', 'Write what the planner should know.')
    if ([...words].length > LONGEST_REASON) return refused('too_long', `This text is too long. It has at most ${LONGEST_REASON} characters.`)
    if (!isSaveable(words)) return refused('bad_character', 'This text holds a character that cannot be saved. Write it again.')
    const { store, content, record } = this.deps
    const why = async (tx: AreaTx, run: Pick<HeldRun, 'state'>): Promise<PlanAnswered | null> => {
      const { isMade, isEnded } = await getPlanPlace(tx, runId, step)
      return !isMade ? NO_PLAN : isEnded || isOver(run) ? PLAN_OVER : null
    }
    const before = await store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      return run && { caseId: run.caseId, no: await why(tx, run) }
    }, 'plans.tell')
    if (!before) return NO_RUN
    if (before.no) return before.no
    // before the run is held, because it can take long
    const { value, ...note } = await content.check({ areaId, caseId: before.caseId, place: 'input', value: words, about: { run: runId } })
    if (note.verdict === 'refuse') {
      const answer = await harmRefused(this.deps, areaId, { runId, caseId: before.caseId }, note, words)
      return { kind: 'refused', problem: { code: 'content_refused', message: [`This was not kept. ${whyNotTaken(note)}`, ...(answer === null ? [] : [answer])].join(' '), details: { ...sayOf(note, answer, words) } } }
    }
    return store.inArea(areaId, async (tx) => {
      const run = (await holdRun(tx, runId))!
      const no = await why(tx, run)
      if (no) return no
      const scope = scopeIn(tx, runId, run)
      const name = `plan.told:${step}:${person}:${key}`
      await record.appendIn(tx, { scope, eventKey: name, actor: { kind: 'person', id: person }, event: { type: 'plan.told', v: 1, step, person, words: value as string } })
      if (saysSomething(note)) await record.appendIn(tx, { scope, eventKey: `content.checked:${name}`, actor: { kind: 'system' }, event: checked(step, note) })
      return DONE
    }, 'plans.tell')
  }

  /** `worker`: the key of its step. It begins nothing more, and nobody is asked for it any longer. The others go on. */
  async stop({ areaId, runId, worker, person }: { areaId: string; runId: string; worker: string; person: string }): Promise<PlanAnswered> {
    const { store, record, clock } = this.deps
    const { answer, due } = await store.inArea(areaId, async (tx) => {
      const none = (no: PlanAnswered) => ({ answer: no, due: [] })
      const held = await heldFor(tx, runId, worker)
      const run = await holdRun(tx, runId)
      if (!run) return none(NO_RUN)
      const { hasBegun, isOver: isThrough, isStopped } = await getWorkerPlace(tx, runId, worker)
      if (!hasBegun) return none(refused('no_worker', 'There is no such worker in this run, or it has not begun.'))
      if (isStopped) return none(DONE)
      if (isThrough || isOver(run)) return none(refused('over', 'This worker is through already.'))
      await record.appendIn(tx, { scope: scopeIn(tx, runId, run), eventKey: `job.stopped:${worker}`, actor: { kind: 'person', id: person }, event: { type: 'job.stopped', v: 1, step: worker, person } })
      return { answer: DONE, due: await takeBack(this.deps, tx, held, STOPPED_WORKER, clock.now()) }
    }, 'plans.stop')
    for (const { kind, id } of due) await tellRun(this.deps, areaId, kind, id)
    return answer
  }
}

const scopeIn = (tx: AreaTx, runId: string, { caseId, releaseDigest }: HeldRun): RunScope => ({ areaId: tx.area, runId, caseId, releaseDigest })
const checked = (step: string, note: ContentNote): RunEvent => noteEvent(step, 'input', ofAnswer(note)).event
