/**
 * The facts as a file for other programs (docs/agents/knowledge-facts.md, "Take it along"): as JSON, or as GraphML, an open format that programs for graphs read. It is written piece by piece,
 * so a million facts never wait in the memory. Pure.
 */
import { asXml } from '@nexgile/agent-spec/xml'
import type { FactRow } from '../../store/index.ts'
import type { SavedFacts } from './desk.ts'

export const SAVED_FORMATS = ['json', 'graphml'] as const
export type SavedFormat = (typeof SAVED_FORMATS)[number]
export const SAVED_NAME = 'nexgile.facts/v1'

/** A thing, with every name that one of these documents gives it. */
class Things {
  private readonly all = new Map<string, { id: string; kind: string; name: string; also: Set<string> }>()
  /** True: nobody has named it before. */
  add({ id, kind, name, main }: FactRow['from']): boolean {
    const known = this.all.get(id)
    const one = known ?? { id, kind, name: main, also: new Set<string>() }
    if (!known) this.all.set(id, one)
    if (name !== main) one.also.add(name)
    return !known
  }
  *each() {
    for (const { also, ...one } of this.all.values()) yield { ...one, also: [...also] }
  }
}

const factOf = ({ id, from, link, to, words, place, state, byRule, sure, foundAt, document: { name, title, version } }: FactRow) =>
  ({ id, from: from.id, link, to: to.id, words, place, state, byRule, sure, foundAt: foundAt.toISOString(), document: { name, title, version } })

/** Of documents that lie in another system, nobody could say now whether this one may read them. */
const leftOut = (saved: SavedFacts): string => `Something can be missing. Nobody could ask who may read the documents of: ${saved.notAsked().join(', ')}`

/** One fact in each line. The things stand behind them, because only then every name of theirs is known. */
export async function* savedAsJson(saved: SavedFacts): AsyncGenerator<string> {
  const { base, version, at, count, map: { kinds, links } } = saved
  const head = {
    format: SAVED_NAME, base, version, savedAt: at.toISOString(), count,
    kinds: kinds.map(({ id, title }) => ({ id, title })), links: links.map(({ id, title, back, from, to }) => ({ id, title, back, from, to })),
  }
  yield `${JSON.stringify(head).slice(0, -1)},"facts":[`
  const things = new Things()
  let begins = '\n'
  for await (const page of saved.pages()) {
    let piece = ''
    for (const fact of page) {
      things.add(fact.from)
      things.add(fact.to)
      piece += begins + JSON.stringify(factOf(fact))
      begins = ',\n'
    }
    yield piece
  }
  yield '\n],"things":['
  begins = '\n'
  let piece = ''
  for (const thing of things.each()) {
    piece += begins + JSON.stringify(thing)
    begins = ',\n'
    if (piece.length > 100_000) {
      yield piece
      piece = ''
    }
  }
  yield `${piece}\n],"notAsked":${JSON.stringify(saved.notAsked())}}\n`
}

const KEYS = [
  ['name', 'node', 'string'], ['kind', 'node', 'string'], ['label', 'edge', 'string'], ['link', 'edge', 'string'], ['words', 'edge', 'string'], ['document', 'edge', 'string'], ['title', 'edge', 'string'], ['version', 'edge', 'int'],
  ['place', 'edge', 'string'], ['state', 'edge', 'string'], ['by_rule', 'edge', 'boolean'], ['sure', 'edge', 'int'], ['found_at', 'edge', 'string'],
] as const

/** Each thing stands before the first fact that names it. */
export async function* savedAsGraphMl(saved: SavedFacts): AsyncGenerator<string> {
  const { base, version, at, map } = saved
  const [kinds, links] = [new Map(map.kinds.map(({ id, title }) => [id, title])), new Map(map.links.map(({ id, title }) => [id, title]))]
  const data = (key: (typeof KEYS)[number][0], value: string | number | boolean | null): string => (value === null ? '' : `<data key="${key}">${asXml(String(value))}</data>`)
  yield [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<graphml xmlns="http://graphml.graphdrawing.org/xmlns" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://graphml.graphdrawing.org/xmlns http://graphml.graphdrawing.org/xmlns/1.0/graphml.xsd">',
    `<desc>${asXml(`${base.title}, version ${version}, saved at ${at.toISOString()}`)}</desc>`,
    ...KEYS.map(([id, side, type]) => `<key id="${id}" for="${side}" attr.name="${id}" attr.type="${type}"/>`),
    '<graph id="facts" edgedefault="directed">', '',
  ].join('\n')
  const things = new Things()
  for await (const page of saved.pages()) {
    let piece = ''
    for (const fact of page) {
      for (const side of [fact.from, fact.to]) if (things.add(side)) piece += `<node id="t${side.id}">${data('name', side.main)}${data('kind', kinds.get(side.kind) ?? side.kind)}</node>\n`
      const { document: { name, title, version: its }, link, words, place, state, byRule, sure, foundAt } = fact
      piece += `<edge id="f${fact.id}" source="t${fact.from.id}" target="t${fact.to.id}">${data('label', links.get(link) ?? link)}${data('link', link)}${data('words', words)}${data('document', name)}${data('title', title)}${data('version', its)}${data('place', place)}${data('state', state)}${data('by_rule', byRule)}${data('sure', sure)}${data('found_at', foundAt.toISOString())}</edge>\n`
    }
    yield piece
  }
  yield `</graph>\n${saved.notAsked().length === 0 ? '' : `<!-- ${asXml(leftOut(saved)).replaceAll('--', '- -')} -->\n`}</graphml>\n`
}
