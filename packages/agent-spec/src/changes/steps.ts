/**
 * The steps of a workflow, by their ids. An id is there once in the whole workflow, so a step that went into a branch is "moved", and not
 * deleted in one place and added in another.
 */
import { agentsOfTeam, ownHelpersOf, promptReadsOf } from '../schema/agents.ts'
import type { AgentPackage } from '../schema/package.ts'
import type { PackageTest } from '../schema/tests.ts'
import type { Json } from '../schema/values.ts'
import { agentOfStep, changesBase, listsInside, ownWorkflowOf, stepsBefore, walkSteps, workflowsOf, type Step, type Workflow } from '../schema/workflows.ts'
import { byId, compareFields, note, pairNamed, thing, type At, type Sink } from './compare.ts'
import { holdingSteps, reachOf, type Reach } from './reach.ts'
import type { Weight } from './risk.ts'
import { STEP, type JsonObject } from './table.ts'
import type { Risk, Standing, Thing, ValuePath } from './types.ts'
import { canonical, movedAmong } from './values.ts'

type Agents = AgentPackage['agents']
/** What the two versions say together about each step. */
interface Sides {
  agents: readonly Agents[]
  holding: ReadonlySet<string>
}

/** One list of steps: that of the workflow, of a branch, of a loop, or what is done after a failure. */
interface List {
  /** The same for the same list on both sides. */
  name: string
  steps: readonly Step[]
  in?: Thing
  which?: Standing['list']
}
interface Found {
  step: Step
  path: ValuePath
  index: number
  list: List
  /** The steps and branches around it, from the outside to the inside: `book`, `allowed/yes-book`. */
  around: string[]
}

function find(workflow: Workflow): Map<string, Found> {
  const found = new Map<string, Found>()
  const walk = (list: List, path: ValuePath, around: string[]) => {
    list.steps.forEach((step, index) => {
      found.set(step.id, { step, path: [...path, index], index, list, around })
      const own = thing('step', step.id, step.title)
      for (const { steps, path: under } of listsInside(step)) {
        const [first, place] = under
        const branch = first === 'branches' ? (step as Extract<Step, { kind: 'choose' }>).branches[place as number]! : undefined
        const name = `${step.id}/${branch ? branch.id : String(first)}`
        const which = first === 'otherwise' || first === 'on_failure' ? first : undefined
        walk(
          { name, steps, in: branch ? thing('branch', branch.id, branch.title) : own, ...(which && { which }) },
          [...path, index, ...under],
          branch ? [...around, step.id, name] : [...around, step.id],
        )
      }
    })
  }
  walk({ name: '', steps: workflow.steps }, ['steps'], [])
  if (workflow.on_failure) walk({ name: 'on_failure', steps: workflow.on_failure.steps, which: 'on_failure' }, ['on_failure', 'steps'], [])
  return found
}

/**
 * What steps do to the world, with everything inside them that is not in `except`. What is done after a failure only counts for a step
 * that does nothing itself: a question after a failed booking does not guard the booking. `holding`: the steps that keep others from being done.
 */
function weightOf(steps: readonly Step[], { agents, holding }: Sides, except?: ReadonlyMap<string, unknown>): Weight {
  let all: Weight = 'none'
  for (const step of steps) {
    let own: Weight = 'none'
    if (!except?.has(step.id)) {
      if (step.kind === 'action' || step.kind === 'workflow' || (step.kind === 'keep-in-knowledge' && changesBase(step)) || (agentOfStep(step) !== null && agents.some((side) => mayAct(side, agentOfStep(step)!)))) own = 'does'
      else if (step.kind === 'ask' || step.kind === 'rule' || step.kind === 'protect' || holding.has(step.id)) own = 'guards'
    }
    const inside = listsInside(step)
    for (const { steps, path } of inside) if (path[0] !== 'on_failure') own = together(own, weightOf(steps, { agents, holding }, except))
    if (own === 'none') for (const { steps, path } of inside) if (path[0] === 'on_failure') own = weightOf(steps, { agents, holding }, except)
    all = together(all, own)
  }
  return all
}
/** An agent that only looks can still have a helper that acts, in a package that the check refuses. */
const mayAct = (agents: Agents, id: string): boolean => agentsOfTeam(agents, id).some((one) => agents[one]!.mode === 'act')
const together = (a: Weight, b: Weight): Weight => (a === b || b === 'none' ? a : a === 'none' ? b : 'both')

export function weightOfWorkflow(workflow: Workflow, agents: readonly Agents[]): Weight {
  return weightOf([...workflow.steps, ...(workflow.on_failure?.steps ?? [])], { agents, holding: new Set() })
}
const sidesOf = (workflows: readonly Workflow[], agents: readonly Agents[]): Sides => {
  const acts = (step: Step) => ['does', 'both'].includes(weightOf([step], { agents, holding: new Set() }))
  return { agents, holding: new Set(workflows.flatMap((workflow) => [...holdingSteps(workflow, acts)])) }
}

/**
 * The reads, rules and agents that have to do with an action, as `reads/get-invoice`: a step that acts, decides or feeds one that does uses
 * them, or an agent of such a step, or the check of an action.
 */
export function decidingParts({ agents, actions, workflows }: Pick<AgentPackage, 'agents' | 'actions' | 'workflows'>, started: ReadonlySet<string>): Set<string> {
  const found = new Set(Object.values(actions).map(({ check }) => `reads/${check.read}`))
  const withAgent = (id: string) => {
    if (found.has(`agents/${id}`)) return
    found.add(`agents/${id}`)
    const { tools = [], team, prompts } = agents[id] ?? {}
    for (const tool of [...tools, ...(team?.tools ?? []), ...promptReadsOf({ prompts })]) found.add(tool.replace(/^(read|rule):/, '$1s/'))
    ownHelpersOf({ team }).forEach(withAgent)
  }
  for (const workflow of Object.values(workflows)) {
    const sides = sidesOf([workflow], [agents])
    const { matters } = reachOf(workflow, (step) => weightOf([step], sides), started.has(workflow.id))
    walkSteps(workflow, (step) => {
      if (!matters.has(step.id)) return
      const agent = agentOfStep(step)
      if (agent !== null) withAgent(agent)
      // the judges only choose between what the agent has written, and a rule that scores it stands there as a rule
      if (step.kind === 'improve' && 'rule' in step.score) found.add(`rules/${step.score.rule}`)
      if (step.kind === 'read') found.add(`reads/${step.read}`)
      else if (step.kind === 'rule') found.add(`rules/${step.rule}`)
    })
  }
  return found
}

/**
 * The steps of a workflow whose result an action uses, or what decides about one, also through others (MDL-3). What an agent does with its own
 * actions does not count here: that is no result of its step.
 */
export function decidingSteps({ agents, workflows }: Pick<AgentPackage, 'agents' | 'workflows'>, workflow: Workflow): ReadonlySet<string> {
  const sides = sidesOf([workflow], [agents])
  const isUsed = Object.values(workflows).some((other) => startedBy(other).includes(workflow.id))
  return reachOf(workflow, (step) => weightOf([step], sides), isUsed).feeds
}

/** The workflows that this one starts. */
export function startedBy(workflow: Workflow): string[] {
  const ids: string[] = []
  walkSteps(workflow, (step) => {
    const started = ownWorkflowOf(step)
    if (started !== null) ids.push(started)
  })
  return ids
}

/** `names`: the older workflow with the ids that its steps have now. `isUsed`: another workflow gets its output. */
export function compareSteps(out: Sink, at: At, names: RenamedSteps, after: Workflow, agents: readonly Agents[], isUsed: boolean): void {
  const before = names.workflow
  const sides = sidesOf([before, after], agents)
  const reach = [before, after].map((workflow) => reachOf(workflow, (step) => weightOf([step], sides), isUsed))
  const reaches = (how: keyof Reach, id: string) => reach.some((side) => side[how].has(id))
  const [was, is] = [find(before), find(after)]
  /** Of the two sides of a step that both have. */
  const weights = new Map([...is].flatMap(([id, { step }]) => (was.has(id) ? [[id, together(weightOf([was.get(id)!.step], sides), weightOf([step], sides))] as const] : [])))

  for (const [side, other, kind] of [[was, is, 'removed'], [is, was, 'added']] as const) {
    const branches = new Set([...other.values()].flatMap(({ step }) => ('branches' in step ? step.branches.map((branch) => `${step.id}/${branch.id}`) : [])))
    for (const [id, { step, path, around }] of side) {
      if (other.has(id)) continue
      // a step inside a new step, or in a new branch, is a part of it
      if (around.some((outer) => (outer.includes('/') ? !branches.has(outer) : !other.has(outer)))) continue
      const weight = weightOf([step], sides, other)
      const gives: Risk = weight === 'none' ? 'neutral' : weight === 'both' ? 'unclear' : (weight === 'does') === (kind === 'added') ? 'riskier' : 'safer'
      const [whole, isNew] = [step as unknown as Json, kind === 'added']
      const here = { ...at, inside: [...at.inside, thing('step', id, step.title)], ...(isNew ? { after: [...at.after, ...path] } : { before: [...at.before, ...path] }) }
      note(out, here, 'step', kind, gives, isNew ? undefined : whole, isNew ? whole : undefined)
    }
  }

  const former = new Map([...names.steps].map(([from, to]) => [to, from]))
  const moves = movesWithin(was, is, weights)
  for (const [id, now] of is) {
    const old = was.get(id)
    if (!old) continue
    const weight = weights.get(id)!
    const here: At = {
      ...at,
      inside: [...at.inside, thing('step', id, now.step.title)],
      before: [...at.before, ...old.path],
      after: [...at.after, ...now.path],
      around: { ...at.around, weight, feeds: reaches('feeds', id), matters: reaches('matters', id) },
      weigh: (b, a) => weightOfBranch(b, a, weight, sides, was, is),
    }
    const formerId = former.get(id)
    if (formerId !== undefined) note(out, here, 'step', 'renamed', 'neutral', formerId, id)
    names.branches.filter(({ step }) => step === id).forEach((branch) => {
      const place = (step: Step, of: string) => ('branches' in step ? step.branches.findIndex((one) => one.id === of) : -1)
      const [b, a] = [place(old.step, branch.after), place(now.step, branch.after)]
      const inside = [...here.inside, thing('branch', branch.after, 'branches' in now.step ? now.step.branches[a]!.title : undefined)]
      note(out, { ...here, inside, before: [...here.before, 'branches', b], after: [...here.after, 'branches', a] }, 'branch', 'renamed', 'neutral', branch.before, branch.after)
    })
    const elsewhere = old.list.name !== now.list.name
    if (elsewhere || moves.has(id)) note(out, here, 'step', 'moved', elsewhere ? (weight === 'none' ? 'neutral' : 'unclear') : moves.get(id)!, standing(old), standing(now))
    if (!elsewhere) compareAfter(out, here, old, now)
    compareFields(out, here, STEP, old.step as unknown as JsonObject, now.step as unknown as JsonObject)
  }
}

function weightOfBranch(before: JsonObject | undefined, after: JsonObject | undefined, whole: Weight, sides: Sides, was: ReadonlyMap<string, unknown>, is: ReadonlyMap<string, unknown>): Weight {
  const of = (branch: JsonObject | undefined, other?: ReadonlyMap<string, unknown>) => (branch ? weightOf(branch.steps as unknown as Step[], sides, other) : 'none')
  if (!before) return of(after, was)
  if (!after) return of(before, is)
  const own = together(of(before), of(after))
  // who does not go into this branch goes into another one
  return own === 'none' && whole !== 'none' ? 'both' : own
}

function standing({ list, index }: Found): Json {
  const behind = list.steps[index - 1]
  return { ...(list.in && { in: list.in }), ...(list.which && { list: list.which }), ...(behind && { behind: thing('step', behind.id, behind.title) }) } as unknown as Json
}

/** The steps that stand in another order in the same list, each with its risk. */
function movesWithin(was: ReadonlyMap<string, Found>, is: ReadonlyMap<string, Found>, weights: ReadonlyMap<string, Weight>): Map<string, Risk> {
  const moves = new Map<string, Risk>()
  const lists = new Map([...was.values()].map(({ list }) => [list.name, list]))
  for (const now of new Set([...is.values()].map(({ list }) => list))) {
    const old = lists.get(now.name)
    if (!old) continue
    const [b, a] = [old.steps.map(({ id }) => id), now.steps.map(({ id }) => id)]
    const places = [new Map(b.map((id, index) => [id, index])), new Map(a.map((id, index) => [id, index]))] as const
    const both = a.filter((id) => places[0].has(id))
    for (const id of movedAmong(b, a)) {
      if (!orderMatters(old.steps, places[0].get(id)!) && !orderMatters(now.steps, places[1].get(id)!)) continue
      // an action that passes a question or a rule is another thing than two reads that change their order
      const passes = both.some((other) => {
        const turned = places[0].get(id)! < places[0].get(other)! !== places[1].get(id)! < places[1].get(other)!
        return turned && other !== id && meet(weights.get(id)!, weights.get(other)!)
      })
      moves.set(id, passes ? 'unclear' : 'neutral')
    }
  }
  return moves
}
const meet = (a: Weight, b: Weight): boolean => a !== 'none' && b !== 'none' && (a !== 'guards' || b !== 'guards')
/** False when neither this step nor the one behind it begins "after the one that stands before it". */
const orderMatters = (list: readonly Step[], index: number): boolean => list[index]!.after === undefined || (list[index + 1] !== undefined && list[index + 1]!.after === undefined)

/** What has to be finished before the step, when one side says it with `after`. The order of the file alone is a matter of `moved`. */
function compareAfter(out: Sink, at: At, old: Found, now: Found): void {
  if (old.step.after === undefined && now.step.after === undefined) return
  const [b, a] = [stepsBefore(old.list.steps).get(old.step.id)!, stepsBefore(now.list.steps).get(now.step.id)!]
  // two lists of 200 names, at each of 200 steps
  const [had, has] = [new Set(b), new Set(a)]
  const [grown, shrunk] = [b.every((id) => has.has(id)), a.every((id) => had.has(id))]
  if (grown && shrunk) return
  const { weight } = at.around
  // an action that waits for more steps waits for more checks
  const risk: Risk = weight === 'none' || weight === 'guards' ? 'neutral' : weight === 'both' || (!grown && !shrunk) ? 'unclear' : grown ? 'safer' : 'riskier'
  note(out, { ...at, before: [...at.before, 'after'], after: [...at.after, 'after'] }, 'step.after', 'changed', risk, [...b], [...a])
}

// --- Other names ------------------------------------------------------------------------------------------------------------------------

export interface RenamedSteps {
  /** The older workflow with the new ids. */
  workflow: Workflow
  /** From the old id to the new one. */
  steps: Map<string, string>
  branches: { step: string; before: string; after: string }[]
}
/** For each workflow with its new id, the steps that have another one. */
export type StepIds = Map<string, ReadonlyMap<string, string>>

/**
 * A test whose answers and events name the steps by their new ids, unless `later` still names an old one, or the new one was named before. They can
 * be for a step of a workflow that the one of the test starts.
 */
export function withStepIds(test: PackageTest, all: StepIds, workflows: Readonly<Record<string, Workflow>>, later?: PackageTest): PackageTest {
  if (test.workflow === undefined || (!test.answers && !test.events) || all.size === 0) return test
  const ids = new Map([...workflowsOf(workflows, test.workflow).keys()].reverse().flatMap((id) => [...(all.get(id) ?? [])]))
  if (ids.size === 0) return test
  const names = (one: PackageTest | undefined) => new Set([...(one?.answers ?? []), ...(one?.events ?? [])].map(({ step }) => step))
  const [had, has] = [names(test), names(later)]
  const newId = (step: string) => (ids.has(step) && !has.has(step) && !had.has(ids.get(step)!) ? ids.get(step)! : step)
  const withNew = <T extends { step: string }>(one: T): T => ({ ...one, step: newId(one.step) })
  return { ...test, ...(test.answers && { answers: test.answers.map(withNew) }), ...(test.events && { events: test.events.map(withNew) }) }
}

/** The steps and branches of `before` that only have another id in `after`. */
export function renamedSteps(before: Workflow, after: Workflow): RenamedSteps {
  const steps = new Map<string, string>()
  const branches: { step: string; before: string; after: string }[] = []
  let workflow = before
  const is = stepsOf(after)
  const says = (step: Step) => canonical(step as unknown as Json, 'id')
  const texts = new Map([...is.values()].map((step) => [step, says(step)]))
  for (;;) {
    const was = stepsOf(workflow)
    const waiting = new Map<string, Step[]>()
    for (const [step, text] of texts) if (!was.has(step.id)) waiting.set(text, [...(waiting.get(text) ?? []), step])
    const round = waiting.size === 0 ? new Map<string, string>() : pairInTurn([...was.values()].filter(({ id }) => !is.has(id)), (step, known) => {
      const text = says(known.size === 0 ? step : mapSteps({ ...workflow, steps: [inNewWords(step, known)] }, (one) => withNewId(one, known, known)).steps[0]!)
      return waiting.get(text)?.shift()?.id
    })
    let found = false
    if (round.size > 0) {
      workflow = withNewIds(workflow, round, after)
      for (const [b, a] of round) steps.set(b, a)
      found = true
    }
    for (const step of stepsOf(workflow).values()) {
      const now = is.get(step.id)
      if (!('branches' in step) || !now || !('branches' in now)) continue
      const { renamed } = pairNamed(byId(step.branches as unknown as Json[]), byId(now.branches as unknown as Json[]))
      if (renamed.length === 0) continue
      for (const [b, a] of renamed) branches.push({ step: step.id, before: b.id, after: a.id })
      const ids = new Map(renamed.map(([b, a]) => [b.id, a.id]))
      const swap = (branch: { id: string }) => ({ ...branch, id: ids.get(branch.id) ?? branch.id })
      workflow = mapSteps(workflow, (one) => (one.id === step.id && 'branches' in one ? ({ ...one, branches: one.branches.map(swap) } as Step) : one))
      found = true
    }
    if (!found) return { workflow, steps, branches }
  }
}

/**
 * Asks for each step that is gone which new one says the same, and gives the ids of those that are found. A step that names another one with
 * a new id only says the same when that one has its new id, so each is asked once, as soon as all that it names are found, and the rest at
 * the end. In the order of the file, because two steps can say the same.
 */
function pairInTurn(gone: readonly Step[], newIdOf: (step: Step, known: ReadonlyMap<string, string>) => string | undefined): Map<string, string> {
  const known = new Map<string, string>()
  const ids = new Set(gone.map(({ id }) => id))
  const open = gone.map((step) => ({ step, names: namesIn(step).filter((id) => ids.has(id)), isAsked: false }))
  const ask = (one: (typeof open)[number]): boolean => {
    one.isAsked = true
    const id = newIdOf(one.step, known)
    if (id !== undefined) known.set(one.step.id, id)
    return id !== undefined
  }
  for (let isMore = true; isMore; ) {
    isMore = false
    for (const one of open) if (!one.isAsked && one.names.every((id) => known.has(id)) && ask(one)) isMore = true
  }
  for (const one of open) if (!one.isAsked) ask(one)
  return known
}

/** The other steps that a step names or holds. */
function namesIn(step: Step): string[] {
  const names = new Set([...JSON.stringify(step).matchAll(REFERENCE)].map((match) => match[1]!))
  walkSteps({ steps: [step] }, ({ id, after }) => {
    names.add(id)
    after?.forEach((one) => names.add(one))
  })
  names.delete(step.id)
  return [...names]
}

function stepsOf(workflow: Workflow): Map<string, Step> {
  const steps = new Map<string, Step>()
  walkSteps(workflow, (step) => steps.set(step.id, step))
  return steps
}

/** A workflow in which each step went through `change`, those inside others first. */
function mapSteps(workflow: Workflow, change: (step: Step) => Step): Workflow {
  const list = (steps: Step[]): Step[] => steps.map(one)
  const one = (step: Step): Step => {
    const copy = { ...step } as Record<string, unknown> & Step
    if ('branches' in step) Object.assign(copy, { branches: step.branches.map((branch) => ({ ...branch, steps: list(branch.steps) })) })
    if (step.kind === 'choose' && step.otherwise) Object.assign(copy, { otherwise: { ...step.otherwise, steps: list(step.otherwise.steps) } })
    if (step.kind === 'each' || step.kind === 'repeat') Object.assign(copy, { steps: list(step.steps) })
    if (step.kind !== 'end' && typeof step.on_failure === 'object') Object.assign(copy, { on_failure: { ...step.on_failure, steps: list(step.on_failure.steps) } })
    return change(copy)
  }
  return { ...workflow, steps: list(workflow.steps), ...(workflow.on_failure && { on_failure: { ...workflow.on_failure, steps: list(workflow.on_failure.steps) } }) }
}

const REFERENCE = /\$\{steps\.([a-z0-9][a-z0-9-]*)(?=[.}])/g

/** The ids that conditions, inputs and `after` name. */
function namedSteps(workflow: Workflow): Set<string> {
  const names = new Set([...JSON.stringify(workflow).matchAll(REFERENCE)].map((match) => match[1]!))
  for (const { after } of stepsOf(workflow).values()) after?.forEach((id) => names.add(id))
  return names
}

/** Every text with the new ids in its references. */
function inNewWords<T>(value: T, ids: ReadonlyMap<string, string>): T {
  const texts = (inner: unknown): unknown => {
    if (typeof inner === 'string') return inner.includes('${steps.') ? inner.replace(REFERENCE, (all, id: string) => (ids.has(id) ? `\${steps.${ids.get(id)}` : all)) : inner
    if (Array.isArray(inner)) return inner.map(texts)
    if (inner === null || typeof inner !== 'object') return inner
    return Object.fromEntries(Object.entries(inner).map(([name, one]) => [name, texts(one)]))
  }
  return texts(value) as T
}
const withNewId = (step: Step, own: ReadonlyMap<string, string>, named: ReadonlyMap<string, string>): Step => ({
  ...step,
  id: own.get(step.id) ?? step.id,
  ...(step.after && { after: step.after.map((id) => named.get(id) ?? id) }),
})

/** The workflow with other ids for some steps, also where they are named: unless `later` still names an old one, or the new one was named before. */
function withNewIds(workflow: Workflow, all: ReadonlyMap<string, string>, later: Workflow): Workflow {
  const [had, has] = [namedSteps(workflow), namedSteps(later)]
  const ids = new Map([...all].filter(([from, to]) => !has.has(from) && !had.has(to)))
  return mapSteps(inNewWords(workflow, ids), (step) => withNewId(step, all, ids))
}

