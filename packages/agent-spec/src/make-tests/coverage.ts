/**
 * What no test touches: rules and rows of tables, actions, workflows and their steps.
 *
 * A test of a rule is run here, so its row is known. A workflow is not run: what its test surely reaches follows from what the test expects.
 * A test that ends with the result `booked` has gone through every step that stands before that end; whether it went through a branch beside
 * it, nobody knows, and then the step is called untouched. What a person answers in a workflow that this one starts, and an event that comes there,
 * show that both were there.
 */
import type { AgentPackage } from '../schema/package.ts'
import type { Rule } from '../schema/rules.ts'
import type { PackageTest } from '../schema/tests.ts'
import { BASIS, type Variant } from '../schema/variants.ts'
import { agentOfStep, ownWorkflowOf, type Step, stepsBefore, walkSteps, type Workflow, workflowsOf } from '../schema/workflows.ts'
import { ruleRunner } from './run-rule.ts'

interface Named {
  id: string
  title: string
}

export interface Untouched {
  /** Each rule that has something to say. `isTouched`: at least one test decides with it, or surely goes through a step that does. */
  rules: Array<Named & { isTouched: boolean; rows: Named[] }>
  actions: Named[]
  agents: Named[]
  workflows: Array<Named & { isTouched: boolean; steps: Array<Named & { kind: Step['kind'] }> }>
  /** How many there are of each, touched or not. */
  all: { rules: number; rows: number; actions: number; agents: number; workflows: number; steps: number }
}

type Tests = ReadonlyArray<Pick<PackageTest, 'rule' | 'variants' | 'action' | 'agent' | 'workflow' | 'input' | 'at' | 'expect' | 'answers' | 'events'>>

export function untouched(pkg: AgentPackage, tests: Tests): Untouched {
  const touched = { rule: new Set<string>(), action: new Set<string>(), agent: new Set<string>(), workflow: new Set<string>() }
  const [rows, steps] = [new Set<string>(), new Set<string>()]
  const run = ruleRunner(pkg)
  // thousands of cases of a workflow expect one of a few results
  const looked = new Set<string>()
  for (const test of tests) {
    if (test.rule !== undefined) {
      touched.rule.add(test.rule)
      const ran = run(test)
      for (const { row, rows: all, variant = null } of ran.each ?? [ran]) for (const id of all ?? (row === null ? [] : [row])) rows.add(rowIn(test.rule, variant === BASIS ? null : variant, id))
    }
    if (test.action !== undefined) touched.action.add(test.action)
    if (test.agent !== undefined) touched.agent.add(test.agent)
    const workflow = test.workflow !== undefined && Object.hasOwn(pkg.workflows, test.workflow) ? pkg.workflows[test.workflow]! : null
    if (!workflow) continue
    const { expect: { result, state, actions }, answers = [], events = [] } = test
    const says = JSON.stringify([workflow.id, result, state, actions?.map(({ action, times }) => [action, times]), [...answers, ...events].map(({ step }) => step)])
    if (looked.has(says)) continue
    looked.add(says)
    touched.workflow.add(workflow.id)
    const inRun = [...workflowsOf(pkg.workflows, workflow.id).values()].map((one) => ({ one, has: stepIds(one) }))
    /** The answers and events for this workflow. When two of the run have a step of that name, nobody knows which of them has waited. */
    const heardIn = (one: Workflow) => {
      const isHere = ({ step }: { step: string }) => inRun.every(({ one: other, has }) => has.has(step) === (other === one))
      return { answers: answers.filter(isHere), events: events.filter(isHere) }
    }
    const hearsSomething = (one: Workflow) => Object.values(heardIn(one)).some((list) => list.length > 0)
    const asked = new Set(inRun.flatMap(({ one }) => (one !== workflow && hearsSomething(one) ? [one.id] : [])))
    for (const { one } of inRun) {
      if (one !== workflow && !asked.has(one.id)) continue
      const reached = one === workflow ? surelyReached(workflow, { expect: test.expect, ...heardIn(workflow) }, [...asked].map((id) => (step) => ownWorkflowOf(step) !== null && workflowsOf(pkg.workflows, ownWorkflowOf(step)!).has(id))) : surelyReached(one, { expect: {}, ...heardIn(one) })
      walkSteps(one, (step) => {
        if (!reached.has(step.id)) return
        steps.add(`${one.id}\n${step.id}`)
        if (step.kind === 'rule') touched.rule.add(step.rule)
        if (step.kind === 'improve' && 'rule' in step.score) touched.rule.add(step.score.rule)
        if (step.kind === 'action') touched.action.add(step.action)
        const agent = agentOfStep(step)
        if (agent !== null) touched.agent.add(agent)
        const started = ownWorkflowOf(step)
        if (started !== null) touched.workflow.add(started)
      })
    }
  }

  const named = ({ id, title }: Named): Named => ({ id, title })
  const all = { rules: 0, rows: 0, actions: Object.keys(pkg.actions).length, agents: Object.keys(pkg.agents).length, workflows: 0, steps: 0 }
  const rules = Object.values(pkg.rules).flatMap((rule) => {
    const own = rowsToTouch(rule)
    all.rules++
    all.rows += own.length
    const left = own.filter(({ places }) => !places.some((place) => rows.has(place))).map(named)
    const isTouched = touched.rule.has(rule.id)
    return isTouched && left.length === 0 ? [] : [{ ...named(rule), isTouched, rows: left }]
  })
  const workflows = Object.values(pkg.workflows).flatMap((workflow) => {
    const left: Untouched['workflows'][number]['steps'] = []
    all.workflows++
    walkSteps(workflow, (step) => {
      all.steps++
      if (!steps.has(`${workflow.id}\n${step.id}`)) left.push({ ...named(step), kind: step.kind })
    })
    const isTouched = touched.workflow.has(workflow.id)
    return isTouched && left.length === 0 ? [] : [{ ...named(workflow), isTouched, steps: left }]
  })
  return {
    rules,
    actions: Object.values(pkg.actions).filter(({ id }) => !touched.action.has(id)).map(named),
    agents: Object.values(pkg.agents).filter(({ id }) => !touched.agent.has(id)).map(named),
    workflows,
    all,
  }
}

const rowIn = (rule: string, variant: string | null, row: string): string => [rule, variant ?? '', row].join('\n')

/**
 * The rows of a table, and of its variants those that are not as in the basis. A row of the basis is touched too where it decides in a variant
 * that says nothing else in it: it is the same row.
 */
function rowsToTouch({ id: rule, table }: Pick<Rule, 'id' | 'table'>): Array<Named & { places: string[] }> {
  if (!table) return []
  const variants = table.variants?.of ?? []
  const isOther = ({ cells = {}, without = [] }: Variant, row: string) => Object.hasOwn(cells, row) || without.includes(row)
  const basis = table.rows.map(({ id, note }) => ({ id, title: note ?? id, places: [rowIn(rule, null, id), ...variants.filter((variant) => !isOther(variant, id)).map((variant) => rowIn(rule, variant.id, id))] }))
  const notes = new Map(table.rows.map(({ id, note }) => [id, note]))
  const others = variants.flatMap(({ id: variant, title, cells = {}, rows: own = [] }) =>
    [...Object.entries(cells).map(([id, { note }]) => ({ id, note: note ?? notes.get(id) })), ...own].map(({ id, note }) => ({ id: `${variant}/${id}`, title: `${title}: ${note ?? id}`, places: [rowIn(rule, variant, id)] })))
  return [...basis, ...others]
}

function stepIds(workflow: Workflow): ReadonlySet<string> {
  const ids = new Set<string>()
  walkSteps(workflow, ({ id }) => void ids.add(id))
  return ids
}

/** The steps that a run of this workflow has begun when it ends as the test expects. `others`: of the steps that each of these takes, one was begun too. */
export function surelyReached(workflow: Pick<Workflow, 'steps' | 'on_failure'>, { expect, answers = [], events = [] }: Pick<PackageTest, 'expect' | 'answers' | 'events'>, others: ReadonlyArray<(step: Step) => boolean> = []): Set<string> {
  const places = placesOf(workflow)
  const reached = new Set<string>()
  for (const [id, before] of stepsBefore(workflow.steps)) if (before.length === 0) reached.add(id)
  /** One of these steps was begun, and nobody knows which: what all of them need. */
  const oneOf = (steps: readonly Step[]) => {
    const [first, ...more] = steps.map(({ id }) => begun(places, id))
    for (const id of first ?? []) if (more.every((one) => one.has(id))) reached.add(id)
  }
  const all = [...places.values()].map(({ step }) => step)
  if (expect.result !== undefined) oneOf(all.filter((step) => step.kind === 'end' && step.result === expect.result))
  for (const { action, times } of expect.actions ?? []) if (times > 0) oneOf(all.filter((step) => step.kind === 'action' && step.action === action))
  for (const { step } of [...answers, ...events]) oneOf(all.filter(({ id }) => id === step))
  for (const isMeant of others) oneOf(all.filter(isMeant))
  if (expect.state === 'done' && !all.some(({ kind }) => kind === 'end')) for (const id of finished(workflow.steps)) reached.add(id)
  return reached
}

interface Place {
  step: Step
  list: readonly Step[]
  /** The step that holds the list, or null at the top. */
  within: Step | null
}

function placesOf({ steps, on_failure }: Pick<Workflow, 'steps' | 'on_failure'>): Map<string, Place> {
  const places = new Map<string, Place>()
  const look = (list: readonly Step[], within: Step | null): void => {
    for (const step of list) {
      places.set(step.id, { step, list, within })
      for (const inside of insideOf(step)) look(inside, step)
    }
  }
  look(steps, null)
  if (on_failure) look(on_failure.steps, null)
  return places
}

const insideOf = (step: Step): Step[][] => [
  ...(step.kind === 'choose' || step.kind === 'parallel' ? step.branches.map((branch) => branch.steps) : []),
  ...(step.kind === 'choose' && step.otherwise ? [step.otherwise.steps] : []),
  ...(step.kind === 'each' || step.kind === 'repeat' ? [step.steps] : []),
  ...(step.kind !== 'end' && typeof step.on_failure === 'object' ? [step.on_failure.steps] : []),
]

/** Everything that was begun when this step begins: itself, what stands before it in its list, and the same for the step around it. */
function begun(places: ReadonlyMap<string, Place>, id: string): Set<string> {
  const result = new Set<string>()
  for (let at = places.get(id); at; at = at.within ? places.get(at.within.id) : undefined) {
    result.add(at.step.id)
    const before = stepsBefore(at.list)
    const open = [...before.get(at.step.id)!]
    const seen = new Set<string>()
    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      if (seen.has(next)) continue
      seen.add(next)
      open.push(...(before.get(next) ?? []))
      const known = places.get(next)
      if (known?.list === at.list) for (const one of finishedStep(known.step)) result.add(one)
    }
  }
  return result
}

const finished = (list: readonly Step[]): string[] => list.flatMap(finishedStep)

/** What was surely begun inside a step that is finished. A step with a condition may have been left out, and one that may fail tells nothing of its inside. */
function finishedStep(step: Step): string[] {
  if (step.kind === 'end') return [step.id]
  if (step.when !== undefined) return []
  if (step.on_failure !== undefined && step.on_failure !== 'stop') return [step.id]
  switch (step.kind) {
    case 'parallel':
      return [step.id, ...step.branches.flatMap((branch) => finished(branch.steps))]
    case 'repeat':
      return [step.id, ...finished(step.steps)]
    case 'choose': {
      // a branch with an end does not come back
      const lists = [...step.branches.map((branch) => branch.steps), step.otherwise?.steps ?? []].filter((list) => !list.some(({ kind }) => kind === 'end')).map(finished)
      return [step.id, ...(lists[0] ?? []).filter((id) => lists.every((list) => list.includes(id)))]
    }
    default:
      return [step.id]
  }
}
