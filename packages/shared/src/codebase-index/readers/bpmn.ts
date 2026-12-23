/**
 * A process of BPMN 2.0 in words (CIX-8): its steps in the order they happen, numbered, with who does each of them;
 * the decisions with the condition of every way out of them; the timers, messages and errors that change its course;
 * and the steps of a subprocess below its own (`4.1`). Each pool is a process of its own. What only draws the diagram
 * is left out.
 *
 * The steps come in the order of the flow from the start events, not in the order of the file: a step stands before
 * every step it leads to, except where the process goes back.
 *
 * The attributes that Camunda, Zeebe, Flowable, Activiti and jBPM add (who does a task, which code or decision it calls)
 * are read too. Browser-safe and free of Node imports.
 */
import { attributesOf, childOf, childrenOf, textOf, type XmlElement } from '../xml-elements.ts'
import { durationWords, timerWords } from './durations.ts'
import { nameLine, oneLine, plainExpression, RulesWriter, type RulesText } from './rules-text.ts'

const TASKS = new Map([
  ['task', 'task'], ['userTask', 'user task'], ['manualTask', 'manual task'], ['serviceTask', 'service task'], ['sendTask', 'send task'],
  ['receiveTask', 'receive task'], ['scriptTask', 'script task'], ['businessRuleTask', 'business rule task'], ['callActivity', 'call activity'],
])
const SUBPROCESSES = new Map([['subProcess', 'subprocess'], ['transaction', 'transaction'], ['adHocSubProcess', 'subprocess, its steps in any order']])
const GATEWAYS = new Map([
  ['exclusiveGateway', 'Decision'], ['inclusiveGateway', 'Decision, every way whose condition holds'], ['complexGateway', 'Decision'],
  ['parallelGateway', 'At the same time'], ['eventBasedGateway', 'Whichever happens first'],
])
const EVENTS = new Map([
  ['startEvent', 'Start'], ['endEvent', 'End'], ['intermediateCatchEvent', 'Wait'], ['intermediateThrowEvent', 'Event'], ['implicitThrowEvent', 'Event'],
  ['boundaryEvent', 'Meanwhile'],
])

/** The gateways where a way without a condition is taken when no other one is. */
const DECIDING: ReadonlySet<string> = new Set(['exclusiveGateway', 'inclusiveGateway', 'complexGateway'])

const isNode = (name: string): boolean => TASKS.has(name) || SUBPROCESSES.has(name) || GATEWAYS.has(name) || EVENTS.has(name)

/** Subprocesses inside each other that are written out. */
const NESTED_MAX = 12

interface Flow {
  element: XmlElement
  name: string
  target: string
  /** Without what marks it as an expression; '' for none. */
  condition: string
}

interface Node {
  id: string
  kind: string
  name: string
  element: XmlElement
  attributes: Map<string, string>
  flows: Flow[]
  /** The events on its border, with the attributes and flows of their own. */
  border: Node[]
  /** `4.2`; '' until the order is known. */
  number: string
}

/** What is said once in a file and named by its id. */
interface Shared {
  /** Messages, signals, errors and escalations: their name, with the code. */
  named: Map<string, string>
  /** The lane of a step, by the step's id. */
  lanes: Map<string, string>
  /** What a step sends or receives across pools, by its id. */
  messages: Map<string, string[]>
  /** The notes drawn beside an element, by its id. */
  notes: Map<string, Note[]>
}

interface Note {
  text: string
  element: XmlElement
}

const at = (a: Map<string, string>, ...names: string[]): string => names.map(n => a.get(n) ?? '').find(v => v !== '') ?? ''

export function readBpmn(root: XmlElement): RulesText {
  const writer = new RulesWriter()
  const shared: Shared = { named: new Map(), lanes: new Map(), messages: new Map(), notes: new Map() }
  /** The pool of each process, by the process's id. */
  const pools = new Map<string, string>()
  const partners = new Map<string, string>()
  const loose: Note[] = []
  for (const element of root.children) {
    const a = attributesOf(element)
    if (/^(?:message|signal|error|escalation)$/.test(element.name)) {
      const code = at(a, 'errorCode', 'escalationCode')
      shared.named.set(at(a, 'id'), nameLine(`"${at(a, 'name') || code || at(a, 'id')}"${code && at(a, 'name') ? ` (${code})` : ''}`))
    }
    if (element.name !== 'collaboration') continue
    for (const participant of childrenOf(element, 'participant')) {
      const p = attributesOf(participant)
      partners.set(at(p, 'id'), nameLine(at(p, 'name') || at(p, 'id')))
      if (at(p, 'name')) pools.set(localId(at(p, 'processRef')), nameLine(at(p, 'name')))
    }
    loose.push(...readNotes(element, shared))
  }
  const processes = childrenOf(root, 'process')
  const names = new Map(partners)
  const collect = (of: XmlElement, depth: number) => {
    for (const child of of.children) {
      if (!isNode(child.name)) continue
      const a = attributesOf(child)
      names.set(at(a, 'id'), nameLine(at(a, 'name') || at(a, 'id')))
      if (depth < NESTED_MAX) collect(child, depth + 1)
    }
  }
  for (const process of processes) {
    collect(process, 0)
    const id = at(attributesOf(process), 'id')
    names.set(id, pools.get(id) ?? nameLine(at(attributesOf(process), 'name') || id))
  }
  for (const flow of childrenOf(childOf(root, 'collaboration'), 'messageFlow')) {
    const a = attributesOf(flow)
    const [from, to] = [at(a, 'sourceRef'), at(a, 'targetRef')]
    const what = at(a, 'name') ? `"${nameLine(at(a, 'name'))}"` : 'a message'
    const add = (id: string, text: string) => shared.messages.set(id, [...(shared.messages.get(id) ?? []), text])
    add(from, `sends ${what} to ${names.get(to) ?? to}`)
    add(to, `receives ${what} from ${names.get(from) ?? from}`)
  }
  for (const process of processes) writeProcess(writer, process, pools, shared)
  if (processes.length > 0) for (const note of loose) writer.add(`Note: ${note.text}`, note.element.line, note.element.end)
  return writer.result('BPMN')
}

/** A reference without the prefix of its document. */
const localId = (ref: string): string => ref.slice(ref.indexOf(':') + 1)

function writeProcess(writer: RulesWriter, process: XmlElement, pools: ReadonlyMap<string, string>, shared: Shared): void {
  const a = attributesOf(process)
  const id = at(a, 'id')
  const pool = pools.get(id)
  const name = nameLine(at(a, 'name')) || pool || id || 'without a name'
  const more = [id && `id ${id}`, pool && pool !== name && `pool ${pool}`, at(a, 'isExecutable') === 'false' && 'not executable'].filter(Boolean).join(', ')
  writer.entry('process', `## Process "${name}"${more ? ` (${more})` : ''}`, { name, id: id || null, from: process.line, to: process.end })
  const said = documentationOf(process)
  if (said) writer.add(said.text, said.element.line, said.element.end)
  const lanes: string[] = []
  readLanes(process, shared, lanes)
  if (lanes.length > 0) writer.add(`Who takes part: ${lanes.join(', ')}.`, childOf(process, 'laneSet')!.line, childOf(process, 'laneSet')!.end)
  writer.headEnds()
  const count = writeSteps(writer, process, '', name, shared, 0)
  if (count === 0) writer.add('The process has no steps.', process.line, process.end)
}

function documentationOf(element: XmlElement): { text: string; element: XmlElement } | null {
  const found = childOf(element, 'documentation')
  return found?.text ? { text: oneLine(found.text), element: found } : null
}

/** The names of the lanes, and which steps are in each: in the innermost one. */
function readLanes(of: XmlElement, shared: Shared, names: string[]): void {
  for (const set of of.children) {
    if (set.name !== 'laneSet' && set.name !== 'childLaneSet') continue
    for (const lane of childrenOf(set, 'lane')) {
      const name = nameLine(at(attributesOf(lane), 'name', 'id'))
      const steps = childrenOf(lane, 'flowNodeRef')
      if (steps.length > 0 && name && !names.includes(name)) names.push(name)
      for (const step of steps) shared.lanes.set(step.text, name)
      readLanes(lane, shared, names)
    }
  }
}

/** Keeps the notes of a diagram by the element that each is tied to, and returns those without a tie. */
function readNotes(of: XmlElement, shared: Shared): Note[] {
  const notes = new Map(childrenOf(of, 'textAnnotation').map(n => [at(attributesOf(n), 'id'), { text: oneLine(textOf(n, 'text')), element: n }] as const))
  if (notes.size === 0) return []
  const tied = new Set<string>()
  const tie = (id: string, note: string) => {
    tied.add(note)
    shared.notes.set(id, [...(shared.notes.get(id) ?? []), notes.get(note)!])
  }
  for (const association of childrenOf(of, 'association')) {
    const a = attributesOf(association)
    const [from, to] = [at(a, 'sourceRef'), at(a, 'targetRef')]
    if (notes.has(to)) tie(from, to)
    else if (notes.has(from)) tie(to, from)
  }
  return [...notes].filter(([id, note]) => !tied.has(id) && note.text).map(([, note]) => note)
}

/** Writes the steps of a process or subprocess; returns how many there are. */
function writeSteps(writer: RulesWriter, scope: XmlElement, prefix: string, process: string, shared: Shared, depth: number): number {
  const loose = readNotes(scope, shared)
  const nodes = nodesOf(scope)
  const { order, started } = inOrder(nodes)
  // a gateway that only brings ways together again is no step: what leads to it leads to what comes after it
  const steps = order.filter(n => !isMerge(n))
  steps.forEach((n, i) => (n.number = `${prefix}${i + 1}`))
  const indent = '  '.repeat(depth)
  const position = new Map(steps.map((n, i) => [n, i]))
  const lost = steps.findIndex(n => !started.has(n))
  steps.forEach((node, i) => {
    if (i === lost) writer.add(`${indent}No way from a start leads to the steps below.`, node.element.line)
    writeStep(writer, node, { nodes, steps, position, i, indent, process, shared, depth })
  })
  for (const note of loose) writer.add(`${indent}Note: ${note.text}`, note.element.line, note.element.end)
  return steps.length
}

/** The steps of a scope by their id, each with its flows and the events on its border. */
function nodesOf(scope: XmlElement): Map<string, Node> {
  const nodes = new Map<string, Node>()
  let unnamed = 0
  for (const element of scope.children) {
    if (!isNode(element.name)) continue
    const attributes = attributesOf(element)
    const id = at(attributes, 'id') || `(${++unnamed})`
    nodes.set(id, { id, kind: element.name, name: nameLine(at(attributes, 'name')), element, attributes, flows: [], border: [], number: '' })
  }
  for (const element of childrenOf(scope, 'sequenceFlow')) {
    const a = attributesOf(element)
    const from = nodes.get(at(a, 'sourceRef'))
    const target = at(a, 'targetRef')
    if (!from || !nodes.has(target)) continue
    from.flows.push({ element, name: nameLine(at(a, 'name')), target, condition: plainExpression(textOf(element, 'conditionExpression')) })
  }
  // the way that is taken when no condition holds comes last
  for (const node of nodes.values()) {
    const otherwise = node.attributes.get('default')
    const rank = (f: Flow) => Number(otherwise !== undefined && attributeOf(f.element, 'id') === otherwise)
    node.flows.sort((x, y) => rank(x) - rank(y))
  }
  for (const node of nodes.values()) if (node.kind === 'boundaryEvent') nodes.get(at(node.attributes, 'attachedToRef'))?.border.push(node)
  // `link` events: one that throws goes on at the one that catches, by the name of the link
  const caught = new Map<string, string>()
  for (const node of nodes.values()) if (node.kind === 'intermediateCatchEvent') for (const l of childrenOf(node.element, 'linkEventDefinition')) caught.set(at(attributesOf(l), 'name') || node.name, node.id)
  for (const node of nodes.values()) {
    if (node.kind !== 'intermediateThrowEvent') continue
    for (const l of childrenOf(node.element, 'linkEventDefinition')) {
      const target = caught.get(at(attributesOf(l), 'name') || node.name)
      if (target) node.flows.push({ element: l, name: '', target, condition: '' })
    }
  }
  return nodes
}

/** Whether a node only brings ways together. */
function isMerge(node: Node): boolean {
  return (node.kind === 'exclusiveGateway' || node.kind === 'inclusiveGateway') && node.flows.length === 1 && !node.name && !node.flows[0]!.condition
}

/** An event on the border of a step that is there: written below that step. */
const isOnBorder = (node: Node, nodes: ReadonlyMap<string, Node>): boolean => node.kind === 'boundaryEvent' && nodes.has(at(node.attributes, 'attachedToRef'))

/** Whether a step waits for something that can happen at any time, or for its undoing: no way leads to it, and it is not lost. */
const standsAlone = (node: Node): boolean => at(node.attributes, 'triggeredByEvent') === 'true' || at(node.attributes, 'isForCompensation') === 'true'

/**
 * The nodes of a scope as they follow each other, and those that a start leads to. The order is the reverse of the one
 * in which a walk along the flows leaves the nodes; it is made without a call for each of them, for there can be thousands.
 */
function inOrder(nodes: ReadonlyMap<string, Node>): { order: Node[]; started: Set<Node> } {
  const all = [...nodes.values()].filter(n => !isOnBorder(n, nodes))
  const after = (n: Node): Node[] =>
    [...n.flows, ...n.border.flatMap(b => b.flows)].map(f => nodes.get(f.target)!).filter(next => !isOnBorder(next, nodes))
  const reached = new Set<Node>()
  const order: Node[] = []
  const walk = (from: Node) => {
    if (reached.has(from)) return
    reached.add(from)
    const left: Node[] = []
    const open = [{ node: from, next: after(from) }]
    while (open.length > 0) {
      const top = open[open.length - 1]!
      // the last way first: it is left first, and so stands last when the order is turned around
      const next = top.next.pop()
      if (!next) left.push(open.pop()!.node)
      else if (!reached.has(next)) {
        reached.add(next)
        open.push({ node: next, next: after(next) })
      }
    }
    order.push(...left.reverse())
  }
  const led = new Set(all.flatMap(after))
  const first = all.filter(n => n.kind === 'startEvent')
  if (first.length === 0) first.push(...all.filter(n => !led.has(n) && !standsAlone(n)))
  // a ring without a start: any of its steps is as good as another
  if (first.length === 0) first.push(...all.slice(0, 1))
  first.forEach(walk)
  all.filter(standsAlone).forEach(walk)
  const started = new Set(reached)
  all.forEach(walk)
  return { order, started }
}

interface StepContext {
  nodes: ReadonlyMap<string, Node>
  steps: readonly Node[]
  position: ReadonlyMap<Node, number>
  i: number
  indent: string
  process: string
  shared: Shared
  depth: number
}

function writeStep(writer: RulesWriter, node: Node, c: StepContext): void {
  const { element } = node
  const pad = `${c.indent}   `
  const own = ownLines(node)
  const step = `${c.indent}${node.number}. ${stepText(node, c)}`
  if (childOf(element, 'timerEventDefinition')) writer.rule(step, own.from, own.to)
  else writer.add(step, own.from, own.to)
  const said = documentationOf(element)
  if (said) writer.add(`${pad}${said.text}`, said.element.line, said.element.end)
  for (const note of c.shared.notes.get(node.id) ?? []) writer.add(`${pad}Note: ${note.text}`, note.element.line, note.element.end)
  for (const message of c.shared.messages.get(node.id) ?? []) writer.add(`${pad}It ${message}.`, own.from, own.from)
  if (SUBPROCESSES.has(node.kind) && c.depth < NESTED_MAX) writeSteps(writer, element, `${node.number}.`, c.process, c.shared, c.depth + 1)
  writeWays(writer, node, c, pad)
  for (const event of node.border) {
    const { text, timer } = eventText(event, c.shared)
    const goes = event.flows.map(f => goesTo(f, c)).join(', and ') || 'nothing follows'
    const stays = at(event.attributes, 'cancelActivity') === 'false' ? ', while the step goes on' : ', and the step ends'
    const line = `${pad}- ${event.name && `${event.name}: `}${text || 'on an event'}${stays}: ${goes} [${event.id}]`
    if (timer) writer.rule(line, event.element.line, event.element.end)
    else writer.add(line, event.element.line, event.element.end)
  }
}

/** The lines of a step without those of the steps inside it. */
function ownLines(node: Node): { from: number; to: number } {
  const { line, end } = node.element
  if (!SUBPROCESSES.has(node.kind)) return { from: line, to: end }
  return { from: line, to: line + node.element.tag.split('\n').length - 1 }
}

/** What a step is, who does it and with what. */
function stepText(node: Node, c: StepContext): string {
  const { kind, name, id, attributes: a } = node
  const ref = `[${id}]`
  if (GATEWAYS.has(kind)) {
    const word = GATEWAYS.get(kind)!
    if (kind === 'parallelGateway' && node.flows.length < 2) return `Wait until all ways that lead here are done${name ? `: ${name}` : ''} ${ref}`
    return `${word}${name ? `: ${name}` : ''} ${ref}`
  }
  if (EVENTS.has(kind)) {
    const { text } = eventText(node, c.shared)
    return `${EVENTS.get(kind)}${name ? `: ${name}` : ''}${text ? `${name ? ', ' : ': '}${text}` : ''} ${ref}`
  }
  const what = [TASKS.get(kind) ?? SUBPROCESSES.get(kind)!, id]
  if (at(a, 'triggeredByEvent') === 'true') what[0] = 'subprocess that its start event starts at any time'
  if (at(a, 'isForCompensation') === 'true') what[0] += ', undoes a step'
  const more = [...repeats(node.element), ...doneBy(node, c.shared), ...calls(node)]
  return `${name || 'Step without a name'} [${what.join(', ')}]${more.length > 0 ? ` (${more.join('; ')})` : ''}`
}

/** Once for each of a list, or again while a condition holds. */
function repeats(element: XmlElement): string[] {
  const many = childOf(element, 'multiInstanceLoopCharacteristics')
  if (many) {
    const a = attributesOf(many)
    const zeebe = childOf(many, 'extensionElements', 'loopCharacteristics')
    const of = at(a, 'collection') || (zeebe && at(attributesOf(zeebe), 'inputCollection')) || textOf(many, 'loopDataInputRef')
    const times = plainExpression(textOf(many, 'loopCardinality'))
    const until = plainExpression(textOf(many, 'completionCondition'))
    const how = at(a, 'isSequential') === 'true' ? 'one after the other' : 'at the same time'
    return [`${of ? `once for each of ${plainExpression(of)}` : times ? `${times} times` : 'several times'}, ${how}${until ? `, until ${until}` : ''}`]
  }
  const loop = childOf(element, 'standardLoopCharacteristics')
  if (!loop) return []
  const condition = plainExpression(textOf(loop, 'loopCondition'))
  const max = at(attributesOf(loop), 'loopMaximum')
  return [`again ${condition ? `while ${condition}` : 'and again'}${max ? `, at most ${max} times` : ''}`]
}

/** Who does a step: its lane, and whom the file gives it to. */
function doneBy(node: Node, shared: Shared): string[] {
  const a = node.attributes
  const assignment = childOf(node.element, 'extensionElements', 'assignmentDefinition')
  const b = assignment ? attributesOf(assignment) : new Map<string, string>()
  const lane = shared.lanes.get(node.id)
  const owners = node.element.children
    .filter(o => /^(?:potentialOwner|humanPerformer|performer)$/.test(o.name))
    .map(o => plainExpression(textOf(o, 'resourceAssignmentExpression', 'formalExpression')))
    .filter(Boolean)
  const said: Array<[string, string]> = [
    ['lane', lane ?? ''],
    ['assigned to', at(a, 'assignee') || at(b, 'assignee')],
    ['group', at(a, 'candidateGroups') || at(b, 'candidateGroups')],
    ['one of', at(a, 'candidateUsers') || at(b, 'candidateUsers')],
    ['assigned to', owners.join(', ')],
    ['due', at(a, 'dueDate') || attributeOf(childOf(node.element, 'extensionElements', 'taskSchedule'), 'dueDate')],
  ]
  return said.filter(([, who]) => who).map(([word, who]) => `${word} ${word === 'due' ? durationWords(plainExpression(who)) : plainExpression(who)}`)
}

const attributeOf = (element: XmlElement | undefined, name: string): string => (element ? at(attributesOf(element), name) : '')

/** What a step calls: another process, a decision, code, a script. */
function calls(node: Node): string[] {
  const { element, attributes: a } = node
  const extension = (name: string, attribute: string) => attributeOf(childOf(element, 'extensionElements', name), attribute)
  const field = (name: string) => {
    const found = childrenOf(childOf(element, 'extensionElements'), 'field').find(f => at(attributesOf(f), 'name') === name)
    return found ? textOf(found, 'string') || at(attributesOf(found), 'stringValue') : ''
  }
  const out: Array<[string, string]> = []
  if (node.kind === 'callActivity') out.push(['calls process', at(a, 'calledElement') || extension('calledElement', 'processId')])
  out.push(['asks decision', at(a, 'decisionRef') || extension('calledDecision', 'decisionId') || field('decisionTableReferenceKey')])
  out.push(['runs the rules of group', at(a, 'ruleFlowGroup')])
  out.push(['runs', at(a, 'class', 'delegateExpression', 'expression') || extension('taskDefinition', 'type') || at(a, 'topic')])
  const script = textOf(element, 'script') || extension('script', 'expression')
  if (script) out.push([`script${at(a, 'scriptFormat') ? ` (${at(a, 'scriptFormat')})` : ''}`, script])
  return out.filter(([, what]) => what).map(([word, what]) => `${word} ${plainExpression(what)}`)
}

/** What makes an event happen, or what it makes happen. */
function eventText(node: Node, shared: Shared): { text: string; timer: boolean } {
  const throws = node.kind === 'endEvent' || node.kind === 'intermediateThrowEvent'
  const out: string[] = []
  let timer = false
  for (const definition of node.element.children) {
    const a = attributesOf(definition)
    const named = (ref: string) => {
      const id = localId(at(a, ref))
      return id ? ` ${shared.named.get(id) ?? `"${id}"`}` : ''
    }
    switch (definition.name) {
      case 'timerEventDefinition':
        timer = true
        out.push(timerWords(textOf(definition, 'timeDuration'), textOf(definition, 'timeDate'), textOf(definition, 'timeCycle')))
        break
      case 'messageEventDefinition':
        out.push(throws ? `sends the message${named('messageRef')}` : `on the message${named('messageRef')}`)
        break
      case 'signalEventDefinition':
        out.push(throws ? `sends the signal${named('signalRef')}` : `on the signal${named('signalRef')}`)
        break
      case 'errorEventDefinition':
        out.push(throws ? `ends with the error${named('errorRef')}` : `on ${named('errorRef') ? `the error${named('errorRef')}` : 'any error'}`)
        break
      case 'escalationEventDefinition':
        out.push(throws ? `escalates${named('escalationRef')}` : `on the escalation${named('escalationRef')}`)
        break
      case 'conditionalEventDefinition':
        out.push(`as soon as ${plainExpression(textOf(definition, 'condition')) || 'its condition holds'}`)
        break
      case 'compensateEventDefinition':
        out.push(throws ? 'undoes what was done' : 'when the step is undone')
        break
      case 'cancelEventDefinition':
        out.push(throws ? 'cancels the transaction' : 'when the transaction is cancelled')
        break
      case 'terminateEventDefinition':
        out.push('everything of the process stops')
        break
    }
  }
  return { text: out.join(' or '), timer }
}

/** The step that a flow leads to, past the gateways that only bring ways together. */
function targetOf(flow: Flow, nodes: ReadonlyMap<string, Node>): Node {
  let node = nodes.get(flow.target)!
  for (const seen = new Set<Node>(); isMerge(node) && !seen.has(node); node = nodes.get(node.flows[0]!.target)!) seen.add(node)
  return node
}

/** `go to 6. Ship the order`, or back to an earlier step. */
function goesTo(flow: Flow, c: StepContext): string {
  const node = targetOf(flow, c.nodes)
  const back = (c.position.get(node) ?? 0) <= c.i ? 'back ' : ''
  return `go ${back}to ${node.number || node.id}${node.name ? `. ${node.name}` : ''}`
}

/** The ways out of a step: each condition with where it leads, and where it goes when that is not the next step. */
function writeWays(writer: RulesWriter, node: Node, c: StepContext, pad: string): void {
  const { flows } = node
  const line = (of: Flow): [number, number] => [of.element.line, of.element.end]
  if (flows.some(f => f.condition) || (flows.length > 1 && DECIDING.has(node.kind))) {
    const said = flows.map(flow => {
      const label = flow.name && `"${flow.name}"`
      const isDefault = attributeOf(flow.element, 'id') !== '' && attributeOf(flow.element, 'id') === node.attributes.get('default')
      const [word, more] = flow.condition ? [`If ${flow.condition}`, label] : label && !isDefault ? [`If ${label}`, ''] : ['Otherwise', label]
      const text = `${word}${more && ` (${more})`}: ${goesTo(flow, c)}`
      if (word === 'Otherwise') writer.add(`${pad}- ${text}`, ...line(flow))
      else writer.rule(`${pad}- ${text}`, ...line(flow))
      return text
    })
    writer.points.push({ name: node.name || node.id, entry: c.process, line: node.element.line, text: said.join('; ') })
  } else if (flows.length > 1) {
    for (const flow of flows) writer.add(`${pad}- ${flow.name && `"${flow.name}": `}${goesTo(flow, c)}`, ...line(flow))
  } else if (flows.length === 1) {
    if (targetOf(flows[0]!, c.nodes) !== c.steps[c.i + 1]) writer.add(`${pad}Then ${goesTo(flows[0]!, c)}`, ...line(flows[0]!))
  } else if (node.kind !== 'endEvent' && !standsAlone(node)) writer.add(`${pad}Nothing follows.`, node.element.line)
}
