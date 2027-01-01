/**
 * What judges could look at in a try that is over (EVA-5): Studio has its input, its steps and its result as the Runtime told them, and a judge that is a program can be tried on them.
 * It is what `judged` of the tests has, as far as a try says it: how a rule or a helper was asked stands in the record of the Runtime alone.
 */
import { answerIn, type JudgedRun, looksAtRun, type Looks, type LookedAt, type PartsOfPackage, type SeenCall, type SeenMessage, type SeenState, titleOfCall, toldTo, toolsOf, isSearchRead } from '../judges/index.ts'
import { type AgentPackage, agentOfStep, type Json, type PackageTest, walkSteps } from '../schema/index.ts'
import { isBesideSteps, type TryStep, type TryTool, type TryValue } from './tries.ts'

export interface RunOfTry {
  start: { workflow: string } | { agent: string } | { step: { workflow: string; step: string } }
  input: unknown
  /** What somebody wrote to the agent. Left out: it was no message of a chat. */
  message?: string
  /** What the run gave, as `TryResult` says it. */
  output: TryValue | null
  steps: readonly TryStep[]
}

/** `too_long`: a value of it came only as its beginning, and a program that sees a part would say something else. `no_answer`: no agent has written anything. */
export type JudgedTry = { run: JudgedRun } | { without: 'too_long' | 'no_answer' }

class TooLong extends Error {}

/** `[source 2]` stands for a place in a list that a judge does not have. */
const SIGNS = /[ \t]?\[sources?[ \t]+[^\]\n]{1,300}\]/giu

const own = <T>(all: Readonly<Record<string, T>> | undefined, id: string): T | undefined => (all && Object.hasOwn(all, id) ? all[id] : undefined)
const isObject = (value: unknown): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value)
const said = (value: Json): string => (typeof value === 'string' ? value : JSON.stringify(value, null, 2))

/** The value itself. A file stands in it as its number, and here as its name: its text is with the Runtime. */
function valueOf(told: TryValue | null, files: Readonly<Record<string, string>> = {}): Json {
  if (told === null) return null
  if ('cut' in told) throw new TooLong()
  const named = (value: Json): Json => {
    if (typeof value === 'string') return Object.hasOwn(files, value) ? { file: files[value]!, text: 'Studio does not have its text.' } : value
    if (Array.isArray(value)) return value.map(named)
    return isObject(value) ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, named(one)])) : value
  }
  return named((told.value ?? null) as Json)
}

const withoutAttempt = (key: string): string => key.replace(/\/attempt-\d+(?=\/|$)/, '')

function callOf(pkg: PartsOfPackage, agent: string, step: string, { kind, id, input, output, state, problem }: TryTool, files: TryStep['files']): SeenCall {
  const read = kind === 'read' ? own(pkg.reads, id) : undefined
  const title = (read ?? own(pkg.actions, id))?.title
  const became: SeenState = state === 'asked' ? 'unknown' : state
  return {
    tool: id, ...(title !== undefined && { title }), kind: read && isSearchRead(read) ? 'search' : kind, agent, step, input: valueOf(input, files),
    output: problem === null ? valueOf(output, files) : { problem: problem.message }, state: became,
  }
}

export function judgedTry(pkg: AgentPackage, { start, input, message, output, steps }: RunOfTry): JudgedTry {
  try {
    const workflow = 'workflow' in start ? own(pkg.workflows, start.workflow) : undefined
    const agentIn = new Map<string, string>()
    if (workflow) walkSteps(workflow, (step) => {
      const agent = agentOfStep(step)
      if (agent !== undefined && agent !== null) agentIn.set(step.id, agent)
    })
    const done = steps.filter(({ key, state }) => !isBesideSteps(key) && (state === 'done' || state === 'taken_over' || state === 'pinned'))
    // a helper stands under the step that asked it, `assess/clerk/1`, and has the id of its agent
    const isStep = ({ key }: TryStep): boolean => !withoutAttempt(key).includes('/')
    const agentOf = (step: TryStep): string | null => {
      if (!isStep(step)) return Object.hasOwn(pkg.agents, step.id) ? step.id : null
      if ('agent' in start) return start.agent
      return agentIn.get(step.id) ?? null
    }
    const agents = done.flatMap((step) => {
      const agent = agentOf(step)
      return agent === null ? [] : [{ agent, step }]
    })
    if (agents.length === 0) return { without: 'no_answer' }
    const outputs = Object.fromEntries(done.filter(isStep).map(({ key, output: gave, files }) => [key, valueOf(gave, files)]))
    const calls = agents.flatMap(({ agent, step }) => step.tools.map((tool) => callOf(pkg, agent, step.key, tool, step.files)))
    const files = Object.assign({}, ...steps.map((step) => step.files ?? {})) as Record<string, string>

    const talk = steps.find((step) => step.talk)?.talk
    const gave: Json = message !== undefined ? (talk ? talk.text.replace(SIGNS, '') : null) : 'agent' in start ? (Object.values(outputs)[0] ?? null) : valueOf(output, files)
    const written = Object.fromEntries(agents.flatMap(({ step }) => (isStep(step) ? [[step.key, answerIn(step.kind, outputs[step.key]!)?.answer ?? null]] : [])))
    const hasOutput = 'agent' in start || workflow?.output !== undefined
    const answer = hasOutput ? gave : Object.keys(written).length === 0 ? null : written
    if (answer === null) return { without: 'no_answer' }

    const asked: Json = message !== undefined ? { talk: [{ by: 'person', text: message }] } : ((input ?? null) as Json)
    const did = [...new Set(calls.flatMap((call) => (call.state === 'done' ? [titleOfCall(call)] : [])))]
    const conversation: SeenMessage[] = [{ by: 'person', text: message ?? said(asked) }, { by: 'agent', text: said(gave ?? answer), ...(did.length > 0 && { did }) }]
    return { run: {
      answer, output: gave, steps: outputs, named: [], input: asked, instructions: toldTo(pkg, agents.map(({ agent }) => agent)),
      sources: [
        ...agents.map(({ agent, step }) => ({ source: `what "${agent}" was given`, text: message ?? said(valueOf(step.input, step.files)) })),
        ...calls.map(({ agent, tool, input: from, output: found }) => ({ source: `what "${agent}" got from "${tool}" for ${JSON.stringify(from).slice(0, 200).toWellFormed()}`, text: said(found) })),
      ],
      work: { tools: toolsOf(pkg, agents.map(({ agent }) => agent)), calls, talk: conversation, facts: [] },
    } }
  } catch (error) {
    if (error instanceof TooLong) return { without: 'too_long' }
    throw error
  }
}

/** What this judge gets of such a try. No test names it there. */
export function looksAtTry(looks: Looks, run: JudgedRun, { start }: Pick<RunOfTry, 'start'>, pkg: AgentPackage): LookedAt {
  const about = { id: 'try', title: 'A try', ...('agent' in start ? { agent: start.agent } : { workflow: 'workflow' in start ? start.workflow : start.step.workflow }), input: {}, expect: {} } as unknown as PackageTest
  return looksAtRun(looks, run, about, pkg)[0]!
}
