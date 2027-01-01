/**
 * A workflow of a release, ready to run: every expression is checked once, and found by its step. Nothing here is kept over a restart,
 * because it follows from the release alone.
 */
import { decidingSteps } from '@nexgile/agent-spec/changes'
import { chatAgentOf } from '@nexgile/agent-spec/chats'
import { orderOfResults } from '@nexgile/agent-spec/data-step'
import { type CheckedExpression, type ExprField, type ExprType, isOfRunPerson } from '@nexgile/agent-spec/expr'
import { judgeOf } from '@nexgile/agent-spec/judges'
import type { CheckedPlace } from '@nexgile/agent-spec/places'
import { checkPlace, outputsOfSteps, placesOfWorkflow } from '@nexgile/agent-spec/places'
import { type AgentPackage, agentOfStep, changesBase, durationMs, type ImproveStep, listsInside, ownWorkflowOf, type Step, type Workflow, walkSteps, workflowsOf } from '@nexgile/agent-spec/schema'
import { type CheckedRule, checkRule } from '@nexgile/agent-spec/tables'
import { agentProblem } from '../agent-step/from-package.ts'
import { type Order, orderOf, orderProblem } from './next.ts'
import { CannotRun } from './problems.ts'
import { listsSeenFrom, stepsInside } from './work.ts'

type Path = ReadonlyArray<string | number>
const keyOf = (path: Path): string => path.join('.')

/** An expression, a text or a value, and what it takes from other steps. */
export type Part<Form extends CheckedPlace['form'] = CheckedPlace['form']> = Omit<Extract<CheckedPlace, { form: Form }>, 'form'> & {
  /** The steps whose results it reads. */
  steps: readonly string[]
  /** Whether it reads the item of the `each` around it. */
  item: boolean
  /** Whether it reads the input of the run. */
  input: boolean
  /** Whether it reads what earlier runs have kept. */
  kept: boolean
  /** Whether it reads who the person of the run is. */
  person: boolean
}

const speaksOfPerson = (written: unknown): boolean => /\brun\.person\b/.test(JSON.stringify(written) ?? '')
/** Also a helper of it, and theirs: with one of its rules, or with what fills one of its templates or a file for a program. */
function agentNamesPerson(pkg: AgentPackage, id: string | null | undefined, seen = new Set<string>()): boolean {
  const agent = id === null || id === undefined || seen.has(id) || !Object.hasOwn(pkg.agents, id) ? null : pkg.agents[id]!
  if (!agent) return false
  seen.add(id!)
  const rules = agent.tools.flatMap((tool) => (tool.startsWith('rule:') ? [pkg.rules[tool.slice('rule:'.length)]] : []))
  return speaksOfPerson([rules, agent.write_files?.templates ?? [], agent.write_files?.data ?? []]) || (agent.team?.helpers ?? []).some((helper) => helper.package === undefined && agentNamesPerson(pkg, helper.agent, seen))
}

export class CheckedWorkflow {
  readonly deadlineMs: number
  /** What gives a case of this workflow its key. */
  readonly caseKey: CheckedExpression | undefined
  private readonly parts = new Map<string, Part & { form: CheckedPlace['form'] }>()
  private readonly paths = new Map<Step, string>()
  private readonly orders = new Map<readonly Step[], Order>()
  private readonly rules = new Map<string, CheckedRule>()
  private readonly answered = new Set<Step>()
  private byId: Map<string, Step> | null = null
  private deciding: ReadonlySet<string> | null = null
  private given: ReadonlyMap<string, ExprField> | null = null
  /** The names of the kept values that the run has to know from its beginning. */
  readonly keptNames: ReadonlySet<string>
  /** Whether the run has to know who its person is: a step, a rule or a template says something of them. What only the calls of systems say, the gateway looks up. */
  readonly namesPerson: boolean

  constructor(
    readonly pkg: AgentPackage,
    readonly workflow: Workflow,
  ) {
    const file = `workflows/${workflow.id}.yaml`
    /** The steps `data` by their places: their results use each other through the output of their own step. */
    const calculating = new Map<string, string>()
    this.deadlineMs = lengthOf(workflow.deadline)
    this.order(workflow.steps, file)
    if (workflow.on_failure) this.order(workflow.on_failure.steps, file)
    walkSteps(workflow, (step, path) => {
      if (this.paths.has(step)) throw new CannotRun(`${file}: the step "${step.id}" stands at two places.`)
      this.paths.set(step, keyOf(path))
      this.named(step, `${file}, ${keyOf(path)}`)
      if (step.kind === 'data') calculating.set(keyOf(path), step.id)
      const isAnswered = this.answered.has(step) || (step.kind !== 'end' && step.on_failure !== undefined && step.on_failure !== 'stop')
      if (isAnswered) this.answered.add(step)
      // a failure in what a step does after its own is the failure of that step
      for (const { steps } of listsInside(step)) {
        this.order(steps, file)
        if (isAnswered && !isOnFailure(step, steps)) for (const one of steps) this.answered.add(one)
      }
    })
    const keptNames = new Set<string>()
    const isTalk = chatAgentOf(workflow.id) !== null
    for (const place of placesOfWorkflow(workflow, pkg)) {
      // What starts a run is none of its steps
      if (place.path[0] === 'triggers') continue
      // and nobody gives an agent an input who talks with it
      if (isTalk && place.path.at(-1) === 'with') continue
      const { checked, errors, references } = checkPlace(place)
      if (place.path[0] === 'case') {
        if (checked?.form === 'expression') this.caseKey = checked.checked
        continue
      }
      if (!checked) throw new CannotRun(`${file}, ${keyOf(place.path)}: ${errors[0]?.message ?? 'this cannot be read'}`)
      const own = place.path.includes('results') ? calculating.get(keyOf(place.path.slice(0, place.path.indexOf('results')))) : undefined
      const steps = references.flatMap(({ reference }) => (reference.root === 'steps' && reference.step !== own ? [reference.step] : []))
      const names = references.flatMap(({ reference }) => (reference.root === 'kept' ? [reference.name] : []))
      for (const name of names) keptNames.add(name)
      this.parts.set(keyOf(place.path), { ...checked, kept: names.length > 0, person: references.some(({ reference }) => reference.root === 'run' && isOfRunPerson(reference.field)), steps: [...new Set(steps)], item: references.some(({ reference }) => reference.root === 'item'), input: references.some(({ reference }) => reference.root === 'input') })
    }
    this.keptNames = keptNames
    this.namesPerson = [...this.parts.values()].some(({ person }) => person) || [...this.rules.keys()].some((id) => speaksOfPerson(pkg.rules[id])) || [...this.paths.keys()].some((step) => agentNamesPerson(pkg, agentOfStep(step)))
  }

  /** The part of a step, such as its `with`; null when the file has none there. */
  partOf<Form extends CheckedPlace['form']>(form: Form, step: Step, ...path: Path): Part<Form> | null {
    return this.part(form, [this.paths.get(step)!, ...path])
  }

  /** The key of a value that is kept, from the input of the run. */
  keyOfKept(name: string): Part<'expression'> | null {
    return this.part('expression', ['kept', name, 'key'])
  }

  /** What the workflow gives, or null. */
  output(): Part<'value'> | null {
    return this.part('value', ['output'])
  }

  orderIn(list: readonly Step[]): Order {
    return this.orders.get(list)!
  }

  /** The step with this id, wherever it stands. */
  stepOf(id: string): Step | null {
    this.byId ??= new Map([...this.paths.keys()].map(step => [step.id, step]))
    return this.byId.get(id) ?? null
  }

  /** The type of what a step gives. It says which values in there were opened with a key. */
  outputType(id: string): ExprType {
    this.given ??= outputsOfSteps(this.workflow, this.pkg)
    return this.given.get(id)?.type ?? { kind: 'unknown' }
  }

  /** An action uses what this step gives, or what decides about one does. */
  isDeciding(id: string): boolean {
    this.deciding ??= decidingSteps(this.pkg, this.workflow)
    return this.deciding.has(id)
  }

  /** The steps of the workflow itself that do not have to wait for this one, and are not it. Null: it is none of them. */
  notAfter(id: string): Step[] | null {
    const { steps } = this.workflow
    const order = this.orderIn(steps)
    if (!order.has(id)) return null
    const after = new Set([id])
    for (let size = -1; size < after.size; ) {
      size = after.size
      for (const [other, before] of order) if (before.some(one => after.has(one))) after.add(other)
    }
    return steps.filter(step => !after.has(step.id))
  }

  /** The steps of the workflow itself that this one waits for, also through others. */
  allBefore(id: string): Set<string> {
    const order = this.orderIn(this.workflow.steps)
    const before = new Set(order.get(id))
    // what is added while it goes through them is gone through too
    for (const one of before) for (const other of order.get(one)!) before.add(other)
    return before
  }

  /**
   * When these steps of a list are done `first`, all that may have to be done with them (`again`): each one that takes something from one of
   * them, and each one around them. Whoever takes something from inside another step takes it from that step too, because it may go another way
   * then. `unsure` are the steps under a condition that is decided anew, and those that come after a step in which the run may stop this time:
   * they may not be done at all.
   *
   * The list counts with those inside it that others can see. The steps of an `on_failure` count when their step has failed.
   */
  again(list: readonly Step[], first: ReadonlySet<string>, hasFailed: (id: string) => boolean): { again: Set<string>; unsure: Set<string> } {
    const all: Array<{ id: string; takes: readonly string[]; inside: readonly string[] }> = []
    const holders = new Map<string, readonly string[]>()
    const walk = (steps: readonly Step[], around: readonly string[]): string[] =>
      steps.flatMap(step => {
        holders.set(step.id, around)
        const lists = listsSeenFrom(step).filter(inside => hasFailed(step.id) || !isOnFailure(step, inside))
        const inside = lists.flatMap(one => walk(one, [...around, step.id]))
        all.push({ id: step.id, takes: this.ownParts(step).flatMap(({ steps: others }) => others), inside })
        return [step.id, ...inside]
      })
    walk(list, [])
    const again = new Set(first)
    const isAnother = (id: string, other: string): boolean => again.has(other) || holders.get(other)?.some(holder => holder !== id && !holders.get(id)!.includes(holder) && again.has(holder)) === true
    for (let size = -1; size < again.size; ) {
      size = again.size
      for (const { id, takes, inside } of all) if (inside.some(one => again.has(one)) || takes.some(other => isAnother(id, other))) again.add(id)
    }
    return { again, unsure: new Set([...all.flatMap(({ id, takes, inside }) => (takes.some(other => isAnother(id, other)) ? inside : [])), ...this.afterStops(list, again)]) }
  }

  /** The steps of a list and of those inside it that are done only when the run does not stop in one of these. */
  private afterStops(list: readonly Step[], these: ReadonlySet<string>): string[] {
    const order = this.orderIn(list)
    const stops = new Set(list.flatMap(step => ([step, ...stepsInside(step)].some(one => these.has(one.id) && this.canStop(one)) ? [step.id] : [])))
    const after = new Set<string>()
    for (let size = -1; size < after.size; ) {
      size = after.size
      for (const [id, before] of order) if (before.some(one => stops.has(one) || after.has(one))) after.add(id)
    }
    return list.flatMap(step => (after.has(step.id) ? [step.id, ...stepsInside(step).map(({ id }) => id)] : listsSeenFrom(step).flatMap(inside => this.afterStops(inside, these))))
  }

  /** The parts of a step without those of the steps inside it that others can see. A loop has the parts of its steps too. */
  ownParts(step: Step): Array<Part & { form: CheckedPlace['form'] }> {
    const path = `${this.paths.get(step)!}.`
    const others = listsSeenFrom(step).flatMap(inside => inside.map(one => `${this.paths.get(one)!}.`))
    return [...this.parts].flatMap(([place, part]) => (place.startsWith(path) && !others.some(other => place.startsWith(other)) ? [part] : []))
  }

  /**
   * Whether the package says what happens when this step fails: by an `on_failure` of its own, or of a step around it. What the workflow does
   * after a failure (its own `on_failure`) is no such thing, because the run has failed then, and nor is "stop", which is the usual.
   */
  answersFailureOf(step: Step): boolean {
    return this.answered.has(step)
  }

  /** Whether this step by itself changes something outside, or what the next run finds. An agent that may act counts. */
  acts(step: Step): boolean {
    return step.kind === 'action' || (step.kind === 'remember' && step.look === undefined) || (step.kind === 'keep-in-knowledge' && changesBase(step)) || (agentOfStep(step) !== null && this.pkg.agents[agentOfStep(step)!]!.mode === 'act') || (step.kind === 'workflow' && (step.package === undefined ? this.canAct(step.workflow) : step.expects.changes === true))
  }

  /** Whether a run of this workflow can change something outside, or what the next run finds. */
  canAct(id: string): boolean {
    let can = false
    for (const workflow of workflowsOf(this.pkg.workflows, id).values()) {
      // the workflows of this package that it starts are among these
      walkSteps(workflow, step => {
        can ||= ownWorkflowOf(step) === null && this.acts(step)
      })
    }
    return can
  }

  /**
   * Whether the run may stop in this step, for good or for a time, so that all that comes after it is done, and done now, only because it did
   * not: at an `end` or a `wait`, or because the step fails by itself when no branch fits, when a loop does not reach its `until`, or when a
   * run of its own does so.
   */
  canStop(step: Step): boolean {
    return hasStop(step) || this.canFail(step)
  }

  /** Whether it may stop in what is done when this step fails. */
  canStopOnFailure(step: Step): boolean {
    return step.kind !== 'end' && typeof step.on_failure === 'object' && step.on_failure.steps.some(one => this.canStop(one))
  }

  /** `seen`: the workflows that were looked at. Many steps can start the same one, and it says the same each time. */
  private canFail(step: Step, seen: Set<string> = new Set()): boolean {
    if (step.kind === 'end' || step.on_failure === 'continue') return false
    // the first failure counts when these steps fail too
    if (typeof step.on_failure === 'object' && step.on_failure.then === 'continue') return step.on_failure.steps.some(one => this.canFail(one, seen))
    if (step.kind === 'repeat' || (step.kind === 'choose' && !step.otherwise)) return true
    if (step.kind === 'workflow') {
      // what another package does, only that one knows
      if (step.package !== undefined) return true
      if (seen.has(step.workflow)) return false
      seen.add(step.workflow)
      return this.pkg.workflows[step.workflow]!.steps.some(one => hasStop(one, 'failed') || this.canFail(one, seen))
    }
    return listsInside(step).some(inside => inside.steps.some(one => this.canFail(one, seen)))
  }

  rule(id: string): CheckedRule {
    let rule = this.rules.get(id)
    if (!rule) {
      const written = Object.hasOwn(this.pkg.rules, id) ? this.pkg.rules[id] : undefined
      const checked = written && checkRule(written).checked
      if (!checked) throw new CannotRun(`rules/${id}.yaml: ${written ? 'this rule has mistakes' : 'there is no such rule'}.`)
      this.rules.set(id, (rule = checked))
    }
    return rule
  }

  /** What a step names has to be in the release: a run must not find out in the middle that its rule is missing. */
  private named(step: Step, place: string): void {
    const missing = (what: string, all: Record<string, unknown>, id: string) => {
      if (!Object.hasOwn(all, id)) throw new CannotRun(`${place}: the release has no ${what} "${id}".`)
    }
    if (step.kind === 'read') missing('read', this.pkg.reads, step.read)
    else if (step.kind === 'action') missing('action', this.pkg.actions, step.action)
    else if (agentOfStep(step) !== null) {
      const agent = agentOfStep(step)!
      missing('agent', this.pkg.agents, agent)
      const problem = agentProblem(this.pkg, agent)
      if (problem) throw new CannotRun(`${place}: ${problem}`)
      if (step.kind === 'improve') this.scored(step, place)
    }
    else if (step.kind === 'classify' || step.kind === 'rank') missing('model', this.pkg.models?.models ?? {}, step.model)
    else if (step.kind === 'workflow') {
      // a flow of another package is looked for when the run begins
      if (step.package === undefined) missing('workflow', this.pkg.workflows, step.workflow)
    }
    else if (step.kind === 'rule') this.rule(step.rule)
    else if (step.kind === 'script') missing('script', this.pkg[step.language], step.script)
    else if (step.kind === 'write-file' && step.template !== undefined) missing('template', this.pkg.templates, step.template)
    else if (step.kind === 'remember') missing('value that is kept', this.workflow.kept ?? {}, step.name)
    else if (step.kind === 'keep-in-knowledge') missing('connection', this.pkg.connections?.connections ?? {}, step.connection)
    else if (step.kind === 'data') {
      const { circle } = orderOfResults(step)
      if (circle) throw new CannotRun(`${place}: the results ${circle.map(name => `"${name}"`).join(' → ')} need each other.`)
    }
  }

  /** Nothing is paid for an answer that nobody can score. */
  private scored({ score }: ImproveStep, place: string): void {
    if ('rule' in score) {
      if (this.rule(score.rule).way.by === 'person') throw new CannotRun(`${place}: a person decides the rule "${score.rule}", and nobody can ask a person for each answer.`)
      return
    }
    for (const id of score.judges) {
      if (!Object.hasOwn(this.pkg.judges, id) || !judgeOf(this.pkg.judges[id]!)) throw new CannotRun(`${place}: the release has no judge "${id}" that this program knows.`)
    }
  }

  private part<Form extends CheckedPlace['form']>(form: Form, path: Path): Part<Form> | null {
    const part = this.parts.get(keyOf(path))
    return part?.form === form ? (part as unknown as Part<Form>) : null
  }

  private order(list: readonly Step[], file: string): void {
    const problem = orderProblem(list)
    if (problem) throw new CannotRun(`${file}: ${problem}`)
    this.orders.set(list, orderOf(list))
  }
}

const checked = new WeakMap<AgentPackage, Map<string, CheckedWorkflow>>()

/** Throws `CannotRun` when the release has no such workflow, or when a part of it cannot be read. */
export function checkedWorkflow(pkg: AgentPackage, id: string): CheckedWorkflow {
  let all = checked.get(pkg)
  if (!all) checked.set(pkg, (all = new Map()))
  let found = all.get(id)
  if (!found) {
    const workflow = Object.hasOwn(pkg.workflows, id) ? pkg.workflows[id] : undefined
    if (!workflow) throw new CannotRun(`The release has no workflow "${id}".`)
    all.set(id, (found = new CheckedWorkflow(pkg, workflow)))
  }
  return found
}

/** Whether a step `end` stands here or inside. `state`: only one that ends the run like this. */
export const hasStop = (step: Step, state?: 'failed'): boolean =>
  step.kind === 'wait' || (step.kind === 'end' ? state === undefined || step.state === state : listsInside(step).some(({ steps }) => steps.some(one => hasStop(one, state))))

const isOnFailure = (step: Step, list: readonly Step[]): boolean => step.kind !== 'end' && typeof step.on_failure === 'object' && step.on_failure.steps === list

/** A duration of a package in milliseconds. */
export function lengthOf(duration: string): number {
  const ms = durationMs(duration)
  if (ms === null) throw new CannotRun(`"${duration}" is no duration.`)
  return ms
}
