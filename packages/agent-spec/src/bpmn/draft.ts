/** One drawing as a list of steps with branches inside, and the notes about what the list cannot say. */
import { idFrom } from '../edit/index.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import { characterCount } from '../schema/text.ts'
import { durationMs, type Json } from '../schema/values.ts'
import type { StepKind } from '../schema/step-kinds.ts'
import type { XmlElement } from '../xml/read.ts'
import { attribute, drawingOf, oneLine, within, type Drawing, type Line, type Node } from './drawing.ts'
import type { BpmnFlow, BpmnNote } from './read.ts'
import { Ways } from './ways.ts'

type Draft = { id: string; kind: StepKind } & Record<string, Json>
/** Without the step that it stands at. */
type Said = BpmnNote extends infer Note ? (Note extends BpmnNote ? Omit<Note, 'step'> : never) : never

const cut = (text: string, most: number): string => (characterCount(text) <= most ? text : `${[...text].slice(0, most - 1).join('').trimEnd()}…`)
const short = (text: string): string => cut(text, PACKAGE_LIMITS.reason)
const titled = (title: string): { title?: string } => (title === '' ? {} : { title: cut(title, PACKAGE_LIMITS.title) })

const GATEWAYS = new Set(['exclusiveGateway', 'inclusiveGateway', 'parallelGateway', 'eventBasedGateway', 'complexGateway'])
const EVENTS: Readonly<Record<string, string>> = {
  messageEventDefinition: 'message', timerEventDefinition: 'timer', signalEventDefinition: 'signal', errorEventDefinition: 'error', escalationEventDefinition: 'escalation', conditionalEventDefinition: 'condition',
  terminateEventDefinition: 'terminate', compensateEventDefinition: 'compensation', cancelEventDefinition: 'cancel', linkEventDefinition: 'link',
}
/** The field of a step that says how long it may take. For a question it is the time after which nobody waits any more. */
const LONGEST: Partial<Record<StepKind, 'give_up' | 'timeout'>> = { ask: 'give_up', action: 'timeout', code: 'timeout' }

export function draftOf(drawing: Drawing, about: { id: string; timeZone: string; root: XmlElement; /** The id of a workflow by the id of its process. */ workflows: ReadonlyMap<string, string> }): BpmnFlow {
  return new Maker(about.root, about.workflows).flow(drawing, about.id, about.timeZone)
}

class Maker {
  private readonly taken = new Set<string>()
  private readonly notes: BpmnNote[] = []
  /** The step that stands for a node, by the id of the node. */
  private readonly placed = new Map<string, string>()
  private readonly walked = new Set<string>()
  /** Where the ways around this place meet, from the outside in. */
  private readonly ends: string[] = []
  private count = 0
  private drawing!: Drawing
  private ways!: Ways
  private readonly root: XmlElement
  private readonly workflows: ReadonlyMap<string, string>

  constructor(root: XmlElement, workflows: ReadonlyMap<string, string>) {
    this.root = root
    this.workflows = workflows
  }

  flow(drawing: Drawing, id: string, timeZone: string): BpmnFlow {
    const steps = this.whole(drawing)
    const starts = [...drawing.nodes.values()].filter(({ type }) => type === 'startEvent')
    const [title, description] = [cut(drawing.title, PACKAGE_LIMITS.title), cut(drawing.description, PACKAGE_LIMITS.description)]
    return {
      id, title, steps: this.count, notes: this.notes,
      value: {
        ...titled(title), ...(description !== '' && { description }),
        time_zone: timeZone, case: { key: '${run.id}' }, triggers: this.triggers(starts), input: { type: 'object', properties: {}, required: [] }, steps,
      },
    }
  }

  /** All steps of a drawing, from each of its starts. */
  private whole(drawing: Drawing): Draft[] {
    const around = [this.drawing, this.ways] as const
    this.drawing = drawing
    this.ways = new Ways(drawing.nodes)
    const nodes = [...drawing.nodes.values()]
    const events = nodes.filter(({ type }) => type === 'startEvent')
    // Without a start it begins wherever no line leads to, and in a ring anywhere
    const open = nodes.filter(({ into, type, out, element }) => into.length === 0 && attribute(element, 'triggeredByEvent') !== 'true' && (out.length > 0 || type !== 'endEvent'))
    const first = events.length > 0 ? events : open.length > 0 ? open.filter(({ out }) => out.length > 0 || open.every((one) => one.out.length === 0)) : nodes.filter(({ out }) => out.length > 0).slice(0, 1)
    const steps: Draft[] = []
    for (const node of first) {
      // Another start that leads to the same step is another trigger, and nothing more
      if (steps.length > 0 && node.out.every(({ to }) => this.walked.has(to))) this.walked.add(node.id)
      else if (!this.walked.has(node.id)) {
        const own = this.walk(node.id)
        // The list has one beginning, so this stands behind what came first
        if (steps.length > 0 && own.length > 0) this.say(own[0]!.id, { about: 'own_start', text: short(this.nameFrom(node)) })
        steps.push(...own)
      }
    }
    const lost = nodes.filter((node) => !this.walked.has(node.id) && !GATEWAYS.has(node.type) && (node.type !== 'endEvent' || node.into.length > 0)).map(({ title, type }) => title || type)
    if (lost.length > 0) this.say(null, { about: 'not_reached', text: short(lost.join(', ')) })
    for (const { text, about } of drawing.remarks) this.say(about === null ? null : (this.placed.get(about) ?? null), { about: 'remark', text: short(text) })
    ;[this.drawing, this.ways] = around
    return steps
  }

  private say(step: string | null, note: Said): void {
    this.notes.push({ step, ...note } as BpmnNote)
  }

  private triggers(starts: readonly Node[]): Json[] {
    const ids = new Set<string>()
    const made = starts.map((start): Json => {
      const event = eventOf(start.element)
      const id = idFrom(start.title, event === 'timer' ? 'by-time' : event === null ? 'by-hand' : 'by-event', ids)
      ids.add(id)
      const head = { id, ...titled(start.title) }
      const time = timeOf(start.element)
      if (time) this.say(null, { about: 'time', text: time.text })
      return { ...head, kind: event === 'timer' ? 'schedule' : event === null ? 'manual' : 'event' }
    })
    return made.length > 0 ? made : [{ id: 'by-hand', kind: 'manual' }]
  }

  // ── the order ──────────────────────────────────────────────────────────────

  /** The steps from a node on, up to where the ways around it meet, or to the end. */
  private walk(first: string): Draft[] {
    const steps: Draft[] = []
    for (let at: string | null = first; at !== null && at !== this.ends.at(-1);) {
      const node: Node = this.drawing.nodes.get(at)!
      if (this.walked.has(at) || this.ends.includes(at)) {
        // The way goes on with something that stands somewhere else in the list
        this.say(steps.at(-1)?.id ?? this.around, { about: 'goes_on', text: this.nameFrom(node) })
        break
      }
      const loop = this.ways.loopAt(at)
      if (loop && !this.inLoop.has(at)) {
        steps.push(this.untilRight(loop))
        at = loop.exit.to
        continue
      }
      this.walked.add(at)
      const own = this.stepsOf(node)
      steps.push(...own)
      const [line, ...more] = node.out
      if (!line) at = null
      else if (more.length === 0) {
        if (this.ways.isBack(line)) {
          if (line.to !== this.ends.at(-1)) this.say(steps.at(-1)?.id ?? this.around, { about: 'back', text: this.nameFrom(this.drawing.nodes.get(line.to)!) })
          at = null
        } else at = line.to
      } else {
        const meet = this.ways.meetOf(node.out)
        steps.push(this.split(node, node.out, meet ?? this.ends.at(-1) ?? null))
        at = meet
      }
    }
    return steps
  }
  /** The step whose branch is being filled, for a note about a way without a step of its own. */
  private around: string | null = null
  private readonly inLoop = new Set<string>()

  /** The first node with a name, from this one on. */
  private nameFrom(node: Node): string {
    const seen = new Set<Node>()
    for (let at: Node | undefined = node; at && !seen.has(at); at = this.drawing.nodes.get(at.out[0]?.to ?? '')) {
      seen.add(at)
      if (at.title !== '' && !GATEWAYS.has(at.type)) return at.title
    }
    return node.title || node.type
  }

  private branch(steps: () => Draft[], around: string, end: string | null): Draft[] {
    const before = this.around
    this.around = around
    if (end !== null) this.ends.push(end)
    const made = steps()
    if (end !== null) this.ends.pop()
    this.around = before
    return made
  }

  private split(node: Node, lines: readonly Line[], end: string | null): Draft {
    const isGateway = GATEWAYS.has(node.type)
    // Several lines out of a step without a gateway: BPMN goes all of them, or those whose condition holds
    const how = isGateway ? node.type : lines.some(({ when }) => when !== '') ? 'inclusiveGateway' : 'parallelGateway'
    const isChoice = how === 'exclusiveGateway' || how === 'eventBasedGateway' || how === 'complexGateway'
    const step = this.make(isChoice ? 'choose' : 'parallel', isGateway ? node.title : '')
    if (isGateway) this.placed.set(node.id, step.id)
    const usual = attribute(node.element, 'default')
    const ids = new Set<string>()
    const branches: Json[] = []
    let otherwise: Json | undefined
    if (!isChoice) this.beside++
    for (const line of lines) {
      const target = this.drawing.nodes.get(line.to)!
      const steps = this.branch(() => {
        if (!this.ways.isBack(line)) return this.walk(line.to)
        if (line.to !== end) this.say(step.id, { about: 'back', text: this.nameFrom(target) })
        return []
      }, step.id, end)
      const title = line.title || (GATEWAYS.has(target.type) || line.to === end ? '' : target.title)
      if (isChoice && usual !== '' && line.id === usual) {
        otherwise = { ...titled(title), steps }
        continue
      }
      const id = idFrom(title, 'branch', ids)
      ids.add(id)
      branches.push({ id, ...titled(title), steps })
      if (line.when !== '') this.say(step.id, { about: 'when', branch: title || id, text: short(line.when) })
    }
    if (!isChoice) this.beside--
    if (how === 'eventBasedGateway') this.say(step.id, { about: 'first_event' })
    if (how === 'inclusiveGateway') this.say(step.id, { about: 'some_branches' })
    return { ...step, branches, ...(otherwise !== undefined && { otherwise }) }
  }

  /** Something that goes back until a gateway lets it through. What lies on the way back is done only when it has to be done again. */
  private untilRight({ first, gate, back, exit }: { first: string; gate: Node; back: Line; exit: Line }): Draft {
    this.inLoop.add(first)
    const around = this.make('repeat', gate.title)
    const steps = this.branch(() => this.walk(first), around.id, gate.id)
    this.walked.add(gate.id)
    this.placed.set(gate.id, around.id)
    if (back.to !== first) {
      const choice = this.make('choose', gate.title)
      const again = this.branch(() => this.walk(back.to), choice.id, first)
      steps.push({ ...choice, branches: [{ id: idFrom(back.title, 'again', new Set()), ...titled(back.title), steps: again }] })
      if (back.when !== '') this.say(choice.id, { about: 'when', branch: back.title || back.id, text: short(back.when) })
    }
    const until = exit.when || exit.title
    if (until !== '') this.say(around.id, { about: 'until', text: short(until) })
    return { ...around, steps }
  }

  // ── one step ───────────────────────────────────────────────────────────────

  private make(kind: StepKind, title: string): Draft {
    const id = idFrom(title, kind, this.taken)
    this.taken.add(id)
    this.count++
    return { id, ...titled(title), kind }
  }

  private stepsOf(node: Node): Draft[] {
    // A gateway is the branches behind it. Where ways only meet there is nothing to do
    if (GATEWAYS.has(node.type) || node.type === 'startEvent') return []
    const [many] = within(node.element, 'multiInstanceLoopCharacteristics')
    const [again] = within(node.element, 'standardLoopCharacteristics')
    if (!many && !again) return this.withEdge(node, this.oneOf(node))
    // For many things, or until it is right
    const around = this.make(many ? 'each' : 'repeat', node.title)
    const said = [...(many ?? again)!.children].map(({ text }) => oneLine(text)).filter(Boolean).join(', ')
    if (said !== '') this.say(around.id, { about: 'many', text: short(said) })
    const rounds = Number(attribute(again, 'loopMaximum'))
    const more: Record<string, Json> = many ? (attribute(many, 'isSequential') === 'true' ? { at_once: 1 } : {}) : Number.isInteger(rounds) && rounds >= 1 && rounds <= PACKAGE_LIMITS.rounds ? { max: rounds } : {}
    const steps = this.withEdge(node, [{ ...around, ...more, steps: this.branch(() => this.oneOf(node), around.id, null) }])
    this.placed.set(node.id, around.id)
    return steps
  }

  private own(node: Node, kind: StepKind): Draft {
    const { id, ...rest } = this.make(kind, node.title)
    this.placed.set(node.id, id)
    const description = cut(node.description, PACKAGE_LIMITS.description)
    return { id, ...(rest.title !== undefined && { title: rest.title }), ...(description !== '' && { description }), kind }
  }

  private oneOf(node: Node): Draft[] {
    switch (node.type) {
      case 'endEvent': return this.ending(node)
      case 'intermediateCatchEvent':
      case 'receiveTask': return [this.waiting(node)]
      // Something is sent. Without a definition it only marks how far the work has come
      case 'intermediateThrowEvent': return [null, 'link'].includes(eventOf(node.element)) ? [] : [this.own(node, 'action')]
      case 'serviceTask':
      case 'sendTask': return [this.own(node, 'action')]
      case 'businessRuleTask': return [this.own(node, 'rule')]
      case 'scriptTask': return [this.withCode(this.own(node, 'code'), within(node.element, 'script')[0]?.text.trim() ?? '')]
      case 'callActivity': {
        const called = attribute(node.element, 'calledElement').replace(/^[^:]*:/, '')
        const workflow = this.workflows.get(called)
        const step = this.own(node, 'workflow')
        return [workflow === undefined ? this.withCode(step, called) : { ...step, workflow }]
      }
      case 'subProcess':
      case 'adHocSubProcess':
      case 'transaction': return this.inside(node)
      default: return [this.question(node)]
    }
  }

  private withCode(step: Draft, text: string): Draft {
    if (text !== '') this.say(step.id, { about: 'code', text: short(text) })
    return step
  }

  private question(node: Node): Draft {
    const step = this.own(node, 'ask')
    if (node.type === 'task') this.say(step.id, { about: 'anybody' })
    if (node.lane === '') return step
    const role = idFrom(node.lane, '', new Set())
    if (role !== '' && !role.startsWith('-')) return { ...step, to: `role:${role}` }
    this.say(step.id, { about: 'who', text: short(node.lane) })
    return step
  }

  private ending(node: Node): Draft[] {
    const event = eventOf(node.element)
    // In a branch that stands beside others only this branch is over
    if (this.beside > 0 && event !== 'terminate' && event !== 'error') return event === null ? [] : [this.own(node, 'action')]
    const isFailed = event === 'error'
    const sent = event === 'message' || event === 'signal' || event === 'escalation' ? [this.own(node, 'action')] : []
    const step = sent.length > 0 ? this.make('end', '') : this.own(node, 'end')
    return [...sent, { ...step, result: idFrom(node.title, isFailed ? 'failed' : 'done', new Set()), ...(isFailed && { state: 'failed' }) }]
  }
  /** So many branches and inner procedures around this place are over without the end of the whole. */
  private beside = 0

  private waiting(node: Node): Draft {
    const step = this.own(node, 'wait')
    const time = timeOf(node.element)
    if (time) {
      const length = time.kind === 'timeDuration' ? ourDuration(time.text) : null
      if (length !== null) return { ...step, for: length }
      this.say(step.id, { about: 'time', text: short(time.text) })
      return step
    }
    return eventOf(node.element) === 'timer' ? step : { ...step, event: idFrom(this.messageOf(node.element) || node.title, 'event', new Set()) }
  }

  /** The name of the message or the signal that an event waits for. */
  private messageOf(element: XmlElement): string {
    const wanted = [element, ...element.children].map((one) => attribute(one, 'messageRef') || attribute(one, 'signalRef')).find(Boolean)?.replace(/^[^:]*:/, '')
    return oneLine(attribute(this.root.children.find((one) => (one.name === 'message' || one.name === 'signal') && attribute(one, 'id') === wanted), 'name'))
  }

  /** A procedure in a procedure: its steps stand in the same list. */
  private inside(node: Node): Draft[] {
    const inner = drawingOf(node.element, node.title)
    for (const one of inner.nodes.values()) one.lane ||= node.lane
    if (inner.nodes.size === 0) return [this.question(node)]
    this.beside++
    const steps = this.whole(inner)
    this.beside--
    if (steps[0]) this.placed.set(node.id, steps[0].id)
    if (node.title !== '') this.say(steps[0]?.id ?? this.around, { about: 'inside', text: short(node.title) })
    for (const kind of inner.passed) this.drawing.passed.add(kind)
    return steps
  }

  /** What happens when a step fails or takes too long is ours too. Any other event on its edge has no place here and is told. */
  private withEdge(node: Node, steps: Draft[]): Draft[] {
    const [step] = steps
    if (!step) return steps
    for (const event of node.edge) {
      const kind = eventOf(event.element)
      const time = timeOf(event.element)
      const field = LONGEST[step.kind]
      const length = kind === 'timer' && time?.kind === 'timeDuration' && field && attribute(event.element, 'cancelActivity') !== 'false' ? ourDuration(time.text) : null
      const target = event.out[0]?.to
      if ((kind !== 'error' && length === null) || target === undefined || step.on_failure !== undefined || steps.length > 1) {
        this.say(step.id, { about: 'edge', text: short([event.title, kind, time?.text].filter(Boolean).join(', ')) })
        continue
      }
      if (length !== null) step[field!] = length
      const meet = this.ways.meetOf([...node.out, ...event.out])
      const isRight = meet === null || meet === node.out[0]?.to
      const own = this.branch(() => this.walk(target), step.id, meet)
      if (!isRight) this.say(own.at(-1)?.id ?? step.id, { about: 'goes_on', text: this.nameFrom(this.drawing.nodes.get(meet)!) })
      step.on_failure = own.length === 0 ? 'continue' : { steps: own, then: own.at(-1)!.kind === 'end' ? 'stop' : 'continue' }
    }
    return steps
  }
}

const eventOf = (element: XmlElement): string | null => element.children.map(({ name }) => EVENTS[name]).find((kind) => kind !== undefined) ?? null

function timeOf(element: XmlElement): { kind: string; text: string } | null {
  const [timer] = within(element, 'timerEventDefinition')
  const [said] = ['timeDuration', 'timeDate', 'timeCycle'].flatMap((name) => within(timer, name))
  const text = oneLine(said?.text ?? '')
  return said && text !== '' ? { kind: said.name, text } : null
}

const UNITS = [['w', 7 * 24 * 60 * 60], ['d', 24 * 60 * 60], ['h', 60 * 60], ['m', 60], ['s', 1]] as const
/** `P2DT12H` as `60h`. Months and years have no fixed length, so they are no duration of ours. */
export function ourDuration(iso: string): string | null {
  const match = /^P(?:(\d{1,6})W)?(?:(\d{1,6})D)?(?:T(?:(\d{1,6})H)?(?:(\d{1,6})M)?(?:(\d{1,6})S)?)?$/i.exec(iso)
  if (!match) return null
  const seconds = UNITS.reduce((sum, [, size], at) => sum + Number(match[at + 1] ?? 0) * size, 0)
  if (seconds === 0) return null
  const [unit, size] = UNITS.slice(1).find(([, one]) => seconds % one === 0)!
  const said = `${seconds / size}${unit}`
  const ms = durationMs(said)
  return ms !== null && ms <= PACKAGE_LIMITS.days * 24 * 60 * 60 * 1000 ? said : null
}
