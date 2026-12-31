/**
 * A test out of a real case as people look through it (QUA-3): every text in pieces, so that what is made up can be marked. What stood there before
 * is in none of them.
 */
import type { CalledKind } from '@nexgile/agent-spec/others'
import { type AgentPackage, agentOfStep, comesTooLate, ownWorkflowOf, type RecordedKind, type Step, walkSteps } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import { type CaseData, FILE } from './build.ts'
import { type MadeUpCase, piecesIn } from './made-up-case.ts'
import { madeUp, partsOf, type Piece, type ReplacedKind } from './marks.ts'

/** `kind`: this is made up, and stands in the place of something of this kind. Left out: it stood so in the case. */
export interface ShownPiece {
  text: string
  kind?: ReplacedKind
}
export type ShownText = ShownPiece[]
export interface ShownField {
  name: ShownText
  value: ShownText
  /** The value as it stands in the test, when a person can type another one in its place. */
  plain?: string | number | boolean
}
export interface ShownFile {
  name: ShownText
  /** Null: nobody could read anything in it. */
  text: ShownText | null
}

export interface ShownCase {
  workflow: { id: string; title: string }
  /** When the run begins in the test. */
  at: string
  input: ShownField[]
  files: ShownFile[]
  /** What each system answered, in the order of time. `after`: so long after the beginning. */
  recorded: Array<{ kind: RecordedKind; id: string; title: string; after: string | null; asked: ShownField[]; gave: ShownText | null; refused: string | null }>
  /** What flows and agents of other packages answered. `takes`: when it took more than a minute. */
  others: Array<{ package: string; kind: CalledKind; id: string; takes: string | null; asked: ShownField[]; gave: ShownText | null; refused: string | null }>
  documents: Array<{ connection: string; title: ShownText; text: ShownText }>
  memory: Array<{ agent: string; title: string; about: ShownText | null; text: ShownText }>
  /** What the workflow kept: before the case, and after it. */
  kept: Array<{ name: string; when: 'before' | 'after'; value: ShownText }>
  answers: Array<{ step: string; title: string; by: string | null; answer: 'yes' | 'no' | 'none' | null; after: string | null; value: ShownText | null; reason: ShownText | null }>
  /** What came from outside while a step waited for it. `isLate`: after its deadline, so it came in vain. */
  events: Array<{ step: string; title: string; after: string | null; isLate: boolean; brings: ShownField[] }>
  end: { result: string | null; state: string; actions: Array<{ action: string; title: string; times: number; fields: ShownField[] }> }
  /** In a set of tests: what people have written beside the run. */
  said: ShownText[]
  /** How many different values made-up ones took the place of. */
  replaced: Array<{ kind: ReplacedKind; count: number }>
  /** What could have come out of it: every end of the workflow, and the actions that it can do. */
  could: { results: string[]; actions: Array<{ id: string; title: string }> }
}

export function shownCase(pkg: AgentPackage, { shape, data, state: { pieces } }: MadeUpCase): ShownCase {
  const files: ShownFile[] = []
  const text = (value: Json): ShownText => shownText(withoutFiles(value, files, pieces), pieces)
  const fields = (value: JsonObject): ShownField[] => Object.entries(value).map(([name, one]) => {
    const plain = madeUp(one, pieces)
    return { name: shownText(name, pieces), value: text(one), ...((typeof plain === 'string' || typeof plain === 'number' || typeof plain === 'boolean') && { plain }) }
  })
  const workflow = pkg.workflows[shape.workflow]!
  const steps = stepsWithin(pkg, shape.workflow)
  const titleOf = { read: pkg.reads, action: pkg.actions, function: {} } as Record<RecordedKind, Record<string, { title: string }>>
  const optional = (value: Json | undefined): ShownText | null => (value === undefined ? null : text(value))
  const kept = (when: 'before' | 'after', names: readonly { name: string }[], values: CaseData['expect']['kept']) =>
    names.map(({ name }, at) => {
      const { key, ...ways } = values[at]!
      return { name, when, value: text({ ...(key !== undefined && { key }), ...Object.fromEntries(Object.entries(ways).map(([way, one]) => [way, Object.values(one)[0]!])) }) }
    })
  return {
    workflow: { id: shape.workflow, title: workflow.title },
    at: shape.at,
    input: fields(data.input),
    recorded: shape.recorded.map(({ kind, id, code, after }, at) => {
      const { with: asked, gave, message } = data.recorded[at]!
      return { kind, id, title: titleOf[kind][id]?.title ?? id, after: after ?? null, asked: asked ? fields(asked) : [], gave: gave === undefined ? null : text(gave), refused: code === undefined ? null : (madeUp(message ?? code, pieces) as string) }
    }),
    others: (shape.others ?? []).map(({ code, takes, ...of }, at) => {
      const { with: asked, gave, message } = data.others![at]!
      return { ...of, takes: takes ?? null, asked: asked ? fields(asked) : [], gave: gave === undefined ? null : text(gave), refused: code === undefined ? null : (madeUp(message ?? code, pieces) as string) }
    }),
    documents: shape.start.flatMap(({ connection }, at) => data.start[at]!.map((one) => ({ connection, title: text(one.title), text: text(one.text) }))),
    memory: shape.memory.map(({ agent }, at) => ({ agent, title: pkg.agents[agent]?.title ?? agent, about: optional(data.memory[at]!.about), text: text(data.memory[at]!.text) })),
    kept: [...kept('before', shape.kept, data.kept), ...kept('after', shape.expect.kept, data.expect.kept)],
    answers: shape.answers.map(({ step, by, answer, after }, at) => ({ step, title: steps.get(step)?.title ?? step, by: by ?? null, answer: answer ?? null, after: after ?? null, value: optional(data.answers[at]!.value), reason: optional(data.answers[at]!.reason) })),
    events: (shape.events ?? []).map(({ step, after }, at) => {
      const is = steps.get(step)
      return { step, title: is?.title ?? step, after: after ?? null, isLate: is?.kind === 'wait' && is.deadline !== undefined && comesTooLate({ after }, is.deadline), brings: fields(data.events![at]!.brings ?? {}) }
    }),
    end: {
      result: shape.expect.result ?? null, state: shape.expect.state!,
      actions: shape.expect.actions.map(({ action, times }, at) => ({ action, title: pkg.actions[action]?.title ?? action, times, fields: fields(data.expect.actions[at]!.with ?? {}) })),
    },
    said: (data.said ?? []).map(text),
    replaced: replacedIn(data, pieces),
    could: { results: endsOf(pkg, shape.workflow), actions: actionsOf(pkg, shape.workflow).map((id) => ({ id, title: pkg.actions[id]!.title })) },
    files,
  }
}

/** By their kind, the most first. */
export function replacedIn(data: Json, pieces: readonly Piece[]): Array<{ kind: ReplacedKind; count: number }> {
  const made = Map.groupBy(new Set([...piecesIn(data).keys()].map((at) => JSON.stringify([pieces[at]!.kind, pieces[at]!.made]))), (one) => (JSON.parse(one) as [ReplacedKind])[0])
  return [...made].map(([kind, all]) => ({ kind, count: all.length })).sort((a, b) => b.count - a.count || (a.kind < b.kind ? -1 : 1))
}

/** Those of the workflow, and of the ones that it starts. A test names a step by its id alone, and the one of the workflow itself comes first. */
function stepsWithin(pkg: AgentPackage, workflow: string): Map<string, Step> {
  const steps = new Map<string, Step>()
  for (const id of workflowsWithin(pkg, workflow)) walkSteps(pkg.workflows[id]!, (step) => void (steps.has(step.id) || steps.set(step.id, step)))
  return steps
}

const stepsOf = (pkg: AgentPackage, workflow: string) => {
  const steps = new Map<string, { title: string } & ({ kind: 'end'; result: string } | { kind: string; result?: undefined })>()
  walkSteps(pkg.workflows[workflow]!, (step) => void steps.set(step.id, step as never))
  return steps
}

/** The result of the step with which a run ended. Null: it did not come to one that has a result. */
export const resultOfStep = (pkg: AgentPackage, workflow: string, step: string | null): string | null => (step !== null && Object.hasOwn(pkg.workflows, workflow) && stepsOf(pkg, workflow).get(step)?.result) || null

/** The results with which this workflow can end, each once. */
export const endsOf = (pkg: AgentPackage, workflow: string): string[] => [...new Set([...stepsOf(pkg, workflow).values()].flatMap((step) => (step.kind === 'end' ? [step.result!] : [])))]

/** This one, and those of the package that it starts, each once. What a flow of another package does is not part of this one. */
function workflowsWithin(pkg: AgentPackage, workflow: string): string[] {
  const found = new Set<string>()
  const look = (id: string): void => {
    if (found.has(id) || !Object.hasOwn(pkg.workflows, id)) return
    found.add(id)
    walkSteps(pkg.workflows[id]!, (step) => step.kind === 'workflow' && look(ownWorkflowOf(step) ?? ''))
  }
  look(workflow)
  return [...found]
}

/** The actions that this workflow can do: those of its own steps, of its agents with their helpers, and of the workflows that it starts. */
export function actionsOf(pkg: AgentPackage, workflow: string): string[] {
  const found = new Set<string>()
  for (const id of workflowsWithin(pkg, workflow)) {
    walkSteps(pkg.workflows[id]!, (step) => {
      if (step.kind === 'action') found.add(step.action)
      else if (agentOfStep(step) !== null) {
        const { tools = [], team } = pkg.agents[agentOfStep(step)!] ?? {}
        for (const tool of [...tools, ...(team?.tools ?? [])]) if (tool.startsWith('action:')) found.add(tool.slice('action:'.length))
      }
    })
  }
  return [...found].filter((id) => Object.hasOwn(pkg.actions, id)).sort()
}

/** The files of a value go into `into`, and their names stay where they were. */
function withoutFiles(value: Json, into: ShownFile[], pieces: readonly Piece[]): Json {
  if (Array.isArray(value)) return value.map((one) => withoutFiles(one, into, pieces))
  if (typeof value !== 'object' || value === null) return value
  if (typeof value[FILE] === 'string') {
    const name = `${value[FILE]}${String(value.ending)}`
    into.push({ name: shownText(name, pieces), text: typeof value.text === 'string' && value.text.trim() !== '' ? shownText(value.text, pieces) : null })
    return name
  }
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, withoutFiles(one, into, pieces)]))
}

/** A text as it is, and any other value in lines, as the file of the test has them. */
export function shownText(value: Json, pieces: readonly Piece[]): ShownText {
  const text = typeof value === 'string' ? value : linesOf(value).join('\n')
  return partsOf(text).map((part) => (typeof part === 'string' ? { text: part } : { text: pieces[part]!.made, kind: pieces[part]!.kind }))
}

function linesOf(value: Json): string[] {
  if (typeof value === 'string') return value === '' ? ['""'] : value.split('\n')
  if (typeof value !== 'object' || value === null) return [String(value)]
  if (Object.keys(value).length === 0) return [Array.isArray(value) ? '[]' : '{}']
  const into = (one: Json, before: string, isBlock: (lines: string[]) => boolean): string[] => {
    const lines = linesOf(one)
    return isBlock(lines) ? [before, ...lines.map((line) => `  ${line}`)] : [`${before} ${lines[0]!}`, ...lines.slice(1).map((line) => `  ${line}`)]
  }
  if (Array.isArray(value)) return value.flatMap((one) => into(one, '-', () => false))
  return Object.entries(value).flatMap(([name, one]) => into(one, `${name}:`, (lines) => lines.length > 1 || (typeof one === 'object' && one !== null && Object.keys(one).length > 0)))
}
