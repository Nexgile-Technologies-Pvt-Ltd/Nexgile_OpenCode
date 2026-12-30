/** Puts together what the judges look at, from the steps of a run and from its record. Each kind of room reads both in its own way. */
import { type CaseFiles, type InputFile, MOST_FILES, MOST_OF_ALL_FILES, mostOf, textOfFile } from '../agent-step/input-files.ts'
import type { Json, RunEvent } from '../contracts/index.ts'
import type { Evidence, GivenFiles } from './types.ts'
import { callsOf, costOf, type Lines, type PartsOfPackage, tookOf } from './work.ts'

/** A step as it stands in the store, with its values. */
export interface SeenStep {
  key: string
  /** The agent that works in it, or null for another kind of step. */
  agent: string | null
  isDone: boolean
  input: Json
  output: Json
}
/** One run: that of the test, or one that it started. */
export interface SeenRun {
  id?: string
  steps: readonly SeenStep[]
  /** In their order. An event of a newer form is left out. */
  events: readonly RunEvent[]
  /** Where they stand in the record of the run, and when each one was written. Without it nobody knows how long the work took. */
  lines?: Lines
  /** Of a conversation: the number of the message that this run answers. The first one is 1, the answer to it 2, the next message 3. */
  message?: number
}

/** What the agent of a step has answered, by the kind of the step. Null: no agent works in it. */
export function answerIn(kind: string, output: Json): { answer: Json } | null {
  if (kind === 'agent') return { answer: output }
  // beside the answer, these say how they came to it
  const field = kind === 'improve' ? 'best' : kind === 'plan' || kind === 'computer' || kind === 'workbench' ? 'result' : null
  return field && { answer: typeof output === 'object' && output !== null && !Array.isArray(output) ? (output[field] ?? null) : null }
}

/** An agent that begins anew after an error writes under a key of its own: `assess/attempt-2`. */
export const withoutAttempt = (key: string): string => key.replace(/\/attempt-\d+(?=\/|$)/, '')

/** `runs`: the one of the test comes first. `pkg`: knows how the tools are called for people. */
export function evidenceOf(runs: readonly SeenRun[], pkg?: PartsOfPackage): Evidence {
  const [first] = runs
  const calls: ReturnType<typeof callsOf> = []
  const agents: Array<Evidence['agents'][number] & { isDone: boolean }> = []
  const tools: Evidence['tools'][number][] = []
  const refused: Array<NonNullable<Evidence['refused']>[number]> = []
  const remembered: Array<NonNullable<Evidence['remembered']>[number]> = []
  const models = new Set<string>()
  for (const run of runs) {
    const { steps, events } = run
    const at = new Map<string, (typeof agents)[number]>()
    const add = (key: string, agent: string, input: Json) => {
      const one = { step: key, agent, input, output: null as Json, isDone: false }
      at.set(key, one)
      agents.push(one)
    }
    for (const { key, agent, isDone, input, output } of steps) {
      if (agent === null) continue
      add(key, agent, input)
      Object.assign(at.get(key)!, { output, isDone })
    }
    /** A helper that is asked in a second attempt has it in its name, and the agent of a step has not. */
    const agentAt = (step: string) => at.get(step) ?? at.get(withoutAttempt(step))
    const asked = new Map<string, Evidence['tools'][number]>()
    /** The helpers of other packages, by their steps. */
    const fromOutside = new Map<string, Omit<Evidence['tools'][number], 'output'>>()
    /** What an agent keeps in this run are its own words, also when it asks its memory for them. */
    const own = new Set(events.flatMap((event) => (event.type === 'memory.used' && event.does === 'remember' ? [String(event.input.text).trim()] : [])))
    for (const event of events) {
      switch (event.type) {
        case 'helper.asked':
          // the step that asked can have begun anew, and then it asks the same once more
          if (!at.has(event.step)) add(event.step, event.helper, event.input)
          at.get(event.step)!.isHelper = true
          // one of another package is for the agent that asks what a system is: its answer is something that was read
          if (event.helper.includes('/')) fromOutside.set(event.step, { agent: agentAt(event.step.replace(/\/[^/]+\/\d+$/, ''))?.agent ?? event.helper, tool: event.helper, input: event.input })
          break
        case 'memory.used': {
          const agent = agentAt(event.step)
          const texts = Array.isArray(event.output.texts) ? event.output.texts.map(String).filter((text) => !own.has(text.trim())) : []
          if (agent && texts.length > 0) remembered.push({ agent: agent.agent, texts })
          break
        }
        case 'job.asked': {
          // the workers of a plan work for its agent: what they have asked and read stands behind its one answer
          const agent = at.get(event.plan)
          if (agent) at.set(event.step, agent)
          break
        }
        case 'step.finished': {
          const helper = steps.some(({ key }) => key === event.step) ? undefined : at.get(event.step)
          if (helper?.step === event.step) Object.assign(helper, { output: event.output, isDone: event.result === 'done' })
          const other = fromOutside.get(event.step)
          if (other && event.result === 'done') tools.push({ ...other, output: event.output })
          break
        }
        case 'model.called': {
          const { model, failure } = event
          // a model that gave no answer has written nothing
          if (!model || failure !== null) break
          models.add(model.model)
          if (model.version !== null) models.add(model.version)
          break
        }
        case 'rule.decided': {
          const agent = agentAt(event.step)
          // a step of the workflow asks a rule too, and then no agent did
          if (agent) tools.push({ agent: agent.agent, tool: event.rule, input: event.input, output: event.output })
          break
        }
        case 'action.asked': {
          const agent = agentAt(event.step)
          if (agent && !asked.has(event.requestKey)) {
            const one = { agent: agent.agent, tool: event.tool.id, input: event.input, output: null as Json }
            asked.set(event.requestKey, one)
            tools.push(one)
          }
          break
        }
        case 'action.done': {
          const one = asked.get(event.requestKey)
          if (one) one.output = event.output
          break
        }
        case 'action.refused': {
          const one = asked.get(event.requestKey)
          if (!one) break
          // what a system has refused was sent to it. All other calls never left, so nothing was used
          if ('by' in event.problem && event.problem.by === 'system') one.output = { problem: event.problem.message }
          else {
            tools.splice(tools.indexOf(one), 1)
            refused.push({ agent: one.agent, tool: one.tool, input: one.input })
          }
          break
        }
        case 'action.failed':
        case 'action.unknown': {
          const one = asked.get(event.requestKey)
          if (one) one.output = { problem: event.problem.message }
          break
        }
      }
    }
    calls.push(...callsOf(run, (step) => agentAt(step)?.agent, pkg))
  }
  // the runs of a conversation, and those that a run started, stand one after the other by their time
  const inOrder = calls.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : (a.call.message ?? 0) - (b.call.message ?? 0))).map(({ call }) => call)
  const took = runs.some(({ message }) => message !== undefined) ? runs.flatMap((run) => (run.message === undefined ? [] : [tookOf(run)])) : first ? [tookOf(first)] : []
  const costUsd = costOf(runs)
  const ended = first && endOf(first)
  return {
    steps: Object.fromEntries((first?.steps ?? []).filter(({ isDone }) => isDone).map(({ key, output }) => [key, output])),
    agents: agents.filter(({ isDone }) => isDone).map(({ isDone: _, ...one }) => one),
    tools,
    ...(remembered.length > 0 && { remembered }),
    ...(refused.length > 0 && { refused }),
    models,
    calls: inOrder,
    // of a conversation, the slowest answer
    ...(took.length > 0 && took.every((ms) => ms !== undefined) && { tookMs: Math.max(...took) }),
    ...(costUsd !== undefined && { costUsd }),
    ...(ended && { ended }),
  }
}

/** Where each step of a run ended, and the run itself: the answers of its agents stand there. */
function endOf({ id: run, events, lines }: SeenRun): Evidence['ended'] {
  if (!lines) return undefined
  const steps: Record<string, { event: number; run?: string }> = {}
  let last: { event: number; run?: string } | undefined
  for (const event of events) {
    const line = lines.get(event)
    if (!line) continue
    const place = { event: line.number, ...(run !== undefined && { run }) }
    if (event.type === 'step.finished' && event.result === 'done') steps[event.step] = place
    if (event.type === 'run.finished') last = place
  }
  return { steps, ...(last && { run: last }) }
}

/** Of the files that an agent has opened, a judge reads so many. */
const MOST_OPENED = 2 * MOST_FILES

/** The files that agents have opened while they worked, as they stand in what their tools have said. `runs`: of the case that is judged. */
export async function filesOpened({ tools }: Pick<Evidence, 'tools'>, runs: ReadonlyArray<{ caseId: string; events: readonly RunEvent[] }>, areaId: string, reader: Pick<CaseFiles, 'read'>, signal: AbortSignal): Promise<GivenFiles> {
  const said = JSON.stringify(tools.map(({ output }) => output))
  const opened = new Map(runs.flatMap(({ caseId, events }) => events.flatMap((event) => (event.type === 'file.read' && said.includes(JSON.stringify(event.file)) ? [[event.file, caseId] as const] : []))))
  let found: GivenFiles = new Map()
  for (const [id, caseId] of [...opened].slice(0, MOST_OPENED)) found = new Map([...found, ...(await textsOf([{ field: 'files', id }], { areaId, caseId }, reader, signal))])
  return found
}

/** The files by their numbers, each with its text as an agent reads it. */
export async function textsOf(files: readonly InputFile[], scope: { areaId: string; caseId: string }, reader: Pick<CaseFiles, 'read'>, signal: AbortSignal): Promise<GivenFiles> {
  const found = new Map<string, { name: string; text?: string }>()
  for (const file of files.slice(0, MOST_FILES)) {
    const kept = await reader.read(scope, file.id, signal)
    if (kept) found.set(file.id, { name: kept.name, ...(kept.kind === 'text' && { text: textOfFile(file, kept, mostOf(kept, MOST_OF_ALL_FILES)).text }) })
  }
  return found as GivenFiles
}
