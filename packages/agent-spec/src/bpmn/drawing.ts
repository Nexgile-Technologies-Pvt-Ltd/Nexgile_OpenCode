/** What a BPMN file draws: its nodes and lines, by their ids, without any meaning for us yet. BPMN 2.0.2, https://www.omg.org/spec/BPMN/2.0.2. */
import { attributeOf, type XmlElement } from '../xml/read.ts'

export interface Line {
  id: string
  from: string
  to: string
  title: string
  /** The words of its condition. Empty: it has none. */
  when: string
}
export interface Node {
  id: string
  /** As the file calls it: `userTask`, `exclusiveGateway`. */
  type: string
  title: string
  description: string
  element: XmlElement
  out: Line[]
  into: Line[]
  /** The lane it stands in, for who does it. */
  lane: string
  /** Events on its edge. */
  edge: Node[]
}
export interface Remark { text: string; about: string | null }
export interface Drawing {
  id: string
  title: string
  description: string
  nodes: Map<string, Node>
  remarks: Remark[]
  /** Kinds of things that say nothing about the order of the work, such as data and stores. */
  passed: Set<string>
}

const NODES = new Set([
  'task', 'userTask', 'manualTask', 'serviceTask', 'sendTask', 'receiveTask', 'scriptTask', 'businessRuleTask', 'callActivity', 'subProcess', 'adHocSubProcess', 'transaction', 'startEvent', 'endEvent',
  'intermediateCatchEvent', 'intermediateThrowEvent', 'exclusiveGateway', 'inclusiveGateway', 'parallelGateway', 'eventBasedGateway', 'complexGateway',
])
/** Beside the nodes: known, and with nothing to say about the order. */
const SILENT = new Set(['documentation', 'extensionElements', 'incoming', 'outgoing', 'laneSet', 'ioSpecification', 'property', 'sequenceFlow', 'association', 'textAnnotation', 'standardLoopCharacteristics', 'multiInstanceLoopCharacteristics', 'monitoring', 'auditing', 'supports'])

export const attribute = (of: XmlElement | undefined, name: string): string => (of && attributeOf(of, name))?.trim() ?? ''
/** Only what belongs to BPMN: a program may put elements of its own beside them. */
const isZoneOf = (element: XmlElement, of: XmlElement): boolean => element.space === of.space
export const oneLine = (text: string): string => text.replaceAll(/\s+/g, ' ').trim()
export const within = (of: XmlElement | undefined, name: string): XmlElement[] => of?.children.filter((one) => one.name === name && isZoneOf(one, of)) ?? []
const documentationOf = (of: XmlElement): string => within(of, 'documentation').map(({ text }) => text.trim()).filter(Boolean).join('\n\n')

/** `of`: a process, or a process inside another one. */
export function drawingOf(of: XmlElement, title: string): Drawing {
  const nodes = new Map<string, Node>()
  const passed = new Set<string>()
  const edges: Array<{ on: string; node: Node }> = []
  const nodeOf = (element: XmlElement): Node => ({ id: attribute(element, 'id'), type: element.name, title: oneLine(attribute(element, 'name')), description: documentationOf(element), element, out: [], into: [], lane: '', edge: [] })
  for (const element of of.children.filter((one) => isZoneOf(one, of))) {
    const id = attribute(element, 'id')
    if (element.name === 'boundaryEvent') edges.push({ on: attribute(element, 'attachedToRef'), node: nodeOf(element) })
    else if (NODES.has(element.name) && id !== '' && !nodes.has(id)) nodes.set(id, nodeOf(element))
    else if (!SILENT.has(element.name)) passed.add(element.name)
  }
  const byEdge = new Map(edges.map(({ node }) => [node.id, node]))
  for (const { on, node } of edges) nodes.get(on)?.edge.push(node)

  for (const element of within(of, 'sequenceFlow')) {
    const [from, to] = [attribute(element, 'sourceRef'), attribute(element, 'targetRef')]
    const [source, target] = [nodes.get(from) ?? byEdge.get(from), nodes.get(to)]
    if (!source || !target) continue
    const line: Line = { id: attribute(element, 'id'), from, to, title: oneLine(attribute(element, 'name')), when: oneLine(within(element, 'conditionExpression')[0]?.text ?? '') }
    source.out.push(line)
    target.into.push(line)
  }
  const lanes = (set: XmlElement): void => {
    for (const lane of within(set, 'lane')) {
      for (const { text } of within(lane, 'flowNodeRef')) {
        const node = nodes.get(text.trim())
        if (node) node.lane = oneLine(attribute(lane, 'name'))
      }
      // a lane in a lane says it more exactly
      for (const inner of within(lane, 'childLaneSet')) lanes(inner)
    }
  }
  for (const set of within(of, 'laneSet')) lanes(set)
  return { id: attribute(of, 'id'), title: title || oneLine(attribute(of, 'name')), description: documentationOf(of), nodes, remarks: remarksOf([of], (id) => nodes.has(id)), passed }
}

/** Words that somebody wrote beside the drawing, and the node that each belongs to. */
export function remarksOf(places: readonly XmlElement[], isNode: (id: string) => boolean): Remark[] {
  const lines = places.flatMap((place) => within(place, 'association')).map((element) => [attribute(element, 'sourceRef'), attribute(element, 'targetRef')] as const)
  return places.flatMap((place) => within(place, 'textAnnotation')).flatMap((element) => {
    const text = within(element, 'text')[0]?.text.trim() ?? ''
    if (text === '') return []
    const id = attribute(element, 'id')
    const about = lines.flatMap(([from, to]) => (from === id ? [to] : to === id ? [from] : [])).find(isNode)
    return [{ text, about: about ?? null }]
  })
}
