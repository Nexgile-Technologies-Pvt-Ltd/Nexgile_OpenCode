/**
 * The safety codes: what may change something in a business system, and whether everything is written that has to be decided before it does.
 * docs/agents/checks.md explains each of them.
 */
import { isOfRunPerson } from '../expr/index.ts'
import type { PlaceCheck, Place } from '../places/index.ts'
import { filePath, finishedBefore, listsInside, ownWorkflowOf, personFieldsOf, promptReadsOf, stepsBefore, toolOf, type Agent, type AskStep, type ComputerStep, type EntryState, type PlanStep, type ProblemPath, type Step, type StepPath, type WorkbenchStep, type Workflow } from '../schema/index.ts'
import { listed, type Add } from './finding.ts'
import type { Known } from './known.ts'
import { eachList } from './order.ts'

/** One action that a step may do. */
interface Change {
  action: string
  object: string
  /** The agent that decides whether it does it. Without one, the step always does it. */
  agent?: string
}

export class Writes {
  private readonly ofSteps = new Map<Step, readonly Change[]>()
  private readonly ofWorkflows = new Map<string, readonly Change[]>()

  private readonly known: Known
  private readonly add: Add

  constructor(known: Known, add: Add) {
    this.known = known
    this.add = add
  }

  check(): void {
    for (const agent of Object.values(this.known.pkg.agents)) this.reader(agent)
    for (const workflow of Object.values(this.known.pkg.workflows)) {
      this.failurePaths(workflow)
      this.sideBySide(workflow)
      this.finalNotLast(workflow)
    }
    this.notApproved()
  }

  // --- What a step may change -------------------------------------------------------------------------------------------------------------

  private changesOf(step: Step): readonly Change[] {
    let changes = this.ofSteps.get(step)
    if (!changes) this.ofSteps.set(step, (changes = once(this.collect(step))))
    return changes
  }

  private collect(step: Step): Change[] {
    const inside = listsInside(step).flatMap(({ steps }) => steps.flatMap((inner) => this.changesOf(inner)))
    if (step.kind === 'action') {
      const action = this.known.action(step.action)
      if (action) inside.push({ action: action.id, object: action.object })
    }
    if (step.kind === 'agent') {
      const agent = this.known.agent(step.agent)
      for (const member of agent ? this.known.teamOf(agent) : []) {
        for (const id of this.known.actionsOf(member)) {
          const action = this.known.action(id)
          if (action) inside.push({ action: id, object: action.object, agent: member.id })
        }
      }
    }
    if (step.kind === 'plan' || step.kind === 'computer' || step.kind === 'workbench') {
      for (const id of this.actionsOfWorkers(step)) {
        const action = this.known.action(id)
        if (action) inside.push({ action: id, object: action.object, agent: step.agent })
      }
    }
    const started = ownWorkflowOf(step)
    if (started !== null) inside.push(...this.changesOfWorkflow(started))
    return inside
  }

  /** What the workers of a plan may do: the actions of their agent, or those of them that the step names. On a computer and on a workbench, all of its agent. */
  private actionsOfWorkers(step: PlanStep | ComputerStep | WorkbenchStep): string[] {
    const { agent: id, tools } = { tools: undefined, ...step }
    const agent = this.known.agent(id)
    return agent ? this.known.actionsOf(agent).filter((action) => tools?.includes(`action:${action}`) ?? true) : []
  }

  private changesOfWorkflow(id: string): readonly Change[] {
    const known = this.ofWorkflows.get(id)
    if (known) return known
    // a circle ends here
    this.ofWorkflows.set(id, [])
    const workflow = this.known.workflow(id)
    const changes = workflow ? once([...workflow.steps, ...(workflow.on_failure?.steps ?? [])].flatMap((step) => this.changesOf(step))) : []
    this.ofWorkflows.set(id, changes)
    return changes
  }

  // --- READER_WRITES, WRITE_WITHOUT_FAILURE_PATH ------------------------------------------------------------------------------------------

  private reader(agent: Agent): void {
    if (agent.mode !== 'read') return
    const file = filePath('agents', agent.id)
    agent.tools.forEach((ref, index) => {
      const { kind, id } = toolOf(ref)
      if (kind !== 'action') return
      this.add({
        code: 'READER_WRITES', file, path: ['tools', index],
        message: `The agent "${agent.id}" has "mode: read" and the action "${id}" among its tools.`,
        fix: `Take "action:${id}" out of "tools", and let a step of the kind "action" do it in the workflow. Only when the agent itself has to decide about it, write "mode: act".`,
      })
    })
    agent.team?.tools?.forEach((ref, index) => {
      const { kind, id } = toolOf(ref)
      if (kind !== 'action') return
      this.add({
        code: 'READER_WRITES', file, path: ['team', 'tools', index],
        message: `The agent "${agent.id}" has "mode: read" and lets its helpers do the action "${id}".`,
        fix: `Take "action:${id}" out of "tools" under "team", and let a step of the kind "action" do it in the workflow. Only when a helper has to decide about it, write "mode: act".`,
      })
    })
  }

  private failurePaths(workflow: Workflow): void {
    for (const { step, path } of this.known.stepsOf(workflow)) {
      if (step.kind !== 'action' || step.on_failure !== undefined) continue
      this.add({
        code: 'WRITE_WITHOUT_FAILURE_PATH', file: filePath('workflows', workflow.id), path,
        message: `The step "${step.id}" does the action "${step.action}", and does not say what happens when it fails or when nobody knows whether it happened.`,
        fix: `Add "on_failure" to the step "${step.id}": { steps: [...], then: stop } with a step of the kind "ask" that tells a person. "stop" is right when the run may simply end as failed, and "continue" when the rest is right without it.`,
      })
    }
  }

  // --- TWO_WRITERS, PARALLEL_WRITES -------------------------------------------------------------------------------------------------------

  /** Steps that are at work at the same time: the branches of `parallel`, and steps of one list that do not wait for each other. */
  private sideBySide(workflow: Workflow): void {
    const file = filePath('workflows', workflow.id)
    for (const { step, path } of this.known.stepsOf(workflow)) {
      if (step.kind !== 'parallel' || step.at_once === 1) continue
      const branches = step.branches.map((branch, index) => ({ name: branch.id, path: [...path, 'branches', index], changes: once(branch.steps.flatMap((inner) => this.changesOf(inner))) }))
      this.collide(file, branches, 'branch', () => true)
    }
    eachList(workflow, (list, path) => {
      if (!list.some(({ after }) => after !== undefined)) return
      const before = finishedBefore(list)
      const steps = list.map((step, index) => ({ name: step.id, path: [...path, index], changes: this.changesOf(step) }))
      this.collide(file, steps, 'step', (a, b) => !before(a).has(b) && !before(b).has(a))
    })
  }

  private collide(file: string, all: { name: string; path: StepPath; changes: readonly Change[] }[], word: 'branch' | 'step', isTogether: (a: string, b: string) => boolean): void {
    all.forEach(({ name, path, changes }, index) => {
      const said = new Set<string>()
      const together = changes.length === 0 ? [] : all.slice(0, index).filter((other) => other.changes.length > 0 && isTogether(name, other.name))
      for (const change of changes) {
        for (const other of together) {
          const twin = said.has(change.object) ? undefined : other.changes.find(({ object }) => object === change.object)
          if (!twin) continue
          said.add(change.object)
          // Of several changes of one object, two agents are the worse news.
          const mine = changes.find(({ object, agent }) => object === change.object && agent !== undefined)
          const theirs = other.changes.find(({ object, agent }) => object === change.object && agent !== undefined)
          if (mine && theirs) {
            this.add({
              code: 'TWO_WRITERS', file, path,
              message: mine.agent === theirs.agent
                ? `The agent "${mine.agent}" is at work twice at the same time (in the ${word === 'branch' ? 'branches' : 'steps'} "${other.name}" and "${name}"), and can change the object "${change.object}" both times.`
                : `The agents "${theirs.agent}" (${word} "${other.name}") and "${mine.agent}" (${word} "${name}") work at the same time, and both can change the object "${change.object}".`,
              fix: `Let "${name}" begin after "${other.name}"${word === 'branch' ? ', as steps of one list or with "at_once: 1"' : ' with "after"'}${mine.agent === theirs.agent ? '' : `, or take "action:${mine.action}" out of the tools of "${mine.agent}"`}.`,
            })
          } else {
            this.add({
              code: 'PARALLEL_WRITES', file, path,
              message: `The ${word === 'branch' ? 'branches' : 'steps'} "${other.name}" and "${name}" run at the same time, and both change the object "${change.object}" ("${twin.action}" and "${change.action}").`,
              fix: `Let "${name}" begin after "${other.name}"${word === 'branch' ? ', as steps of one list or with "at_once: 1"' : ' with "after"'}. When they never mean the same "${change.object}", this can stay.`,
            })
          }
        }
      }
    })
  }

  // --- FINAL_NOT_LAST ---------------------------------------------------------------------------------------------------------------------

  /**
   * Goes through the steps in their order and carries along the final actions after which nobody has said yes. An action that meets one of
   * them can fail, and then the case is half done. What is done after a failure is no part of this: it is the reaction to it.
   */
  private finalNotLast(workflow: Workflow): void {
    const finals = new Finals()
    this.follow(workflow.steps, ['steps'], NOTHING, finals, (final, by) => final.met(by))

    const file = filePath('workflows', workflow.id)
    for (const { path, step, actions, followers, isBeforeFinal } of finals.all) {
      if (followers.size === 0) continue
      const names = [...followers]
      const after = names.length === 1 ? `the step ${listed(names)} does` : `the steps ${listed(names, 5)} do`
      const fix = `${isBeforeFinal ? 'Put' : `Put "${step}" after ${listed(names, 5)}, or put`} a step of the kind "ask" between them, so that a person decides whether to go on.`
      for (const [action, agent] of actions) {
        const who = agent === undefined ? `"${action}"` : `"${action}" of the agent "${agent}"`
        this.add({ code: 'FINAL_NOT_LAST', file, path, message: `The action ${who} cannot be taken back, and after it ${after} another action that can still fail.`, fix })
      }
    }
  }

  private readonly started = new Map<string, Started>()

  /** What a workflow does when a step of another one starts it. The same one can be started in many places, and it is gone through once. */
  private startedBy(id: string): Started | null {
    const workflow = this.known.workflow(id)
    if (!workflow) return null
    let started = this.started.get(id)
    if (!started) {
      const before = new FinalStep([], '')
      started = { before, isPassed: true, left: [] }
      // a circle ends here
      this.started.set(id, started)
      const finals = new Finals()
      // an action that follows another one of the same workflow is said there
      const after = this.follow(workflow.steps, [], new Set([before]), finals, (final, by) => { if (final === before) final.met(by) })
      started.isPassed = after.has(before)
      started.left = finals.all.filter((final) => after.has(final))
    }
    return started
  }

  /** `met`: what the first step did still stands open, and what follows it can fail. Gives what stands open at the end. */
  private follow(steps: readonly Step[], at: StepPath, start: Pending, finals: Finals, met: (final: FinalStep, by: Follower) => void): Pending {
    const walk = (list: readonly Step[], path: StepPath, before: Pending): Pending => {
      const order = stepsBefore(list)
      const places = new Map(list.map((step, index) => [step.id, index]))
      const after = new Map<string, Pending>()
      const done = (id: string): Pending => {
        const known = after.get(id)
        if (known) return known
        // a circle ends here
        after.set(id, before)
        const waits = (order.get(id) ?? []).filter((other) => order.has(other))
        const incoming = waits.length === 0 ? before : join(waits.map(done))
        const index = places.get(id)!
        const result = one(list[index]!, [...path, index], incoming)
        after.set(id, result)
        return result
      }
      const all = list.map((step) => done(step.id))
      const followed = new Set([...order.values()].flat())
      return join(all.filter((_, index) => !followed.has(list[index]!.id)))
    }

    const one = (step: Step, path: StepPath, before: Pending): Pending => {
      const acts = (ids: readonly string[], agent?: string, from = before): Pending => {
        let pending = from
        const added = new Set<FinalStep>()
        for (const id of ids) {
          const action = this.known.action(id)
          if (!action) continue
          // A person who always has to say yes sees what was done before.
          if (action.approval.when === 'always') {
            if (agent === undefined) pending = NOTHING
          } else for (const final of pending) met(final, { steps: [step.id], isFinal: action.effect === 'final' })
          if (action.effect === 'final') added.add(finals.of(path, step.id).doing(id, agent))
        }
        return join([pending, added])
      }
      const skipped = (result: Pending) => (step.when === undefined ? result : join([result, before]))
      switch (step.kind) {
        case 'action': return skipped(acts([step.action]))
        case 'agent': {
          const agent = this.known.agent(step.agent)
          return skipped(agent ? join(this.known.teamOf(agent).map((member) => acts(this.known.actionsOf(member), member.id))) : before)
        }
        // its workers do them. Whoever has to say yes to the plan decides whether to go on after what was done before
        case 'plan': return skipped(acts(this.actionsOfWorkers(step), step.agent, step.approval === undefined ? before : NOTHING))
        // what its browser sends, a person has seen first, each time
        case 'computer':
        // what its commands do stays in its box, but for the sites of the package. Those are for work that can be done again
        case 'workbench': return skipped(acts(this.actionsOfWorkers(step), step.agent))
        case 'ask': return skipped(isAnswered(step) ? NOTHING : before)
        case 'choose': {
          const ways = step.branches.map((branch, index) => walk(branch.steps, [...path, 'branches', index, 'steps'], before))
          return skipped(join([...ways, step.otherwise && step.otherwise.steps.length > 0 ? walk(step.otherwise.steps, [...path, 'otherwise', 'steps'], before) : before]))
        }
        case 'parallel': return skipped(join(step.branches.map((branch, index) => walk(branch.steps, [...path, 'branches', index, 'steps'], before))))
        // the list can be empty
        case 'each': return join([before, walk(step.steps, [...path, 'steps'], before)])
        case 'repeat': return skipped(walk(step.steps, [...path, 'steps'], before))
        case 'workflow': {
          const inner = step.package === undefined ? this.startedBy(step.workflow) : null
          if (!inner) return before
          const { followers, isBeforeFinal } = inner.before
          if (followers.size > 0) for (const final of before) met(final, { steps: followers, isFinal: isBeforeFinal })
          const left = new Set<FinalStep>()
          for (const { actions } of inner.left) for (const [action, agent] of actions) left.add(finals.of(path, step.id).doing(action, agent))
          return skipped(join([inner.isPassed ? before : NOTHING, left]))
        }
        case 'end': return NOTHING
        default: return before
      }
    }
    return walk(steps, at, start)
  }

  // --- KEY_NOT_UNIQUE ---------------------------------------------------------------------------------------------------------------------

  private readonly keys = new Map<string, { isKnown: boolean; inRun: boolean; inInput: boolean }>()

  /** Takes the parts of the keys, as `checkExpressions` finds them. */
  see(place: Place & { file: string }, { references }: PlaceCheck): void {
    if (place.path[0] !== 'key' || !place.file.startsWith('ontology/actions/')) return
    const key = this.keys.get(place.file) ?? { isKnown: true, inRun: false, inInput: false }
    this.keys.set(place.file, key)
    for (const { reference, type } of references) {
      if (type === null) key.isKnown = false
      // the same person can want the same thing twice
      else if (reference.root === 'run') key.inRun ||= reference.field !== 'startedAt' && !isOfRunPerson(reference.field)
      else if (reference.root === 'input' && this.personFields(place.file).has(reference.path[0]!)) continue
      // A day, an amount, a choice or a yes is the same for many cases. A free text or a whole number can be the number of something.
      else key.inInput ||= type.kind === 'whole' || type.kind === 'unknown' || (type.kind === 'text' && type.oneOf === undefined)
    }
  }

  private personFields(file: string): ReadonlySet<string> {
    const action = this.known.action(file.slice('ontology/actions/'.length, -'.yaml'.length))
    return new Set(action ? personFieldsOf(action.input).map(([name]) => name) : [])
  }

  /** Different cases have the same key: the second one is taken for a repeat of the first, and nothing happens. */
  isSameForCases(action: string): boolean {
    const key = this.keys.get(filePath('actions', action))
    return key !== undefined && key.isKnown && !key.inRun && !key.inInput
  }

  /** Runs after every place was seen. */
  checkKeys(): void {
    for (const action of Object.values(this.known.pkg.actions)) {
      const file = filePath('actions', action.id)
      if (!this.isSameForCases(action.id)) continue
      this.add({
        code: 'KEY_NOT_UNIQUE', file, path: ['key'],
        message: `This key (${listed(action.key)}) is the same for different cases. The second one would be taken for a repeat of the first, and nothing would happen.`,
        fix: `Add "\${run.caseId}" to "key" in ${file}, or a field of the input that is different for each piece of work, such as the number of an order.`,
      })
    }
    for (const workflow of Object.values(this.known.pkg.workflows)) {
      const loops = this.known.stepsOf(workflow).filter(({ step }) => step.kind === 'each')
      for (const { step, path } of this.known.stepsOf(workflow)) {
        if (step.kind !== 'action' || !loops.some((loop) => loop.path.length < path.length && loop.path.every((part, index) => part === path[index]) && path[loop.path.length] === 'steps')) continue
        const key = this.keys.get(filePath('actions', step.action))
        if (!key?.isKnown || key.inInput || !key.inRun) continue
        this.add({
          code: 'KEY_NOT_UNIQUE', file: filePath('workflows', workflow.id), path: [...path, 'action'],
          message: `The step "${step.id}" does the action "${step.action}" for each item, and its key is the same for all items of a case. Only the first one would happen.`,
          fix: `Add a field of the input that is different for each item to "key" in ${filePath('actions', step.action)}.`,
        })
      }
    }
  }

  // --- WRITE_NOT_APPROVED, READ_NOT_APPROVED ----------------------------------------------------------------------------------------------

  /** Everything that a used action or a used read rests on, as the gateway looks at it before each call (GTW-1). */
  private notApproved(): void {
    const { known } = this
    /** Each entry with the actions that rest on it, and the files that name it. */
    const needed = new Map<string, { part: 'objects' | 'reads' | 'rules' | 'actions'; id: string; actions: Set<string>; files: Set<string> }>()
    const need = (part: 'objects' | 'reads' | 'rules' | 'actions', id: string, action: string | null, file: string) => {
      const key = filePath(part, id)
      const entry = needed.get(key) ?? { part, id, actions: new Set<string>(), files: new Set<string>() }
      needed.set(key, entry)
      if (action !== null) entry.actions.add(action)
      entry.files.add(file)
    }
    const write = (id: string, rules: readonly string[], from: string) => {
      const action = known.action(id)
      if (!action) return
      const file = filePath('actions', id)
      const isNew = !needed.has(file)
      need('actions', id, id, from)
      for (const rule of rules) need('rules', rule, id, from)
      if (!isNew) return
      need('objects', action.object, id, file)
      need('reads', action.check.read, id, file)
      const object = known.read(action.check.read)?.object
      if (object !== undefined) need('objects', object, id, filePath('reads', action.check.read))
      // whoever does it may have to take it back
      if (action.undo !== null) write(action.undo, [], file)
    }
    const read = (id: string, from: string) => {
      need('reads', id, null, from)
      const object = known.read(id)?.object
      if (object !== undefined) need('objects', object, null, filePath('reads', id))
    }
    for (const agent of Object.values(known.pkg.agents)) {
      const file = filePath('agents', agent.id)
      const refs = [...agent.tools, ...(agent.knows ?? []), ...promptReadsOf(agent)].map(toolOf)
      const rules = refs.flatMap(({ kind, id }) => (kind === 'rule' ? [id] : []))
      for (const id of known.actionsOf(agent)) write(id, rules, file)
      for (const { kind, id } of refs) if (kind === 'read') read(id, file)
    }
    for (const workflow of Object.values(known.pkg.workflows)) {
      const file = filePath('workflows', workflow.id)
      const steps = known.stepsOf(workflow).map(({ step }) => step)
      const rules = steps.flatMap((step) => (step.kind === 'rule' ? [step.rule] : []))
      for (const step of steps) {
        if (step.kind === 'action') write(step.action, rules, file)
        if (step.kind === 'read') read(step.read, file)
      }
    }

    for (const { part, id, actions, files } of needed.values()) {
      const entries: Readonly<Record<string, { state: EntryState; owner: string }>> = known.pkg[part]
      const entry = Object.hasOwn(entries, id) ? entries[id]! : undefined
      const waiting = part === 'rules' && actions.size > 0 ? (known.pkg.rules[id]?.table?.variants?.of ?? []).flatMap((variant, index) => (variant.state === 'approved' ? [] : [{ ...variant, index }])) : []
      if (waiting.length > 0) {
        const [{ index, state, owner = entry!.owner }] = waiting as [(typeof waiting)[number]]
        const isOne = waiting.length === 1
        this.add({
          code: 'WRITE_NOT_APPROVED', file: filePath(part, id), path: ['table', 'variants', 'of', index, 'state'],
          message: isOne
            ? `The variant "${waiting[0]!.title}" of the rule "${id}" ${STATE_WORDS[state]}. ${actions.size === 1 ? 'The action' : 'The actions'} ${listed([...actions], 5)} ${actions.size === 1 ? 'rests' : 'rest'} on it.`
            : `${waiting.length} variants of the rule "${id}" are not approved: ${listed(waiting.map(({ title }) => title), 5)}. ${actions.size === 1 ? 'The action' : 'The actions'} ${listed([...actions], 5)} ${actions.size === 1 ? 'rests' : 'rest'} on them.`,
          fix: `Let ${isOne ? `whoever answers for it (${owner})` : 'whoever answers for each of them'} approve it in Studio. Never write "state: approved" by hand.`,
        })
      }
      if (!entry || entry.state === 'approved') continue
      const word = part.slice(0, -1)
      const resting = [...actions].filter((action) => action !== id || part !== 'actions')
      const approved = Object.keys(entries).filter((other) => entries[other]!.state === 'approved' && !files.has(filePath(part, other)))
      this.add({
        code: actions.size > 0 ? 'WRITE_NOT_APPROVED' : 'READ_NOT_APPROVED', file: filePath(part, id), path: ['state'],
        message: `The ${word} "${id}" ${STATE_WORDS[entry.state]}. ${resting.length > 0 ? `The ${resting.length === 1 ? 'action' : 'actions'} ${listed(resting, 5)} ${resting.length === 1 ? 'rests' : 'rest'} on it: it is named in` : 'It is used in'} ${[...files].slice(0, 5).join(', ')}.`,
        fix: `Let its owner (${entry.owner}) approve it in Studio, or name an approved ${word} in ${[...files].slice(0, 5).join(', ')} instead${approved.length > 0 ? ` (${listed(approved, 5).replace(' and ', ' or ')})` : ''}. Never write "state: approved" by hand: that is the decision of a person.`,
      })
    }
  }
}

const STATE_WORDS: Record<EntryState, string> = {
  draft: 'is a draft that nobody has approved',
  tested: 'has passed its tests, but nobody has approved it',
  approved: 'is approved',
  outdated: 'is outdated, and its owner has to confirm it',
}

/** Steps that do another action after a final one. */
interface Follower {
  steps: Iterable<string>
  isFinal: boolean
}

/** A step that does final actions, or that starts a workflow in which they are done. They stand open together, and what follows one follows all. */
class FinalStep {
  /** Each action with the agent that does it. When several do, the first one. */
  readonly actions = new Map<string, string | undefined>()
  readonly followers = new Set<string>()
  /** True when one of those that follow cannot be taken back either, so that another order would not help. */
  isBeforeFinal = false

  readonly path: ProblemPath
  readonly step: string

  constructor(path: ProblemPath, step: string) {
    this.path = path
    this.step = step
  }

  doing(action: string, agent: string | undefined): this {
    if (!this.actions.has(action)) this.actions.set(action, agent)
    return this
  }

  met({ steps, isFinal }: Follower): void {
    for (const step of steps) this.followers.add(step)
    this.isBeforeFinal ||= isFinal
  }
}

/** The steps of a workflow that do final actions, by their places. */
class Finals {
  private readonly found = new Map<string, FinalStep>()

  get all(): FinalStep[] {
    return [...this.found.values()]
  }

  of(path: ProblemPath, step: string): FinalStep {
    const key = JSON.stringify(path)
    let final = this.found.get(key)
    if (!final) this.found.set(key, (final = new FinalStep(path, step)))
    return final
  }
}

/** What a workflow does with what stood open `before` it: whether it goes on standing open, and what the workflow leaves open itself. */
interface Started {
  before: FinalStep
  isPassed: boolean
  left: readonly FinalStep[]
}
type Pending = ReadonlySet<FinalStep>
const NOTHING: Pending = new Set()

function join(all: readonly Pending[]): Pending {
  const filled = all.filter(({ size }) => size > 0)
  if (filled.length < 2) return filled[0] ?? NOTHING
  return new Set(filled.flatMap((one) => [...one]))
}

/** A question that somebody has to answer, or the run does not go on. */
const isAnswered = (step: AskStep) => step.on_failure === undefined || step.on_failure === 'stop' || (typeof step.on_failure === 'object' && step.on_failure.then === 'stop')

/** Each action once for each agent that may do it. */
function once(changes: readonly Change[]): Change[] {
  return [...new Map(changes.map((change) => [`${change.agent ?? ''}/${change.action}`, change])).values()]
}
