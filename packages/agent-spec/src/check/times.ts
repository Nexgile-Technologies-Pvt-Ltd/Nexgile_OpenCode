/**
 * NO_TIME_LEFT: a person, an event or a wait has as much time as the whole case. The deadline of the workflow counts from the moment when
 * the case was taken, and every step begins after it. So the run is over first: the stand-in is never asked, and what should happen without
 * an answer never does. A test with a quick answer passes all the same.
 */
import { type AnswerClock, durationMs, filePath, listsInside, stepsBefore, type AgentStep, type AskStep, type ComputerStep, type KeepStep, type PlanStep, type Step, type StepPath, type WaitStep, type Workbench, type Workflow } from '../schema/index.ts'
import { overWeekendMs } from '../work-times/index.ts'
import type { Add } from './finding.ts'
import type { Known } from './known.ts'
import type { BrokenOrder } from './order.ts'

const UNITS = [['d', 86_400_000], ['h', 3_600_000], ['m', 60_000], ['s', 1_000]] as const

/** `3d 12h`, in the words of the format. */
function sayTime(ms: number): string {
  const parts: string[] = []
  for (const [unit, size] of UNITS) {
    const count = Math.floor(ms / size)
    if (count > 0) parts.push(`${count}${unit}`)
    ms -= count * size
  }
  return parts.join(' ')
}

export function checkTimes(known: Known, brokenOrders: ReadonlyMap<string, BrokenOrder>, add: Add): void {
  for (const workflow of Object.values(known.pkg.workflows)) {
    // when a step begins depends on its order, and that is said already
    if ((brokenOrders.get(workflow.id)?.size ?? 0) === 0) new Times(known, workflow, add).check()
  }
}

class Times {
  private readonly known: Known
  private readonly workflow: Workflow
  private readonly add: Add
  private readonly file: string
  private readonly whole: number

  constructor(known: Known, workflow: Workflow, add: Add) {
    this.known = known
    this.workflow = workflow
    this.add = add
    this.file = filePath('workflows', workflow.id)
    this.whole = durationMs(workflow.deadline) ?? Infinity
  }

  /** The steps after the end of a case (`on_failure` of the workflow) have no deadline. */
  check(): void {
    this.list(this.workflow.steps, ['steps'], 0)
  }

  /**
   * Goes through a list that begins at this time, and gives the time at which it is over at the earliest. Only a wait has a time that is
   * known. Everything else can be done in a moment, and a step with a condition can be left out.
   */
  private list(list: readonly Step[], path: StepPath, start: number): number {
    const before = stepsBefore(list)
    const places = new Map(list.map((step, index) => [step.id, index]))
    const ends = new Map<string, number>()
    const endOf = (id: string): number => {
      const kept = ends.get(id)
      if (kept !== undefined) return kept
      const index = places.get(id)!
      const begin = Math.max(start, ...before.get(id)!.map(endOf))
      const end = this.step(list[index]!, [...path, index], begin)
      ends.set(id, end)
      return end
    }
    return Math.max(start, ...list.map(({ id }) => endOf(id)))
  }

  private step(step: Step, path: StepPath, begin: number): number {
    const ends: number[] = []
    for (const inside of listsInside(step)) {
      const end = this.list(inside.steps, [...path, ...inside.path], begin)
      if (inside.path[0] !== 'on_failure') ends.push(end)
    }
    // behind the end of the case nothing is left to say: the wait that comes first has said it
    if (begin >= this.whole) return begin
    let end = begin
    if (step.kind === 'wait') end = this.wait(step, path, begin)
    else if (step.kind === 'keep-in-knowledge') this.kept(step, path, begin)
    else if (step.kind === 'ask') this.ask(step, path, begin)
    else if (step.kind === 'action') this.approval(step.action, `The step "${step.id}"`, [...path, 'action'], begin, saysMore(step))
    else if (step.kind === 'agent') this.agent(step, path, begin)
    else if (step.kind === 'plan') this.plan(step, path, begin)
    else if (step.kind === 'computer') this.computer(step, path, begin)
    else if (step.kind === 'workbench') {
      this.workbench(`The step "${step.id}"`, step.workbench, { path: [...path, 'workbench'], own: true, in: '{here}' }, begin)
      this.agent(step, path, begin)
    }
    else if (step.kind === 'choose') end = step.otherwise ? Math.min(...ends) : begin
    else if (step.kind === 'parallel' || step.kind === 'repeat') end = Math.max(begin, ...ends)
    return step.when === undefined ? end : begin
  }

  private wait(step: WaitStep, path: StepPath, begin: number): number {
    if (step.for !== undefined) {
      const end = begin + (durationMs(step.for) ?? 0)
      if (end >= this.whole) this.say([...path, 'for'], `The step "${step.id}" waits ${step.for}${this.from(begin)}`, 'Nothing that comes after it is ever done.', 'Write a shorter time {here}')
      return end
    }
    if (step.deadline !== undefined && saysMore(step) && begin + (durationMs(step.deadline) ?? 0) >= this.whole) {
      this.say([...path, 'deadline'], `The step "${step.id}" waits ${step.deadline} for its event${this.from(begin)}`, 'What "on_failure" says for a case without the event is never done.', 'Write a shorter "deadline" {here}')
    }
    return begin
  }

  /** The owner of a knowledge base can take their time. */
  private kept(step: KeepStep, path: StepPath, begin: number): void {
    if (step.deadline === undefined || !saysMore(step) || begin + (durationMs(step.deadline) ?? 0) < this.whole) return
    this.say([...path, 'deadline'], `The step "${step.id}" waits ${step.deadline} until its document can be found${this.from(begin)}`, 'What "on_failure" says for a document that nobody has approved is never done.', 'Write a shorter "deadline" {here}')
  }

  private ask(step: AskStep, path: StepPath, begin: number): void {
    this.person({ deadline: step.deadline, giveUp: step.give_up, clock: step.clock, standIn: step.stand_in, saysMore: saysMore(step) }, `The step "${step.id}"`, begin, {
      deadline: [[...path, 'deadline'], 'Write a shorter "deadline" {here}'],
      giveUp: [[...path, step.give_up === undefined ? 'deadline' : 'give_up'], `Write a shorter "${step.give_up === undefined ? 'deadline' : 'give_up'}" {here}`],
    })
  }

  private approval(id: string, who: string, path: StepPath, begin: number, saysMoreOfNobody: boolean): void {
    const approval = this.known.action(id)?.approval
    if (approval === undefined || approval.when === 'never' || !('deadline' in approval)) return
    const shorter = (field: string) => `Write a shorter "${field}" into "approval" in ${filePath('actions', id)}`
    this.person({ deadline: approval.deadline, giveUp: approval.give_up, clock: approval.clock, standIn: approval.stand_in, saysMore: saysMoreOfNobody }, `${who} needs an approval for "${id}". It`, begin, {
      deadline: [path, shorter('deadline')],
      giveUp: [path, shorter(approval.give_up === undefined ? 'deadline' : 'give_up')],
    })
  }

  /** Somebody looks at the plan before anybody begins, and its workers can wait for an approval as any agent. */
  private plan(step: PlanStep, path: StepPath, begin: number): void {
    const { approval } = step
    if (approval) {
      const at = [...path, 'approval']
      const last = approval.give_up === undefined ? 'deadline' : 'give_up'
      this.person({ deadline: approval.deadline, giveUp: approval.give_up, clock: approval.clock, standIn: approval.stand_in, saysMore: saysMore(step) }, `The step "${step.id}" shows its plan to a person. It`, begin, {
        deadline: [[...at, 'deadline'], 'Write a shorter "deadline" {here}'],
        giveUp: [[...at, last], `Write a shorter "${last}" {here}`],
      })
    }
    this.agent(step, path, begin)
  }

  /** Somebody says yes before the agent sends something, and its tools can wait for an approval as those of any agent. */
  private computer(step: ComputerStep, path: StepPath, begin: number): void {
    const { ask } = step
    if (ask) {
      const at = [...path, 'ask']
      const last = ask.give_up === undefined ? 'deadline' : 'give_up'
      this.person({ deadline: ask.deadline, giveUp: ask.give_up, clock: ask.clock, standIn: ask.stand_in, saysMore: false }, `The step "${step.id}" asks a person before it sends something. It`, begin, {
        deadline: [[...at, 'deadline'], 'Write a shorter "deadline" {here}'],
        giveUp: [[...at, last], `Write a shorter "${last}" {here}`],
      })
    }
    this.agent(step, path, begin)
  }

  /** Somebody can allow a package that is not named. `in`: the file that says it, when it is not this one. */
  private workbench(who: string, { ask }: Workbench, at: { path: StepPath; own: boolean; in: string }, begin: number): void {
    if (!ask) return
    const last = ask.give_up === undefined ? 'deadline' : 'give_up'
    const place = (field: string): [StepPath, string] => [at.own ? [...at.path, 'ask', field] : at.path, `Write a shorter "${field}" ${at.in}`]
    this.person({ deadline: ask.deadline, giveUp: ask.give_up, clock: ask.clock, standIn: ask.stand_in, saysMore: false }, `${who} asks a person when it needs a package that is not named. It`, begin, { deadline: place('deadline'), giveUp: place(last) })
  }

  /** An agent, or a helper that it asks, can wait for an approval too. */
  private agent(step: Pick<AgentStep, 'id' | 'agent'>, path: StepPath, begin: number): void {
    const agent = this.known.agent(step.agent)
    if (!agent) return
    const actions = new Set(this.known.teamOf(agent).flatMap((one) => this.known.actionsOf(one)))
    for (const id of actions) this.approval(id, `The agent of the step "${step.id}"`, [...path, 'agent'], begin, false)
    for (const { id, workbench } of this.known.teamOf(agent)) if (workbench) this.workbench(`The agent "${id}"`, workbench, { path: [...path, 'agent'], own: false, in: `into "workbench" in ${filePath('agents', id)}` }, begin)
  }

  private person(time: { deadline: string; giveUp: string | undefined; clock: AnswerClock | undefined; standIn: string | undefined; saysMore: boolean }, who: string, begin: number, places: { deadline: [StepPath, string]; giveUp: [StepPath, string] }): void {
    const deadline = durationMs(time.deadline) ?? 0
    /** So long it takes at most in a usual week. Only the nights and the weekends in between are more than the package says. */
    const most = (ms: number): number => overWeekendMs(ms, time.clock)
    const over = (ms: number): string => (time.clock === undefined || begin + ms >= this.whole ? '' : `. Only ${time.clock === 'working_days' ? 'working days' : 'working hours'} count, so with a weekend in between it takes ${sayTime(most(ms))}`)
    if (time.standIn !== undefined && begin + most(deadline) >= this.whole) {
      this.say(places.deadline[0], `${who} asks "${time.standIn}" when nobody has answered after ${time.deadline}${this.from(begin)}${over(deadline)}`, 'The stand-in is never asked.', places.deadline[1])
      return
    }
    const giveUp = time.giveUp === undefined ? 2 * deadline : (durationMs(time.giveUp) ?? 0)
    if (time.saysMore && begin + most(giveUp) >= this.whole) {
      this.say(places.giveUp[0], `${who} gives up after ${time.giveUp ?? `${sayTime(giveUp)} without an answer, twice the "deadline"`}${this.from(begin)}${over(giveUp)}`, 'What "on_failure" says for a case without an answer is never done.', places.giveUp[1])
    }
  }

  private from = (begin: number): string => (begin === 0 ? '' : `, and begins after ${sayTime(begin)} at the earliest`)

  private say(path: StepPath, what: string, so: string, fix: string): void {
    this.add({ code: 'NO_TIME_LEFT', file: this.file, path, message: `${what}. The whole case has ${this.workflow.deadline}, so it is over first. ${so}`, fix: `${fix}, or a longer "deadline" for the workflow.` })
  }
}

/** Whether a step does something of its own when it fails. With "stop" the case ends either way. */
const saysMore = (step: Step): boolean => 'on_failure' in step && step.on_failure !== undefined && step.on_failure !== 'stop'
