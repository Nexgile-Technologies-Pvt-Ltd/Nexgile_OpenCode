/**
 * EAS-5: the order of what several indexes found. Each index has its own rank, which says nothing about another one's, so what was found is
 * weighed again by what every hit shows: the key that was typed, whether it holds today, the words as they were typed, a title that has them,
 * and how near to each other they stand. Pure.
 */
import type { SearchTab, SpecsSearchNamedKind, SpecsSearchSnippet } from '@nexgile/platform-client'
import { baseLetters } from '../../../text-search/accents.ts'

/** The tab of what is found by its name; a project has none. */
export const TAB_OF_NAMED: Readonly<Record<SpecsSearchNamedKind, SearchTab | null>> = {
  project: null,
  release: 'work',
  phase: 'work',
  theme: 'feedback',
  feedback: 'feedback',
  change_request: 'work',
  test_run: 'tests',
  test_bug: 'tests',
  knowledge: 'knowledge',
  drawing: 'designs',
  question_set: 'work',
  automation: 'work',
  project_request: 'work',
  urgent_fix: 'work',
  difference: 'requirements',
}

/** What a hit is weighed by. */
export interface Weight {
  /** What was typed is its key or its name. */
  isNamed: boolean
  isPast: boolean
  /** It has the words as they were typed, not only other forms of them. */
  isExact: boolean
  /** Its title or its heading has all of the words. */
  inTitle: boolean
  /** Words between the words, where they stand nearest to each other. */
  apart: number
}

/** A word by its first letters: "approves" and "approve" are one, and so are "Café" and "cafe". */
const FORM = 5
const formOf = (word: string): string => [...baseLetters(word.normalize('NFC')).toLowerCase()].slice(0, FORM).join('')
const WORD = /[\p{L}\p{M}\p{N}]+/gu
/** What each word of the question that is not in the snippet counts for. */
const MISSING = 20

/** How many different words of the question a text marks. */
const formsOf = (snippet: SpecsSearchSnippet): Set<string> => new Set(snippet.marks.flatMap(([from, to]) => (snippet.text.slice(from, to).match(WORD) ?? []).map(formOf)))

/** `Weight.apart` of a snippet whose marks are the words that were found; `asked`: how many words the question has. */
export function wordsApart(snippet: SpecsSearchSnippet, asked: number): number {
  const wanted = formsOf(snippet)
  if (wanted.size === 0) return MISSING * Math.max(1, asked)
  const starts = new Map(snippet.marks.map(([from, to]) => [from, to]))
  const words: Array<string | null> = []
  let until = 0
  for (const m of snippet.text.matchAll(WORD)) {
    if (starts.has(m.index)) until = starts.get(m.index)!
    words.push(m.index < until ? formOf(m[0]) : null)
  }
  const held = new Map<string, number>()
  let least = words.length
  for (let from = 0, to = 0; to < words.length; to++) {
    const word = words[to]!
    if (word !== null) held.set(word, (held.get(word) ?? 0) + 1)
    while (held.size === wanted.size && from <= to) {
      least = Math.min(least, to - from + 1)
      const first = words[from]!
      if (first !== null) {
        const left = held.get(first)! - 1
        if (left === 0) held.delete(first)
        else held.set(first, left)
      }
      from += 1
    }
  }
  return least - wanted.size + MISSING * Math.max(0, asked - wanted.size)
}

/** Whether `title` has all the words that `snippet` marks. */
export function titleHasWords(title: string, snippet: SpecsSearchSnippet): boolean {
  const wanted = formsOf(snippet)
  if (wanted.size === 0) return false
  const held = new Set((title.match(WORD) ?? []).map(formOf))
  return [...wanted].every((form) => held.has(form))
}

const yes = (a: boolean, b: boolean): number => Number(b) - Number(a)
/** The better one first; 0 when nothing says which. */
export const byWeight = (a: Weight, b: Weight): number =>
  yes(a.isNamed, b.isNamed) || yes(b.isPast, a.isPast) || yes(a.isExact, b.isExact) || yes(a.inTitle, b.inTitle) || a.apart - b.apart

/**
 * One list of several kinds, each in its own order: first the best of every kind, the better ones before, then the second of every kind, and
 * so on until there are `most`. So a kind with a thousand hits leaves room for one with a single hit.
 */
export function bestOfEach<T extends { weight: Weight }>(lists: ReadonlyArray<readonly T[]>, most: number): T[] {
  const out: T[] = []
  for (let round = 0; out.length < most; round++) {
    const next = lists.flatMap((list) => list.slice(round, round + 1))
    if (next.length === 0) break
    out.push(...next.toSorted((a, b) => byWeight(a.weight, b.weight)).slice(0, most - out.length))
  }
  return out
}
