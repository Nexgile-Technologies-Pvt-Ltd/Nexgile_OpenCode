/**
 * The tools with which an agent works on its workbench (TOL-4). One call is one act. Each try is a durable step: a long command is waited for in several
 * of them, and while a person is asked, has taken the workbench over or has stopped the work, the run waits in the engine. After a restart it goes on from
 * there. A command that has run is not run again, because every try of a call has the same name in the box and in the row of the workbench.
 */
import { USUAL_TRIES_OF_CHECKS, USUAL_WAIT_FOR_CHECKS, type Workbench } from '@nexgile/agent-spec/schema'
import type { ToolOutcome } from '../agent-step/tool-step.ts'
import type { AgentStepRequest, OwnOutcome, OwnTool } from '../agent-step/types.ts'
import { type Actor, approvalSignal, busyPauseMs, type DurableContext, type Json, type JsonObject, LONGEST_BUSY_MS, notNowPauseMs, questionSignal, type RunScope, type StepOptions } from '../contracts/index.ts'
import { untilContinued } from '../stops/index.ts'
import type { BeginsBench, BenchCallOf, DidOnBench, StoredWorkbenches } from './desk.ts'
import { folderFor } from './repositories.ts'
import { type ActionOfGit, benchSignal, benchToolsOf, benchToolWords, type GitOfBench, type GitTool, gitToolsOf, gitToolWords, wantedOfGit, wantedOnBench } from './words.ts'
import type { RepositoryOfWork } from './work.ts'

/** So long an agent waits for a service that does not answer. */
const LONGEST_AWAY_MS = 300_000
/** Whoever has taken a workbench over says when it goes on. For the case that the word was lost, the agent looks by itself. */
const LOOK_AGAIN_MS = 5 * 60_000

/** The same act may be asked for again after an error or a restart. */
const ACT_OPTIONS: StepOptions = { timeoutMs: 600_000, attempts: 5, backoffMs: 1_000, retryOn: 'any_error' }

export interface WorkbenchTools {
  ctx: DurableContext
  desk: Pick<StoredWorkbenches, 'act' | 'sent'>
  scope: RunScope
  /** The key of the workbench: of its step, or of the agent that has it as a tool. */
  step: string
  actor: Actor
  of: Workbench
  /** Null: no repository lies on it. */
  git: GitOfBench | null
  /** How it begins, when nobody has begun it yet. */
  begins: BeginsBench
  /** When the time of the run is over. */
  until: Date | null
  /** Hears when the step waits for people, and when it no longer does. */
  waits(): Promise<unknown>
  works(): Promise<unknown>
}

export function workbenchTools(tools: WorkbenchTools): OwnTool[] {
  const own = benchToolsOf(tools.of).map((name): OwnTool => {
    const { title, description, input } = benchToolWords(name)
    return { name, title, description, input, gives: 'calculation', call: async (key, given) => withoutReady(await doOne(tools, key, wantedOnBench(name, given))) }
  })
  return [...own, ...gitTools(tools)]
}

/** What the agent of a workbench with repositories has in place of the actions of its package at their servers. */
export function onRepositories<Agent extends Pick<AgentStepRequest['agent'], 'tools' | 'writtenNames'>>(agent: Agent, repositories: readonly RepositoryOfWork[]): { agent: Agent; git: GitOfBench } {
  const taken = new Set(['given'])
  const isHere = (connection: string) => repositories.some((one) => one.connection === connection)
  const actions = agent.tools.flatMap(({ ref, name, title, input, git }) => (git && isHere(git.connection) ? [{ ref, title: title ?? name, does: git.does, connection: git.connection, input }] : []))
  const hidden = new Map(agent.tools.flatMap(({ name, git }) => (git && isHere(git.connection) ? [[name, git.does] as const] : [])))
  return {
    agent: { ...agent, tools: agent.tools.filter(({ name }) => !hidden.has(name)), writtenNames: agent.writtenNames.map((one) => ({ ...one, name: hidden.get(one.name) ?? one.name })) },
    git: { repositories: repositories.map((one) => ({ ...one, folder: folderFor(one.repository, taken) })), actions },
  }
}

function gitTools(tools: WorkbenchTools): OwnTool[] {
  const { git, of } = tools
  if (git === null || git.repositories.length === 0) return []
  const names = git.repositories.map(({ repository }) => repository)
  const checks = { within: USUAL_WAIT_FOR_CHECKS, tries: USUAL_TRIES_OF_CHECKS, ...of.checks }
  /** That of the server on which this repository is. */
  const actionFor = (does: ActionOfGit['does'], repository: string | null): ActionOfGit | null => {
    const one = git.repositories.find((each) => (repository === null ? git.repositories.length === 1 : each.repository === repository))
    return git.actions.find((action) => action.does === does && action.connection === one?.connection) ?? null
  }
  return gitToolsOf(git.actions).map((name): OwnTool => ({
    name, ...gitToolWords(name, names, git.actions, checks), gives: 'calculation',
    call: async (key, given) => {
      const wanted = wantedOfGit(name, given, (does, repository) => Object.keys((actionFor(does, repository)?.input.properties as JsonObject | undefined) ?? {}))
      if (wanted.do !== 'prepare' && wanted.do !== 'prepare_answer') return withoutReady(await doOne(tools, key, wanted))
      const action = actionFor(name as Extract<GitTool, ActionOfGit['does']>, wanted.repository)
      if (action === null) return { kind: 'told', text: `You have no tool that does this at the server of "${wanted.repository}".`, isError: true, receipt: null, ms: 0, files: [] }
      // the gateway knows the action by the key of the call, and what stands before and behind it has names of its own
      const { ready, ...said } = await doOne(tools, `${key}/ready`, wanted)
      return ready === undefined ? said : { kind: 'acts', ref: action.ref, title: action.title, input: ready, ms: said.ms, after: (came) => after(tools, key, action, ready, said.text, came) }
    },
  }))
}

/** What the server has taken stands in the row of the repository before the agent hears of it. */
async function after({ ctx, desk, scope, step, until }: WorkbenchTools, key: string, { does }: ActionOfGit, input: JsonObject, prepared: string, came: ToolOutcome): Promise<Exclude<OwnOutcome, { kind: 'acts' }>> {
  // nobody knows whether it went out, so the step cannot go on
  if (came.kind === 'unknown') return came
  const about = { action: does, repository: String(input.repository), input, output: came.output, problem: came.isError ? came.problem ?? came.text : null }
  for (let [nth, awayMs] = [0, 0]; ; nth++) {
    const said = (await ctx.step(`${key}/sent${nth === 0 ? '' : `-${nth}`}`, async (_, signal) => (await desk.sent(scope, step, about, signal)) as unknown as Json, ACT_OPTIONS)) as unknown as { text: string } | { later: string }
    const isOver = 'text' in said || awayMs >= LONGEST_AWAY_MS || (until !== null && ctx.now() >= until)
    if (isOver) {
      const text = [came.text, does === 'answer_review' || came.isError ? null : prepared, 'text' in said ? said.text : null].filter((one) => one).join('\n')
      return { ...came, text, files: [] }
    }
    const pauseMs = notNowPauseMs(nth + 1)
    awayMs += pauseMs
    await ctx.sleepUntil(new Date(ctx.now().getTime() + pauseMs))
  }
}

type Told = Extract<OwnOutcome, { kind: 'told' }> & { ready?: JsonObject }
const withoutReady = ({ ready: _ready, ...told }: Told): OwnOutcome => told

async function doOne({ ctx, desk, scope, step, actor, begins, until, waits, works }: WorkbenchTools, key: string, wanted: BenchCallOf['wanted']): Promise<Told> {
  let ms = 0
  const over = (text: string): Told => ({ kind: 'told', text, isError: true, receipt: null, ms, files: [] })
  let more: Pick<BenchCallOf, 'isAgain' | 'approvalId'> = {}
  let [awayMs, away, busyMs, busy] = [0, 0, 0, 0]
  for (let nth = 0; ; nth++) {
    const call: BenchCallOf = { scope, step, key, actor, wanted, begins, ...more }
    const did = (await ctx.step(nth === 0 ? key : `${key}/again-${nth}`, async (_, signal) => (await desk.act(call, signal)) as unknown as Json, ACT_OPTIONS)) as unknown as DidOnBench
    ms += did.ms
    const timeIsOver = () => until !== null && ctx.now() >= until
    switch (did.is) {
      case 'over':
        return { kind: 'told', text: did.text, isError: did.isError, receipt: did.receipt, ms, files: did.files, ...(did.ready && { ready: did.ready }) }
      case 'runs':
        // with the time of the run, the step ends its box, and the command with it
        if (timeIsOver()) return over('The time of the run was over while this command was at work.')
        continue
      case 'checked_there': {
        // no box is held meanwhile, and a restart goes on from here
        await waits()
        const next = new Date(ctx.now().getTime() + did.nextMs)
        await ctx.sleepUntil(until !== null && until < next ? until : next)
        await works()
        if (timeIsOver()) return over('The time of the run was over while the server still checked your push.')
        continue
      }
      case 'failed':
        throw new WorkbenchGone(did.code, did.message)
      case 'stopped':
        await untilContinued(ctx, did.stopId, key, until)
        if (timeIsOver()) return over('The time of the run was over while a person had stopped it.')
        more = { ...more, isAgain: true }
        continue
      case 'taken': {
        await waits()
        const look = new Date(ctx.now().getTime() + LOOK_AGAIN_MS)
        await ctx.waitFor(benchSignal(step), { until: until !== null && until < look ? until : look, as: `${key}/taken-${nth}` })
        await works()
        if (timeIsOver()) return over('The time of the run was over while a person worked on the workbench.')
        more = { ...more, isAgain: false }
        continue
      }
      case 'later': {
        const isBusy = did.why === 'busy'
        if (isBusy ? busyMs >= LONGEST_BUSY_MS : awayMs >= LONGEST_AWAY_MS) throw new WorkbenchGone('no_workbench', `${isBusy ? 'No workbench was free for a long time' : 'The service of the sealed boxes does not answer'}: ${did.message}`)
        const pauseMs = isBusy ? busyPauseMs(++busy, `${scope.runId}/${key}`) : notNowPauseMs(++away)
        if (isBusy) busyMs += pauseMs
        else awayMs += pauseMs
        const next = new Date(ctx.now().getTime() + pauseMs)
        await ctx.sleepUntil(until !== null && until < next ? until : next)
        if (timeIsOver()) return over('The time of the run was over before a workbench was there. Nothing happened.')
        continue
      }
      case 'operators': {
        await waits()
        const said = await ctx.waitFor(questionSignal(did.questionId), { ...(until && { until }), as: `${key}/operators` })
        await works()
        if (said.kind === 'deadline') return over('The time of the run was over before an operator had said what was done already. Nothing was run.')
        // the desk reads the answer
        continue
      }
      case 'asks': {
        await waits()
        const decided = await ctx.waitFor(approvalSignal(did.approvalId), { ...(until && { until }), as: `${key}/asked` })
        await works()
        if (decided.kind === 'deadline') return over('The time of the run was over before a person decided. Go on without this package.')
        // the desk reads what was decided, and does not take it from the signal
        more = { approvalId: did.approvalId }
      }
    }
  }
}

/** There is no workbench any more. The step fails, and a person can let it go again when there is one. */
export class WorkbenchGone extends Error {
  override readonly name = 'WorkbenchGone'
  constructor(readonly code: 'no_workbench' | 'data_deleted', readonly says: string) {
    super(`[${code}] ${says}`)
  }
}
