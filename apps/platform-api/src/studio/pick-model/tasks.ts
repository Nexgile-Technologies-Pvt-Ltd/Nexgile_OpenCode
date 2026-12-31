/**
 * What the model of an agent needs a package for (BLD-2). Pure, and in the process of the tests (../tests/tasks.ts). A draft can have files that nobody can read: they count as not there.
 */
import { createHash } from 'node:crypto'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { aboutTokens } from '@nexgile/agent-spec/always-read'
import { aboutWork, type AsGood, levelByRules, type ModelNeeds, needsOf, type Reason, reservesAsGood, resultOf, type ResultOfTry, type TakenModel, type TaskLevel, toTry, withModel, workOf } from '@nexgile/agent-spec/pick-model'
import { type AgentPackage, filePath } from '@nexgile/agent-spec/schema'
import { readReport, testsOfAgent } from '@nexgile/agent-spec/test-report'
import type { Texts } from '../tests/tasks.ts'

export type ModelTask =
  /** The work of one agent, for a proposal. */
  | { task: 'model_of'; files: Texts; agent: string }
  /** The files of the draft that are other ones with a role and its reserve. */
  | { task: 'model_into'; files: Texts; agent: string; take: TakenModel }
  /** The whole package as a try has it: the agent with this role, and only the tests in which it works. */
  | { task: 'model_try'; files: Texts; agent: string; role: string }
  /** What the report of such a try says about the model. */
  | { task: 'model_report'; files: Texts; agent: string; role: string; report: Uint8Array }
  /** Every agent with a mark of its work, and those whose model in reserve did as well in the tests of this report. */
  | { task: 'model_hints'; files: Texts; report: Uint8Array | null }

export interface WorkOfAgent {
  title: string
  /** The role of its model now. */
  role: string
  needs: ModelNeeds
  level: TaskLevel
  reasons: Reason[]
  /** How many tests of the package it works in. */
  tests: number
  /** Another one as soon as the agent, or something on which the results of its tests hang, is another one. */
  work: string
  /** What a model reads that says how hard the work is. */
  about: string
}
export interface HintsOfPackage {
  agents: Array<{ id: string; title: string; role: string; work: string }>
  reserves: Array<{ agent: string; found: AsGood }>
}

export type ModelResultOf<T extends ModelTask> = T extends { task: 'model_of' }
  ? { found: WorkOfAgent | null; /** The file is there, and nobody can read it. */ isBroken: boolean }
  : T extends { task: 'model_into' }
    ? { files: Array<{ path: string; content: string }> | null }
    : T extends { task: 'model_try' }
      ? { files: Texts | null }
      : T extends { task: 'model_report' }
        ? { result: ResultOfTry | null; problem: string | null }
        : HintsOfPackage

const TASKS: readonly string[] = ['model_of', 'model_into', 'model_try', 'model_report', 'model_hints'] satisfies Array<ModelTask['task']>
export const isModelTask = (task: { task: string }): task is ModelTask => TASKS.includes(task.task)

const encoder = new TextEncoder()
const filesOf = (files: Texts): PackageFiles => new Map(files.map(([path, content]) => [path, encoder.encode(content)]))
const markOf = (pkg: AgentPackage, id: string): string => createHash('sha256').update(workOf(pkg, id)!).digest('hex')

export function runModelTask(task: ModelTask, open: (files: Texts) => AgentPackage): unknown {
  switch (task.task) {
    case 'model_of':
      return { found: found(open(task.files), task.agent), isBroken: task.files.some(([path]) => path === filePath('agents', task.agent)) }
    case 'model_into':
      return { files: withModel(filesOf(task.files), task.agent, task.take) }
    case 'model_try':
      return { files: tried(task, open(task.files)) }
    case 'model_report': {
      const read = readReport(task.report)
      if (!read.ok) return { result: null, problem: 'The Runtime ran the tests and sent a report that Studio cannot read.' }
      const files = tried(task, open(task.files))
      return { result: files && resultOf(read.report, open(files), task.agent), problem: null }
    }
    case 'model_hints': {
      const pkg = open(task.files)
      const read = task.report && readReport(task.report)
      return {
        agents: Object.values(pkg.agents).map(({ id, title, model }) => ({ id, title, role: model, work: markOf(pkg, id) })),
        reserves: read?.ok ? reservesAsGood(read.report, pkg) : [],
      } satisfies HintsOfPackage
    }
  }
}

function found(pkg: AgentPackage, id: string): WorkOfAgent | null {
  const needs = needsOf(pkg, id)
  if (!needs) return null
  const { title, model, instructions } = pkg.agents[id]!
  const { level, reasons } = levelByRules(needs, aboutTokens(instructions))
  return { title, role: model, needs, level, reasons, tests: testsOfAgent(pkg, id).length, work: markOf(pkg, id), about: aboutWork(pkg, id, needs) }
}

function tried({ files, agent, role }: Pick<Extract<ModelTask, { task: 'model_try' }>, 'files' | 'agent' | 'role'>, pkg: AgentPackage): Texts | null {
  const changed = toTry(filesOf(files), agent, role)
  if (!changed) return null
  const mine = new Set(testsOfAgent(pkg, agent).map(({ id }) => id))
  const others = new Set(Object.keys(pkg.tests).filter((id) => !mine.has(id)).map((id) => filePath('tests', id)))
  const now = new Map(changed.map(({ path, content }) => [path, content]))
  const texts: Texts = files.filter(([path]) => !others.has(path)).map(([path, content]) => [path, now.get(path) ?? content])
  return [...texts, ...changed.filter(({ path }) => !files.some(([one]) => one === path)).map(({ path, content }): Texts[number] => [path, content])]
}
