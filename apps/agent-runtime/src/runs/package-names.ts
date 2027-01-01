/** The names that a package gives its steps, tools, rules and agents, for the pages that tell a run to people. */
import { type AgentPackage, durationMs, type PlanStep, type Rule, type Step, USUAL_PLANS, type Variants as VariantsOfTable } from '@nexgile/agent-spec/schema'
import { choiceOf } from '@nexgile/agent-spec/tables'
import { z } from 'zod'

const Titles = z.record(z.string(), z.string())
/** Those of a decision table. `by`: the field that chooses one, with its title. `notes`: what a variant says about a row in place of the basis, `note`: about itself. */
const Variants = z.object({ by: z.object({ field: z.string(), title: z.string() }), of: z.record(z.string(), z.object({ title: z.string(), note: z.string().optional(), notes: Titles })) })
/** What a step that plans its own work may use up at most, and what has to come out. */
const PlanLimits = z.object({ goal: z.string(), max: z.int(), atOnce: z.int(), rounds: z.int(), money: z.object({ amount: z.string(), currency: z.string() }), tokens: z.int().optional(), timeoutMs: z.int().optional() })

/** Names by id. What is not here is called by its id. */
export const PackageNames = z.object({
  workflows: Titles,
  /** The steps of the workflow of the run, also those inside of others. `parent` is the step around it, `branch` the title of its branch, `classes` what a step `classify` decides between, `plan` the limits of a step `plan`. */
  steps: z.record(z.string(), z.object({ title: z.string(), kind: z.string(), parent: z.string().nullable(), branch: z.string().optional(), classes: Titles.optional(), plan: PlanLimits.optional() })),
  /** `read:get-invoice`, `action:book-refund`. */
  tools: Titles,
  /** The actions that can be taken back, by their ids. */
  undo: z.array(z.string()),
  /** `notes`: what the package says about a row of the table. */
  rules: z.record(z.string(), z.object({ title: z.string(), notes: Titles, variants: Variants.optional() })),
  agents: Titles,
  /** The systems that it works with, by the ids of its connections. One without a title is not here. */
  connections: Titles.optional(),
  /** Of the other packages that a run uses, and of the one that has started it, by their names (docs/agents/other-packages.md). Left out: it has to do with none. */
  others: z.record(z.string(), z.object({ title: z.string(), workflows: Titles, agents: Titles })).optional(),
})
export type PackageNames = z.infer<typeof PackageNames>

export const NO_NAMES: PackageNames = { workflows: {}, steps: {}, tools: {}, undo: [], rules: {}, agents: {} }

const planLimits = ({ goal, max, at_once, rounds = USUAL_PLANS, budget: { money, tokens }, timeout }: PlanStep): z.infer<typeof PlanLimits> => ({
  goal, max, atOnce: at_once, rounds, money, ...(tokens !== undefined && { tokens }), ...(timeout !== undefined && { timeoutMs: durationMs(timeout)! }),
})

const titles = (parts: Record<string, { title: string }>, start = ''): Array<[string, string]> => Object.entries(parts).map(([id, { title }]) => [start + id, title])

const ofKind = (step: Step): Pick<PackageNames['steps'][string], 'classes' | 'plan'> =>
  step.kind === 'classify' ? { classes: Object.fromEntries(step.classes.map(({ id, title }) => [id, title])) } : step.kind === 'plan' ? { plan: planLimits(step) } : {}

const notesOf = (rows: ReadonlyArray<{ id: string; note?: string }>): Record<string, string> => Object.fromEntries(rows.flatMap(({ id, note }) => (note === undefined ? [] : [[id, note]])))
const variantsOf = (rule: Pick<Rule, 'input'>, { by, of }: VariantsOfTable): z.infer<typeof Variants> => ({
  by: { field: by, title: choiceOf(rule, by)?.title ?? by },
  of: Object.fromEntries(of.map(({ id, title, note, rows = [], cells = {} }) => [id, { title, ...(note !== undefined && { note }), notes: notesOf([...Object.entries(cells).map(([row, cell]) => ({ id: row, note: cell.note })), ...rows]) }])),
})

/** The names for the runs of one workflow. A package without this workflow gives the others. */
export function namesOfPackage(pack: AgentPackage, workflow: string): PackageNames {
  const steps: Array<[string, PackageNames['steps'][string]]> = []
  const add = (list: readonly Step[], parent: string | null, branch?: string): void => {
    for (const step of list) {
      steps.push([step.id, { title: step.title, kind: step.kind, parent, ...(branch === undefined ? {} : { branch }), ...ofKind(step) }])
      if (step.kind === 'choose' || step.kind === 'parallel') for (const one of step.branches) add(one.steps, step.id, one.title)
      if (step.kind === 'choose' && step.otherwise) add(step.otherwise.steps, step.id, step.otherwise.title)
      if (step.kind === 'each' || step.kind === 'repeat') add(step.steps, step.id)
      // what is done after a failure stands beside the step that failed, not in it
      if ('on_failure' in step && typeof step.on_failure === 'object') add(step.on_failure.steps, parent, branch)
    }
  }
  const found = Object.hasOwn(pack.workflows, workflow) ? pack.workflows[workflow]! : null
  if (found) {
    add(found.steps, null)
    if (typeof found.on_failure === 'object') add(found.on_failure.steps, null)
  }
  return {
    workflows: Object.fromEntries(titles(pack.workflows)),
    steps: Object.fromEntries(steps),
    tools: Object.fromEntries([...titles(pack.reads, 'read:'), ...titles(pack.actions, 'action:')]),
    undo: Object.entries(pack.actions).flatMap(([id, { undo }]) => (undo === null ? [] : [id])),
    rules: Object.fromEntries(Object.entries(pack.rules).map(([id, rule]) => [id, { title: rule.title, notes: notesOf(rule.table?.rows ?? []), ...(rule.table?.variants && { variants: variantsOf(rule, rule.table.variants) }) }])),
    agents: Object.fromEntries(titles(pack.agents)),
    connections: Object.fromEntries(Object.entries(pack.connections?.connections ?? {}).flatMap(([id, { title }]) => (title === undefined ? [] : [[id, title]]))),
  }
}

/** Of these packages. One that cannot be read now is called by its name. */
export const namesOfOthers = (packages: ReadonlyArray<readonly [string, AgentPackage | null]>): Pick<PackageNames, 'others'> => {
  const others = packages.flatMap(([name, pack]) => (pack === null ? [] : [[name, { title: pack.manifest.title, workflows: Object.fromEntries(titles(pack.workflows)), agents: Object.fromEntries(titles(pack.agents)) }] as const]))
  return others.length === 0 ? {} : { others: Object.fromEntries(others) }
}
