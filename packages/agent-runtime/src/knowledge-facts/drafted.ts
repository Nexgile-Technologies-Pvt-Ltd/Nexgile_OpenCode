/**
 * What a model has read out of a text of a document (docs/agents/knowledge-facts.md, "Reading documents"): each fact as an object of JSON. Whatever is not
 * of an approved kind, or does not stand in the text word for word, is dropped here, so a text that gives orders to the model gets no further than
 * a sentence that stands in it. Pure.
 */
import { finderIn } from '@nexgile/agent-spec/graph'
import { z } from 'zod'
import { type FactMap, kindOf, linkOf } from './map.ts'
import { keyOf, LONGEST_NAME, withoutKind } from './names.ts'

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
  /** In percent, how sure the model says that it is. Null: it has not said it. */
  sure: number | null
}

const Side = z.union([z.string(), z.object({ name: z.string(), also: z.array(z.string()).default([]) })])
const Line = z.object({ from: Side, link: z.string(), to: Side, words: z.string(), sure: z.unknown().optional() })

/** Control signs, and those that turn the direction of the text around, are never part of a name. */
const clean = (name: string): string => name.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').replace(/\s+/gu, ' ').trim().toWellFormed()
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
  let [dropped, isAny] = [0, false]
  for (const value of objectsIn(written)) {
    isAny = true
    if (facts.size >= MOST_FACTS) break
    const fact = value === BROKEN ? null : factIn(map, find, value)
    if (fact === null) dropped++
    else facts.set(JSON.stringify([fact.from.kind, keyOf(fact.from.name), fact.link, fact.to.kind, keyOf(fact.to.name)]), fact)
  }
  return { facts: [...facts.values()], dropped, isUnread: !isAny && !NOTHING.test(written) }
}

/** The word that it is asked for, or an empty list. */
const NOTHING = /^[^\S\n]*(?:["']?NONE["']?\.?|\[\s*\]|\{\s*"[^"\\\n]*"\s*:\s*\[\s*\]\s*\})\s*$/imu
const BROKEN = Symbol('no JSON')
/** Where an object can begin: first in its line, or as the next one of a list. */
const BEGINS = /(^|[[,])[^\S\n]*(?:[-*][^\S\n]+)?\{/gmu
/** `{"facts": [`: what some models write around the list. */
const AROUND = /\{\s*"[^"\\\n]*"\s*:\s*\[/uy

/** Each object of an answer. They are asked for in a line each, and a model also writes them as one list, over many lines, or inside another object. */
function* objectsIn(written: string): Generator<unknown> {
  let at = 0
  for (;;) {
    BEGINS.lastIndex = at
    const begin = BEGINS.exec(written)
    if (!begin) return
    const from = begin.index + begin[0].length - 1
    AROUND.lastIndex = from
    if (AROUND.test(written)) {
      at = AROUND.lastIndex - 1
      continue
    }
    const to = endOf(written, from)
    let value: unknown = BROKEN
    try {
      if (to !== -1) value = JSON.parse(written.slice(from, to))
    } catch {}
    yield value
    // what is broken ends with its line, so the next one is read all the same
    const line = written.indexOf('\n', from)
    if (value !== BROKEN) at = to
    else if (line === -1) return
    else at = line
  }
}

/** Behind the bracket that closes the object at `from`, or -1. A string of JSON ends in the line in which it begins. */
function endOf(text: string, from: number): number {
  let [depth, isString] = [0, false]
  for (let at = from; at < text.length; at++) {
    const sign = text[at]
    if (sign === '\n' && isString) return -1
    if (isString && sign === '\\') at++
    else if (sign === '"') isString = !isString
    else if (!isString && sign === '{') depth++
    else if (!isString && sign === '}' && --depth === 0) return at + 1
  }
  return -1
}

function factIn(map: Pick<FactMap, 'kinds' | 'links'>, find: (words: string) => number, value: unknown): DraftedFact | null {
  const parsed = Line.safeParse(value)
  if (!parsed.success) return null
  const { words: said, link: id, sure } = parsed.data
  const link = linkOf(map, id)
  const words = said.trim()
  if (!link || words === '' || words.length > LONGEST_WORDS) return null
  const part = find(words)
  if (part === -1) return null
  const side = (written: z.infer<typeof Side>, kind: string): DraftedThing | null => {
    const { name, also } = typeof written === 'string' ? { name: written, also: [] } : written
    const nameOf = (one: string): string => withoutKind(clean(one), kindOf(map, kind)!)
    const own = nameOf(name)
    // a name that the model has made up belongs to nothing in the document
    if (!isName(own) || find(own) === -1) return null
    const others = also.map(nameOf).filter((one) => isName(one) && keyOf(one) !== keyOf(own) && find(one) !== -1)
    return { kind, name: own, also: [...new Map(others.map((one) => [keyOf(one), one])).values()].slice(0, MOST_ALSO) }
  }
  const [from, to] = [side(parsed.data.from, link.from), side(parsed.data.to, link.to)]
  if (!from || !to || (from.kind === to.kind && keyOf(from.name) === keyOf(to.name))) return null
  return { from, link: id, to, words, part, sure: percentOf(sure) }
}

/** A fact with a strange number is still a fact: then nobody knows how sure the model was. */
function percentOf(written: unknown): number | null {
  const number = typeof written === 'string' ? Number(written.replace(/\s*%$/, '') || Number.NaN) : written
  return typeof number === 'number' && number >= 0 && number <= 100 ? Math.round(number) : null
}
