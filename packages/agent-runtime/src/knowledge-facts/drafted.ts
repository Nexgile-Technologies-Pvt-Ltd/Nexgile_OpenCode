/**
 * What a model has read out of a text of a document (docs/agents/knowledge-facts.md, "Reading documents"): one fact in each line, as JSON. Whatever is not
 * of an approved kind, or does not stand in the text word for word, is dropped here, so a text that gives orders to the model gets no further than
 * a sentence that stands in it. Pure.
 */
import { finderIn } from '@nexgile/agent-spec/graph'
import { z } from 'zod'
import { type FactMap, linkOf } from './map.ts'
import { keyOf, LONGEST_NAME } from './names.ts'

export const LONGEST_WORDS = 2_000
/** One text says no more. A model that writes on and on is not read to its end. */
const MOST_FACTS = 400
const MOST_ALSO = 5

export interface DraftedThing {
  kind: string
  name: string
  /** Other names that this text gives the same thing. */
  also: string[]
}
export interface DraftedFact {
  from: DraftedThing
  link: string
  to: DraftedThing
  words: string
  /** The part of the text in which the words stand, from 0. */
  part: number
}

const Side = z.union([z.string(), z.object({ name: z.string(), also: z.array(z.string()).default([]) })])
const Line = z.object({ from: Side, link: z.string(), to: Side, words: z.string() })

/** Control signs, and those that turn the direction of the text around, are never part of a name. */
const clean = (name: string): string => name.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').replace(/\s+/gu, ' ').trim()
const isName = (name: string): boolean => name.length <= LONGEST_NAME && /[\p{L}\p{N}]/u.test(keyOf(name))

export interface ReadDrafts {
  facts: DraftedFact[]
  /** Lines that say something that nobody has approved, or that is not in the text. */
  dropped: number
  /** Something was written, and nothing of it can be read. */
  isUnread: boolean
}

/** `parts`: the text that the model got, in the parts that the search has cut it into. */
export function readDrafted(map: Pick<FactMap, 'kinds' | 'links'>, parts: readonly string[], written: string): ReadDrafts {
  const facts = new Map<string, DraftedFact>()
  const find = finderIn(parts)
  let [dropped, lines, isNone] = [0, 0, false]
  for (const raw of written.split('\n')) {
    const line = raw.trim().replace(/^```\w*$/u, '').replace(/^[-*]\s+(?=\{)/u, '').replace(/,$/u, '')
    if (line === '' || line === '[' || line === ']') continue
    if (/^["']?NONE["']?\.?$/iu.test(line)) {
      isNone = true
      continue
    }
    if (!line.startsWith('{')) continue
    lines++
    if (facts.size >= MOST_FACTS) break
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      dropped++
      continue
    }
    const fact = factIn(map, find, value)
    if (fact === null) dropped++
    else facts.set(JSON.stringify([fact.from.kind, keyOf(fact.from.name), fact.link, fact.to.kind, keyOf(fact.to.name)]), fact)
  }
  return { facts: [...facts.values()], dropped, isUnread: lines === 0 && !isNone }
}

function factIn(map: Pick<FactMap, 'links'>, find: (words: string) => number, value: unknown): DraftedFact | null {
  const parsed = Line.safeParse(value)
  if (!parsed.success) return null
  const { words: said, link: id } = parsed.data
  const link = linkOf(map, id)
  const words = said.trim()
  if (!link || words === '' || words.length > LONGEST_WORDS) return null
  const part = find(words)
  if (part === -1) return null
  const side = (written: z.infer<typeof Side>, kind: string): DraftedThing | null => {
    const { name, also } = typeof written === 'string' ? { name: written, also: [] } : written
    const own = clean(name)
    // a name that the model has made up belongs to nothing in the document
    if (!isName(own) || find(own) === -1) return null
    const others = also.map(clean).filter((one) => isName(one) && keyOf(one) !== keyOf(own) && find(one) !== -1)
    return { kind, name: own, also: [...new Map(others.map((one) => [keyOf(one), one])).values()].slice(0, MOST_ALSO) }
  }
  const [from, to] = [side(parsed.data.from, link.from), side(parsed.data.to, link.to)]
  if (!from || !to || (from.kind === to.kind && keyOf(from.name) === keyOf(to.name))) return null
  return { from, link: id, to, words, part }
}
