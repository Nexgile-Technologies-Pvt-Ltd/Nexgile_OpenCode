/**
 * A step that starts a flow of another package (FLW-5, docs/agents/other-packages.md). That flow runs on the release that was chosen when the run
 * above all others began, with the rights, the limits and the rules of its own package. What goes in is looked at with its rules, what comes
 * back with ours, and nothing but the fields that the caller expects comes back.
 */
import { holdsText } from '@nexgile/agent-spec/ai-words'
import { ASKED_STEP, askedWorkflowId, misfitOf } from '@nexgile/agent-spec/others'
import { type AgentPackage, type DataSchema, fitAnswer, NOTHING_EXPECTED, type ObjectData, withFilesAs, type WorkflowStep } from '@nexgile/agent-spec/schema'
import type { AsksOther } from '../agent-step/index.ts'
import { type ContentNote, saysSomething } from '../content-checks/note.ts'
import { callersOf, type Json, type JsonObject } from '../contracts/index.ts'
import type { OtherUse } from '../store/index.ts'
import { earlier, later, mustFit, untilOf } from './attempts.ts'
import { CannotRun, StepProblem } from './problems.ts'
import { NoRoomNow, type OtherRelease, type RunResult, runSignal, type RunStart } from './services.ts'
import { together, type Work } from './work.ts'
import type { WorkflowRun } from './workflow-run.ts'

export type OtherStep = Extract<WorkflowStep, { package: string }>
export const isOther = (step: WorkflowStep): step is OtherStep => step.package !== undefined
/** For people: `credit-check/check-customer`. */
export const nameOfCalled = (step: WorkflowStep): string => (isOther(step) ? `${step.package}/${step.workflow}` : step.workflow)

/** The release that was chosen for this call, opened. Rejects when there is none, or when what it offers is not what this package expects. */
export async function otherFor(run: Pick<WorkflowRun, 'start' | 'services' | 'scope' | 'checked'>, call: { package: string; release: string; kind: 'workflow' | 'agent'; id: string; expects: OtherStep['expects'] }): Promise<OtherRelease & { pkg: AgentPackage }> {
  const { start, services, scope: { areaId }, checked } = run
  const use = start.uses?.find((one: OtherUse) => one.package === call.package && one.range === call.release)
  if (!use) throw new StepProblem('other_missing', `Nobody has chosen a release of "${call.package}" for this run.`)
  if (!use.release) throw new StepProblem('other_missing', use.problem ?? `There is no release of "${call.package}" for this run.`)
  let pkg: AgentPackage
  try {
    pkg = await services.releases.open(areaId, use.release.digest)
  } catch (error) {
    if (error instanceof CannotRun) throw new StepProblem('other_missing', `${call.package} ${use.release.version} cannot be read any more: ${error.message}`)
    throw error
  }
  const misfit = misfitOf(call, checked.pkg.manifest.name, pkg)
  if (misfit) throw new StepProblem('other_differs', misfit.message)
  return { ...use.release, package: call.package, pkg }
}

/** What goes in, with the rules of the package that gets it: every start of its flows is looked at with them. */
export async function lookedAtByOther(run: WorkflowRun, work: Work, { digest, pkg }: { digest: string; pkg: AgentPackage }, { workflow, input }: { workflow: string; input: JsonObject }, signal: AbortSignal): Promise<{ input: JsonObject; content: ContentNote | null }> {
  const { areaId, caseId } = run.scope
  const shape = pkg.workflows[workflow]!.input
  const ids = new Map<string, Json>()
  // the number of a file says nothing about anybody
  const value = withFilesAs(shape, input, (id, path) => {
    ids.set(JSON.stringify(path), id)
    return 'file'
  }) as JsonObject
  const { value: checked, ...note } = await run.services.content.check({ areaId, caseId, release: digest, place: 'input', value, about: { workflow } }, signal)
  // the run that would tell of it never begins, so this one does
  if (note.verdict === 'refuse') await run.noted(work, 'input', checked, note)
  const its = withFilesAs(shape, checked as JsonObject, (word, path) => ids.get(JSON.stringify(path)) ?? word) as JsonObject
  await mustFit(run, { value: its, rests: [] }, shape, `"${pkg.manifest.name}/${workflow}"`)
  return { input: its, content: saysSomething(note) ? note : null }
}

/** The fields that this package expects, looked at with its own rules like everything that comes from outside. */
export async function broughtByOther(run: WorkflowRun, work: Work, expected: ObjectData | undefined, output: Json, who: string, signal: AbortSignal): Promise<Json> {
  if (expected === undefined) return null
  const fitted = fitAnswer(expected ?? NOTHING_EXPECTED, output)
  if (!fitted.ok) {
    const [{ path }] = fitted.problems as [(typeof fitted.problems)[number], ...typeof fitted.problems]
    // the words of the other package stay there: they can hold a value
    throw new StepProblem('other_differs', `What ${who} gave back is not what this package expects${path.length > 0 ? `, at "${path.join('.')}"` : ''}.`)
  }
  const ids = new Map<string, Json>()
  const without = withFilesAs(expected as DataSchema, fitted.value as Json, (id, path) => {
    ids.set(JSON.stringify(path), id)
    return 'file'
  })
  const checked = await run.looked(work, 'from_outside', without, signal)
  return withFilesAs(expected as DataSchema, checked, (word, path) => ids.get(JSON.stringify(path)) ?? word)
}

/**
 * For the agents of a step that ask one of another package. That one works in a run of its own (`askedWorkflowId`), and whoever asks hears its answer
 * as that of a system outside.
 */
export const asksOther = (run: WorkflowRun, work: Work): AsksOther => async ({ helper: { package: name, release, agent, expects }, key, input, observationIds, asked, budgets, waitsForModel }) => {
  const { ctx, services, scope, start, checked } = run
  const { frame } = work
  const who = `"${name}/${agent}"`
  // the model that asks has written all of it
  const words = Object.keys(input).filter((field) => holdsText(input[field]!))
  const rests = { input: [...observationIds], because: [...frame.because], ...run.seen(together(observationIds, frame.because)), ...(words.length > 0 && { words }) }
  const nothing = { runId: null, observationIds: [] }
  const begun = await whenThereIsRoom<{ runId: string } | { overdue: true } | Refused>(run, work, (again, asks) => run.durable(again ?? `${key}@begun`, async signal => {
    if (run.isOver(frame)) return { overdue: true }
    return asks(() => orRefused(async () => {
      if (start.level >= MOST_LEVELS) throw tooDeep(start)
      const { pkg, ...other } = await otherFor(run, { package: name, release, kind: 'agent', id: agent, expects })
      const workflow = askedWorkflowId(agent)
      const looked = await lookedAtByOther(run, work, { digest: other.digest, pkg }, { workflow, input }, signal)
      const parent = { ...aboveOther(start), budgets }
      if (!waitsForModel) delete parent.waitsForModels
      return { runId: await services.runs.start({ parent, key, workflow, input: looked.input, content: looked.content, rests, subject: null, other: { ...other, calledBy: checked.pkg.manifest.name }, askedBy: callersOf(asked) }) }
    }))
  }), key)
  if (begun === null || 'overdue' in begun) return { ...nothing, kind: 'overdue' }
  if ('refused' in begun) return { ...nothing, kind: 'failed', ...begun.refused }
  const { runId } = begun
  if ((await ctx.waitFor(runSignal(runId), untilOf(frame.deadline))).kind === 'deadline') return { runId, observationIds: [], kind: 'overdue' }
  const answer = await run.durable(`${key}@answer`, async (signal): Promise<{ output: Json; observationIds: string[] } | Refused> => {
    return orRefused(async () => {
      const end = await services.runs.resultOf(scope.areaId, runId)
      if (end === null) throw new Error('The run has said that it is over, and it is open')
      if (end.result === 'done') return { output: await broughtByOther(run, work, expects.output, (end.output as JsonObject)[ASKED_STEP]!, who, signal), observationIds: end.observationIds }
      if (end.problem?.code === 'action_unknown') throw new StepProblem('action_unknown', `An action of ${who} was started, and its result is not known. A person has to look at the run ${runId} before the work goes on.`)
      throw failedThere(who, runId, end)
    })
  })
  return 'refused' in answer ? { runId, observationIds: [], kind: 'failed', ...answer.refused } : { runId, kind: 'done', ...answer }
}

const HELD_MS = 5_000
const LONGEST_HELD_MS = 300_000
const LONGEST_MS = 900_000
/** After this many rounds nobody has given anything back for hours. */
const SOON_ROUNDS = 30

/** When to ask a budget again. One that others hold can be free at any moment; one that is used up only when somebody gives it more, or when its next window begins. */
export function askAgainAt(now: Date, round: number, { until, isHeld }: { until: string; isHeld: boolean }): Date {
  if (isHeld && round < SOON_ROUNDS) return later(now, Math.min(HELD_MS * 2 ** Math.min(round, 10), LONGEST_HELD_MS))
  const again = later(now, LONGEST_MS)
  const opens = new Date(until)
  return opens > now ? earlier(opens, again) : again
}

/**
 * Begins a run of another package. While a budget of that package has nothing free for it, the step waits and asks again: that is no failed attempt.
 * `begin`: the durable step that asks, null when there is no more time. Gives null then, too.
 */
export async function whenThereIsRoom<T extends Json>({ ctx, services, scope }: WorkflowRun, { name, frame }: Work, begin: (key: string | null, act: (start: () => Promise<T>) => Promise<T | NoRoom>) => Promise<T | NoRoom | null>, key: string): Promise<T | null> {
  for (let round = 0; ; round++) {
    const begun = await begin(round === 0 ? null : `${key}@budget-${round}`, async start => {
      try {
        return await start()
      } catch (error) {
        if (!(error instanceof NoRoomNow)) throw error
        const { until, isHeld } = error.more
        const noRoom = { until: until.toISOString(), isHeld }
        await services.journal.stepWaits(scope, name, earlier(frame.deadline, askAgainAt(services.clock.now(), round, noRoom)))
        return { noRoom }
      }
    })
    if (begun === null || !isNoRoom(begun)) return begun
    await ctx.sleepUntil(earlier(frame.deadline, askAgainAt(ctx.now(), round, begun.noRoom)))
  }
}

export type NoRoom = { noRoom: { until: string; isHeld: boolean } }
const isNoRoom = (begun: Json | NoRoom): begun is NoRoom => typeof begun === 'object' && begun !== null && 'noRoom' in begun

type Refused = { refused: { code: string; message: string } }
/** The agent that asks hears why there is no answer, and its step goes on. */
async function orRefused<T>(work: () => Promise<T>): Promise<T | Refused> {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof StepProblem)) throw error
    return { refused: { code: error.code, message: error.says } }
  }
}

/** How deep a run may stand, the first one counted: a workflow that starts itself comes to an end. */
export const MOST_LEVELS = 5
export const tooDeep = ({ level }: Pick<RunStart, 'level'>): StepProblem => new StepProblem('too_deep', `A run may stand at most ${MOST_LEVELS} levels deep. This one stands at level ${level}, so it starts no other.`)

/** Why a flow of another package gave nothing. How it came to that stands in its own record, for the people who may read it. */
export const failedThere = (who: string, runId: string, { result, problem }: RunResult): StepProblem =>
  new StepProblem(`run_${result}`, `The run ${runId} of ${who} ended as ${result}${problem ? ` (${problem.code})` : ''}. Its own record says why.`)

/** A run of another package keeps nothing of the one that started it but what has to hold above both: its budgets, and that it is a try. */
export const aboveOther = ({ trial, ...parent }: RunStart): RunStart => ({ ...parent, ...(trial && { trial: {} }) })
