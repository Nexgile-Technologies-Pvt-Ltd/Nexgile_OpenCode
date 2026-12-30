/**
 * How the work of a run went, read from its record (EVA-1): every call of a tool with its values and what came of it, how long an answer took without the time in which a person was
 * waited for, and what the models cost. The judges look at it, and what they point at is a line of this record.
 */
import { isSearchRead, type SeenCall, type SeenFact, type SeenMessage, type SeenTool } from '@nexgile/agent-spec/judges'
import { type AgentPackage, nameOfHelper } from '@nexgile/agent-spec/schema'
import { withoutSigns } from '../agent-step/index.ts'
import { type Json, type KeptEvent, REFUSALS, type RunEvent } from '../contracts/index.ts'
import { sum } from '../models/decimal.ts'
import type { SeenRun } from './evidence.ts'
import type { LineOfRecord, SaidInTalk } from './types.ts'

/** What says how a tool is called and what it does. */
export type PartsOfPackage = Pick<AgentPackage, 'agents' | 'reads' | 'actions' | 'rules'>
/** Where each event stands in the record of its run, and when it was written. */
export type Lines = ReadonlyMap<RunEvent, Pick<KeptEvent, 'number' | 'at'>>

/** The events of a record that this program knows, with their lines. */
export async function eventsOf(record: AsyncIterable<Pick<KeptEvent, 'event' | 'number' | 'at'>>): Promise<{ events: RunEvent[]; lines: Lines }> {
  const lines = new Map<RunEvent, Pick<KeptEvent, 'number' | 'at'>>()
  for await (const { event, number, at } of record) if (event.type !== 'newer') lines.set(event, { number, at })
  return { events: [...lines.keys()], lines }
}

/** The step in which an agent asked a helper: `assess/payments/1` was asked in `assess`. */
export const stepThatAsked = (step: string): string => step.replace(/\/[^/]+\/\d+$/, '')

const own = <T>(files: Readonly<Record<string, T>> | undefined, id: string): T | undefined => (files && Object.hasOwn(files, id) ? files[id] : undefined)

/** What a system has refused was sent to it: an action says so, and of a read it is every reason that is none of the gateway, such as "there is no such invoice". All other calls never left. */
const isFromSystem = ({ code, by = null }: { code: string; by?: unknown }): boolean => by === 'system' || (by === null && !Object.hasOwn(REFUSALS, code))

/** The calls that agents made in one run, in their order, each with the moment in which it was asked. `agentOf`: who works in a step. */
export function callsOf({ id: run, events, lines, message }: SeenRun, agentOf: (step: string) => string | undefined, pkg?: PartsOfPackage): Array<{ call: SeenCall; at: string }> {
  const calls: Array<{ call: SeenCall; at: string }> = []
  const asked = new Map<string, SeenCall>()
  const add = (event: RunEvent, key: string, step: string, call: Pick<SeenCall, 'tool' | 'title' | 'kind' | 'input'>, came: Pick<SeenCall, 'output' | 'state'>): void => {
    const agent = agentOf(step)
    // a step of the workflow asks too, and then no agent chose it
    if (agent === undefined || asked.has(key)) return
    const { title, ...named } = call
    const line = lines?.get(event)
    const one: SeenCall = { ...named, ...(title !== undefined && { title }), agent, step, ...came, ...(message !== undefined && { message }), ...(line && { event: line.number }), ...(run !== undefined && { run }) }
    asked.set(key, one)
    calls.push({ call: one, at: line?.at ?? '' })
  }
  const ends = (key: string, output: Json, state: SeenCall['state']): void => void (asked.has(key) && Object.assign(asked.get(key)!, { output, state }))
  // until the record says how it ended, nobody knows
  const open = { output: null, state: 'unknown' } as const
  for (const event of events) {
    switch (event.type) {
      case 'action.asked': {
        const { kind, id } = event.tool
        const read = kind === 'read' ? own(pkg?.reads, id) : undefined
        const title = (read ?? own(pkg?.actions, id))?.title
        add(event, event.requestKey, event.step, { tool: id, ...(title !== undefined && { title }), kind: read && isSearchRead(read) ? 'search' : kind === 'read' || kind === 'action' ? kind : 'other', input: event.input }, open)
        break
      }
      case 'action.done':
        ends(event.requestKey, event.output, 'done')
        break
      case 'action.refused':
        ends(event.requestKey, { problem: event.problem.message }, isFromSystem(event.problem) ? 'failed' : 'refused')
        break
      case 'action.failed':
        ends(event.requestKey, { problem: event.problem.message }, 'failed')
        break
      case 'action.unknown':
        ends(event.requestKey, { problem: event.problem.message }, 'unknown')
        break
      case 'rule.decided': {
        const title = own(pkg?.rules, event.rule)?.title
        add(event, `rule ${lines?.get(event)?.number ?? calls.length}`, event.step, { tool: event.rule, ...(title !== undefined && { title }), kind: 'rule', input: event.input }, { output: event.output, state: 'done' })
        break
      }
      case 'helper.asked': {
        const title = own(pkg?.agents, event.helper)?.title
        add(event, `helper ${event.step}`, stepThatAsked(event.step), { tool: event.helper, ...(title !== undefined && { title }), kind: 'other', input: event.input }, open)
        break
      }
      case 'step.finished':
        ends(`helper ${event.step}`, event.result === 'done' ? event.output : { problem: event.problem?.message ?? event.result }, event.result === 'done' ? 'done' : 'failed')
        break
      case 'memory.used':
        add(event, `memory ${lines?.get(event)?.number ?? calls.length}`, event.step, { tool: 'memory', title: event.does === 'recall' ? 'Look into its memory' : 'Keep something in its memory', kind: 'other', input: event.input }, { output: event.refused === null || event.refused === 'known' ? event.output : { problem: event.refused }, state: event.refused === null || event.refused === 'known' ? 'done' : 'refused' })
        break
      case 'code.asked':
        if (event.writtenBy === 'agent') add(event, `code ${event.requestKey}`, event.step, { tool: 'calculate', title: 'Calculate with a program', kind: 'other', input: { program: event.program } }, open)
        break
      case 'code.ended':
        ends(`code ${event.requestKey}`, event.output === '' ? event.errors : event.output, event.result === 'done' ? 'done' : event.result === 'refused' ? 'refused' : 'failed')
        break
    }
  }
  return calls
}

/** The steps that wait for somebody or for a moment, and do nothing meanwhile. */
const WAITING_STEPS: ReadonlySet<string> = new Set(['ask', 'wait'])

/** From the question to the answer, in milliseconds. `step`: only this one. Undefined: the record does not say when it began or ended. */
export function tookOf({ events, lines }: Pick<SeenRun, 'events' | 'lines'>, step?: string): number | undefined {
  if (!lines) return undefined
  let [from, to] = [NaN, NaN]
  const open = new Map<string, number>()
  const waits: Array<[number, number]> = []
  for (const event of events) {
    const at = Date.parse(lines.get(event)?.at ?? '')
    const waitsFrom = (key: string): void => void (open.has(key) || open.set(key, at))
    const waitsTo = (key: string): void => {
      if (open.has(key)) waits.push([open.get(key)!, at])
      open.delete(key)
    }
    switch (event.type) {
      case 'run.started':
        if (step === undefined) from = at
        break
      case 'step.started':
        // an agent that begins anew after an error has begun before that
        if (event.step === step && Number.isNaN(from)) from = at
        if (WAITING_STEPS.has(event.kind)) waitsFrom(`step ${event.step}`)
        break
      case 'step.finished':
        if (event.step === step) to = at
        waitsTo(`step ${event.step}`)
        break
      case 'approval.asked': waitsFrom(`approval ${event.approvalId}`); break
      case 'approval.decided': waitsTo(`approval ${event.approvalId}`); break
      case 'question.asked': waitsFrom(`question ${event.questionId}`); break
      case 'question.answered': waitsTo(`question ${event.questionId}`); break
      // a person has stopped the run, and lets it go on
      case 'run.stopped': waitsFrom('stop'); break
      case 'run.continued': waitsTo('stop'); break
      case 'run.finished':
        if (step === undefined) to = at
        break
    }
  }
  if (Number.isNaN(from) || Number.isNaN(to)) return undefined
  // two people can be asked at the same time, and their time counts once
  let [waited, last] = [0, from]
  for (const [begin, end] of waits.sort(([a], [b]) => a - b)) {
    const [first, then] = [Math.max(begin, last), Math.min(end, to)]
    if (then > first) [waited, last] = [waited + then - first, then]
  }
  return Math.max(0, to - from - waited)
}

const ENDS: ReadonlySet<string> = new Set(['action.done', 'action.refused', 'action.failed', 'action.unknown'])
/**
 * How long the system took for one call, in milliseconds: each try from the last thing before it, so the wait for a person is not in it, and nothing of what somebody found out later about a call
 * that nobody knew the end of. The numbers of a day are counted in the same way (`takeCalls`). Undefined: the record does not say it.
 */
export function tookOfCall({ events, lines }: Pick<SeenRun, 'events' | 'lines'>, requestKey: string): number | undefined {
  let [took, last] = [0, NaN]
  for (const event of events) {
    if (!('requestKey' in event) || event.requestKey !== requestKey) continue
    const at = Date.parse(lines?.get(event)?.at ?? '')
    if (Number.isNaN(at)) return undefined
    if (ENDS.has(event.type) && !Number.isNaN(last)) took += Math.max(0, at - last)
    if (event.type === 'action.unknown') return took
    last = at
  }
  return Number.isNaN(last) ? undefined : took
}

/** What the models of the agents cost in these runs, in US dollars. Undefined: one of them has no price, so nobody knows it. */
export function costOf(runs: ReadonlyArray<Pick<SeenRun, 'events'>>): string | undefined {
  const called = runs.flatMap(({ events }) => events.flatMap((event) => (event.type === 'model.called' ? [event] : [])))
  // one that did not answer has cost nothing, as far as anybody knows
  return called.some(({ costUsd, failure }) => costUsd === null && failure === null) ? undefined : sum(called.map(({ costUsd }) => costUsd ?? '0'))
}

// ── a conversation ───────────────────────────────────────────────────────────

/** The message of a person and the answer to it follow each other: the first one is 1, its answer 2, the second one 3. */
export const numberOfMessage = (turn: number): number => 2 * turn - 1

/** The line at which a step has ended. */
export function lineOfStep(run: SeenRun | undefined, step: string): LineOfRecord | undefined {
  const last = run?.events.findLast((event) => event.type === 'step.finished' && event.step === step)
  const line = last && run?.lines?.get(last)
  return line && { event: line.number, ...(run?.id !== undefined && { run: run.id }) }
}

/** A conversation as a judge sees it: what everybody said, what the agent did before it answered, and that there was no answer. `lineOf`: where the answer of a run stands. */
export const seenTalk = (said: readonly SaidInTalk[], lineOf: (run: string) => LineOfRecord | undefined): SeenMessage[] =>
  said.map(({ by, text, tools, files = [], problem, runId }) => {
    const did = [...new Set(tools.map(({ title }) => title))]
    const came = files.length === 0 ? '' : `${text.trim() === '' ? '' : '\n'}(${by === 'person' ? 'With' : 'It wrote'} the ${files.length === 1 ? 'file' : 'files'} ${files.map((name) => `"${name}"`).join(', ')}.)`
    return { by, text: text.trim() === '' && files.length === 0 && problem ? `(There was no answer: ${problem.message})` : `${withoutSigns(text)}${came}`, ...(did.length > 0 && { did }), ...(runId !== undefined && lineOf(runId)) }
  })

/** The tools that these agents have, each once, with what the package says about them. */
export function toolsOf(pkg: PartsOfPackage, agents: Iterable<string>): SeenTool[] {
  const found = new Map<string, SeenTool>()
  const add = (tool: SeenTool): void => void (found.has(tool.name) || found.set(tool.name, tool))
  const about = (one: { title?: string; description?: string | undefined } | undefined) => ({ ...(one?.title !== undefined && { title: one.title }), ...(one?.description !== undefined && { about: one.description }) })
  for (const id of new Set(agents)) {
    const agent = own(pkg.agents, id)
    if (!agent) continue
    for (const tool of [...agent.tools, ...(agent.team?.tools ?? [])]) {
      const [kind, name] = [tool.slice(0, tool.indexOf(':')), tool.slice(tool.indexOf(':') + 1)]
      const read = kind === 'read' ? own(pkg.reads, name) : undefined
      add({ name, kind: read && isSearchRead(read) ? 'search' : kind === 'read' || kind === 'action' || kind === 'rule' ? kind : 'other', ...about(read ?? (kind === 'action' ? own(pkg.actions, name) : kind === 'rule' ? own(pkg.rules, name) : undefined)) })
    }
    for (const helper of agent.team?.helpers ?? []) {
      const name = nameOfHelper(helper)
      const file = helper.package === undefined ? own(pkg.agents, name) : undefined
      add({ name, kind: 'other', ...(file && { title: file.title, about: file.role }) })
    }
    if (agent.memory) add({ name: 'memory', title: 'Its memory', kind: 'other' })
    if (agent.calculate) add({ name: 'calculate', title: 'Calculate with a program', kind: 'other' })
  }
  return [...found.values()]
}

/** What is known of a case: the fields with which it began, and what each call has given. The numbers are those of the calls. */
export function factsOf(input: Json, calls: readonly SeenCall[]): SeenFact[] {
  const text = (value: Json): string => (typeof value === 'string' ? value : JSON.stringify(value))
  const isEmpty = (value: Json): boolean => value === null || value === ''
  const given = input !== null && typeof input === 'object' && !Array.isArray(input) ? Object.entries(input) : isEmpty(input) ? [] : [['the case', input] as const]
  return [
    ...given.flatMap(([name, value]) => (isEmpty(value as Json) ? [] : [{ name, text: text(value as Json) }])),
    ...calls.flatMap(({ tool, title, output, state }, index) => (state === 'done' && !isEmpty(output) ? [{ name: `What call ${index + 1} gave (${title ?? tool})`, text: text(output) }] : [])),
  ]
}
