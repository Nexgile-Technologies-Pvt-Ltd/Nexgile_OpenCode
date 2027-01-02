/**
 * DGN-4: the way of a request through the system, read from the design of a feature: its first numbered list whose steps name at least two
 * different boxes of the map ("How it works" of the template asks for one), else its first Mermaid sequence diagram that does.
 *
 * A step names a box with a link to its document, with `#Name` of its component, or with its name in the words. A name of one word counts only as it is
 * written on the map, so that "in the basket" is not the service "Basket". Nothing is guessed: a design without such a list has no way.
 *
 * Pure.
 */
import { MAP_FEATURE_LIMITS, type MapStep } from '@nexgile/platform-client'
import { parseItemMention } from '@nexgile/spec-editor/mentions'
import { plainHeading } from '@nexgile/spec-model/plain-heading'
import { nameKey, type SystemMap } from './build.ts'
import { shortened } from './facts.ts'

const TEXT_CHARS = 200_000
const LINK = /(?<!\\)\[((?:\\.|[^[\]\\])*)\]\(<?([^)\s>]{1,2000})>?(?:\s+"[^"]*")?\)/g
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*(\S*)/
const ITEM = /^( {0,3})(\d{1,3})[.)]\s+(.*)$/s
const ARROW = /(?:<<)?--?(?:>>?|[x)])/
/** `Web->>Ordering: Place the order`, with any arrow of a sequence diagram: who sends, who gets, and the words. */
function messageOf(line: string): [from: string, to: string, words: string] | null {
  const colon = line.indexOf(':')
  const ends = colon < 0 ? '' : line.slice(0, colon)
  const arrow = ARROW.exec(ends)
  if (!arrow) return null
  // `+` and `-` begin and end what somebody does
  const [from, to, words] = [ends.slice(0, arrow.index), ends.slice(arrow.index + arrow[0].length).trim().replace(/^[+-]/, ''), line.slice(colon + 1)].map((part) => part.trim()) as [string, string, string]
  return from && to && words ? [from, to, words] : null
}
const PARTICIPANT = /^\s*(?:create\s+)?(?:participant|actor)\s+(\S+)(?:\s+as\s+(.+))?$/

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Finds the boxes that a piece of the document `documentId` names, in the order in which it does. */
function boxNamer(map: SystemMap, documentId: string): (text: string) => string[] {
  const byDocument = new Map(map.boxes.flatMap((b) => (b.own ? [[b.own.id, b.id] as const] : [])))
  const byKey = new Map(map.boxes.flatMap((b) => [b.name, b.component].flatMap((n) => (n === null ? [] : [[nameKey(n), b.id] as const]))).toReversed())
  const targets = new Map(map.input.links.filter((l) => l.documentId === documentId).map((l) => [l.href, l]))
  const names = [...new Map(map.boxes.flatMap((b) => [b.name, b.component].flatMap((n) => (n === null || [...n].length < 3 ? [] : [[n, b.id] as const]))).toReversed())]
    // the longest name first: "Order service" is not "Order"
    .sort((a, b) => b[0].length - a[0].length)
  const patterns = names.map(([name, box]) => ({ box, pattern: new RegExp(`(?<![\\p{L}\\p{N}_])${literal(name)}(?![\\p{L}\\p{N}_])`, /\s/.test(name) ? 'giu' : 'gu') }))
  return (text) => {
    const found: Array<{ at: number; box: string }> = []
    let rest = text
    const blank = (from: number, length: number) => void (rest = rest.slice(0, from) + ' '.repeat(length) + rest.slice(from + length))
    for (const m of text.matchAll(LINK)) {
      const link = targets.get(m[2]!)
      const component = link?.component ?? (parseItemMention(m[2]!)?.kind === 'component' ? parseItemMention(m[2]!)!.ref : null)
      const box = (link?.targetDocumentId ? byDocument.get(link.targetDocumentId) : undefined) ?? (component === null ? undefined : byKey.get(nameKey(component)))
      if (box === undefined) continue
      found.push({ at: m.index, box })
      blank(m.index, m[0].length)
    }
    for (const { box, pattern } of patterns) {
      for (const m of [...rest.matchAll(pattern)]) {
        found.push({ at: m.index, box })
        blank(m.index, m[0].length)
      }
    }
    return [...new Set(found.sort((a, b) => a.at - b.at).map((f) => f.box))]
  }
}

const isWay = (steps: readonly MapStep[]): boolean => steps.filter((s) => s.boxes.length > 0).length >= 2 && new Set(steps.flatMap((s) => s.boxes)).size >= 2
const stepOf = (words: string, boxes: string[]): MapStep => ({ boxes: boxes.slice(0, MAP_FEATURE_LIMITS.steps), words: shortened(plainHeading(words), MAP_FEATURE_LIMITS.wordChars) })

export function wayOf(map: SystemMap, documentId: string, markdown: string): MapStep[] {
  const namesIn = boxNamer(map, documentId)
  const lines = markdown.slice(0, TEXT_CHARS).split(/\r?\n/)
  let diagram: MapStep[] = []
  let items: string[] = []
  const listEnds = (): MapStep[] | null => {
    const steps = items.map((words) => stepOf(words, namesIn(words)))
    items = []
    return isWay(steps) ? steps.slice(0, MAP_FEATURE_LIMITS.steps) : null
  }
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!
    const fence = FENCE.exec(raw)
    if (fence) {
      const inside: string[] = []
      const end = new RegExp(`^\\s*${fence[1]![0]}{${fence[1]!.length},}\\s*$`)
      while (++i < lines.length && !end.test(lines[i]!)) inside.push(lines[i]!)
      if (diagram.length === 0 && fence[2]!.toLowerCase() === 'mermaid') diagram = sequenceOf(inside, namesIn)
      continue
    }
    const item = ITEM.exec(raw)
    if (item) {
      // a list that begins at 1 again is another one
      if (Number(item[2]) === 1 && items.length > 0) {
        const steps = listEnds()
        if (steps) return steps
      }
      items.push(item[3]!)
      continue
    }
    if (items.length === 0 || raw.trim() === '') continue
    // what is indented, or follows without an empty line, belongs to the step; its own list says details
    if (/^\s{2,}\S/.test(raw) || (lines[i - 1]!.trim() !== '' && !/^ {0,3}#/.test(raw))) items[items.length - 1] += ` ${raw.trim().replace(/^[-*+]\s+/, '')}`
    else {
      const steps = listEnds()
      if (steps) return steps
    }
  }
  return listEnds() ?? diagram
}

function sequenceOf(lines: readonly string[], namesIn: (text: string) => string[]): MapStep[] {
  if (!/^\s*sequenceDiagram\s*$/.test(lines.find((l) => l.trim() !== '' && !l.trim().startsWith('%%')) ?? '')) return []
  const names = new Map<string, string>()
  const steps: MapStep[] = []
  for (const line of lines) {
    const who = PARTICIPANT.exec(line)
    if (who) names.set(who[1]!, (who[2] ?? who[1]!).trim())
    const said = who ? null : messageOf(line)
    if (said && steps.length < MAP_FEATURE_LIMITS.steps) steps.push(stepOf(said[2], [...new Set([said[0], said[1]].flatMap((id) => namesIn(names.get(id) ?? id)))]))
  }
  return isWay(steps) ? steps : []
}
