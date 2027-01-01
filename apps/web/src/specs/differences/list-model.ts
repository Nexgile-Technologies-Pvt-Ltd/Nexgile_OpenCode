/**
 * DFT-6: the list "Code and documents" without React (docs/specs/drift-checks.md, "The list"): what its address says, into which cards the
 * differences go, what a line says, and which of them can have one answer together.
 *
 * - Designs that say something else than the code follow the code with one press; items for the code can be made of them and of requirements.
 *   What a requirement says is never changed in a group, and documents that contradict each other are decided one by one.
 * - What is chosen when the page opens is what the agent thinks the code is right about. What comes later is not chosen by itself, so that
 *   nobody answers something that they did not see.
 */
import { DIFFERENCE_LIMITS, type DifferenceLine, type DifferenceOverview } from '@nexgile/platform-client'
import { anchorWords } from '../comments/other-place'
import { documentWords } from './follows'
import type { Words } from './model'

// ── the address ─────────────────────────────────────────────────────────────

export const SHOWN = ['mine', 'waiting', 'decided', 'gone', 'all'] as const
export type Shown = (typeof SHOWN)[number]
export const GROUPED_BY = ['kind', 'document', 'pull_request', 'person'] as const
export type GroupedBy = (typeof GROUPED_BY)[number]

export interface ListAddress {
  show: Shown
  by: GroupedBy
  /** Only those that a check found in this month (`2026-12`), as the page of the automations counts them. */
  found: string | null
  /** Only those that have these words: in the question, in what a side says, its document or its file, or as their number. */
  q: string
}

const oneOf = <T extends string>(all: readonly T[], value: string | null): T | undefined => all.find((one) => one === value)
/** Of a month everything is shown, whatever became of it; else what waits. */
const showBefore = (found: string | null): Shown => (found === null ? 'waiting' : 'all')

/** What the address asks for (`?show=decided&by=person&found=2026-12&q=basket`); anything else in it is as if it was not there. */
export function listAddressOf(search: string): ListAddress {
  const query = new URLSearchParams(search)
  const month = query.get('found')
  const found = month !== null && /^20\d\d-(?:0[1-9]|1[0-2])$/.test(month) ? month : null
  return { show: oneOf(SHOWN, query.get('show')) ?? showBefore(found), by: oneOf(GROUPED_BY, query.get('by')) ?? 'kind', found, q: (query.get('q') ?? '').trim().slice(0, DIFFERENCE_LIMITS.searchChars).trim() }
}

export function listSearchOf({ show, by, found, q = '' }: Omit<ListAddress, 'q'> & Partial<Pick<ListAddress, 'q'>>): string {
  const query = new URLSearchParams()
  if (found !== null) query.set('found', found)
  if (show !== showBefore(found)) query.set('show', show)
  if (by !== 'kind') query.set('by', by)
  if (q !== '') query.set('q', q)
  const search = query.toString()
  return search === '' ? '' : `?${search}`
}

// ── the cards ───────────────────────────────────────────────────────────────

type Line = DifferenceLine
type Side = Line['sides'][number]

export interface LineCard {
  id: string
  /** Its name, with the number of its lines. */
  title: Words
  /** Beside the name: since which pull requests, or that each one is decided by itself. */
  note: Words | null
  lines: readonly Line[]
}

const KIND_CARDS = [
  ['designs', 'specs.differences.list.card.designs', 'specs.differences.list.card.designsAll'],
  ['requirements', 'specs.differences.list.card.requirements', 'specs.differences.list.card.requirements'],
  ['documents', 'specs.differences.list.card.documents', 'specs.differences.list.card.documents'],
] as const
const textOf = (line: Pick<Line, 'group' | 'sides'>): Side | undefined => line.sides.find((s) => s.kind === (line.group === 'requirements' ? 'requirement' : 'design')) ?? line.sides.find((s) => s.kind !== 'code')

export const isWaiting = (line: Pick<Line, 'state' | 'beforeMerge'>): boolean => (line.state === 'open' || line.state === 'asked') && !line.beforeMerge

/** So many pull requests are named beside a card. */
const PULLS_NAMED = 4
export function pullsNote(lines: readonly Pick<Line, 'pullRequest'>[]): Words | null {
  const numbers = [...new Set(lines.flatMap((l) => l.pullRequest ?? []))].sort((a, b) => a - b)
  if (numbers.length === 0) return null
  if (numbers.length > PULLS_NAMED) return { key: 'specs.differences.list.byManyPulls', values: { count: numbers.length } }
  return { key: 'specs.differences.list.byPulls', values: { count: numbers.length, numbers: numbers.join(',') } }
}

/** Every line once, in the order they came; what has no document, pull request or person is last. */
export function cardsOf(lines: readonly Line[], by: GroupedBy, show: Shown): LineCard[] {
  if (by === 'kind') {
    const isOpen = show === 'waiting' || show === 'mine'
    return KIND_CARDS.flatMap(([kind, open, all]): LineCard[] => {
      const own = lines.filter((l) => l.group === kind)
      if (own.length === 0) return []
      const title = { key: isOpen ? open : all, values: { count: own.length } }
      return [{ id: kind, title, note: !isOpen ? null : kind === 'designs' ? pullsNote(own) : { key: 'specs.differences.list.byItself' }, lines: own }]
    })
  }
  const cards = new Map<string, { name: Words; lines: Line[] }>()
  for (const line of lines) {
    const { id, name } = placeOf(line, by)
    const card = cards.get(id)
    if (card) card.lines.push(line)
    else cards.set(id, { name, lines: [line] })
  }
  return [...cards]
    .sort(([a], [b]) => Number(a === '') - Number(b === ''))
    .map(([id, { name, lines: own }]) => ({ id: id === '' ? 'none' : id, title: { ...name, values: { ...name.values, count: own.length } }, note: by === 'pull_request' ? null : pullsNote(own), lines: own }))
}

function placeOf(line: Line, by: Exclude<GroupedBy, 'kind'>): { id: string; name: Words } {
  if (by === 'pull_request') return line.pullRequest === null ? { id: '', name: { key: 'specs.differences.list.card.noPull' } } : { id: String(line.pullRequest), name: { key: 'specs.differences.list.card.pull', values: { number: line.pullRequest } } }
  if (by === 'person') {
    const { userId, name } = line.asked ?? { userId: null, name: null }
    return userId === null || name === null ? { id: '', name: { key: 'specs.differences.list.card.nobody' } } : { id: userId, name: { key: 'specs.differences.list.card.named', values: { name } } }
  }
  const document = textOf(line)?.document
  return document ? { id: document.id, name: { key: 'specs.differences.list.card.named', values: { name: documentWords(document) } } } : { id: '', name: { key: 'specs.differences.list.card.hidden' } }
}

// ── a line ──────────────────────────────────────────────────────────────────

/** "Checkout service", or "Saved basket 002.2": the document that is behind, with the place in it when that is a requirement. */
export function lineName(line: Pick<Line, 'group' | 'sides'>): string | null {
  const side = textOf(line)
  if (!side?.document) return null
  if (side.kind !== 'requirement') return documentWords(side.document)
  return [side.document.specTitle ?? side.document.title, side.anchor && anchorWords(side.anchor, side.heading ?? '')].filter(Boolean).join(' ')
}

/** The first number of a value, however it is written: "50.00 €" and "50 €" have one. Without a number the value itself. */
function numberIn(value: string): string {
  const number = /\d+(?:[.,]\d+)*/.exec(value)?.[0]
  return number === undefined ? value.trim().toLowerCase() : String(Number(number.replace(/[.,](?=\d{3}(?!\d))/g, '').replace(',', '.')))
}

/**
 * The values of several texts that name the same number in other words, each number once with its shortest words, and how many were left out:
 * "14 days", "14 complete 24-hour periods" and "14 or fewer days" are "14 days" and 2 more. What the code says always stands there.
 */
function shortly(sides: readonly { kind: Line['sides'][number]['kind']; value: string }[]): { either: string[]; more: number } {
  const all = [...new Set(sides.map((s) => s.value))]
  if (all.length < 3) return { either: all, more: 0 }
  const code = new Set(sides.flatMap((s) => (s.kind === 'code' ? [s.value] : [])))
  const texts = new Map<string, string>()
  for (const value of all) {
    if (code.has(value)) continue
    const known = texts.get(numberIn(value))
    if (known === undefined || value.length < known.length) texts.set(numberIn(value), value)
  }
  const either = [...texts.values(), ...code]
  return either.length < 2 ? { either: all, more: 0 } : { either, more: all.length - either.length }
}

/** What the sides come to, behind the question: "10 minutes, the design says 5 minutes", or "90 days or 60 days". */
export function lineSays(line: Pick<Line, 'group' | 'sides'>): { words: Words } | { either: string[]; more: number } | null {
  const said = line.sides.flatMap((s) => (s.readable && s.value ? [{ kind: s.kind, value: s.value }] : []))
  if (line.group === 'designs') {
    const code = line.sides.find((s) => s.kind === 'code' && s.value)?.value
    const design = line.sides.find((s) => s.kind === 'design' && s.value)?.value
    if (code && design && code !== design) return { words: { key: 'specs.differences.list.says.both', values: { code, design } } }
    if (design) return { words: { key: 'specs.differences.list.says.design', values: { design } } }
    return code ? { words: { key: 'specs.differences.list.says.code', values: { code } } } : null
  }
  const says = shortly(said)
  return says.either.length > 1 ? says : null
}

export type OpinionTone = 'code' | 'text' | 'unsure'
/** What the agent thinks is right, as a name. Between documents without any code "the text" names nothing. */
export function opinionOf(line: Pick<Line, 'opinion' | 'sides' | 'group'>): (Words & { tone: OpinionTone }) | null {
  if (line.opinion === null || (line.opinion === 'text' && line.group === 'documents')) return null
  if (line.opinion === 'code') return { key: 'specs.differences.list.opinion.code', tone: 'code' }
  if (line.opinion === 'unsure') return { key: 'specs.differences.list.opinion.unsure', tone: 'unsure' }
  return { key: line.group === 'requirements' ? 'specs.differences.list.opinion.requirement' : 'specs.differences.list.opinion.design', tone: 'text' }
}

// ── several together ────────────────────────────────────────────────────────

type May = DifferenceOverview['may']
export const MOST_TOGETHER = DIFFERENCE_LIMITS.together

/** Whether this line can have an answer together with others, for this reader. */
export const isChoosable = (line: Line, may: May): boolean => isWaiting(line) && ((line.group === 'designs' && (may.changeDesigns || may.makeItems)) || (line.group === 'requirements' && may.makeItems))

/**
 * What is chosen when the page opens: the designs of which the agent thinks that the code is right, as many as one answer can have. Not one
 * that somebody was asked about, and not one that the agent could not bring up to date before: that needs a look first.
 */
export function chosenAtStart(lines: readonly Line[], may: May): number[] {
  if (!may.changeDesigns) return []
  return lines.filter((l) => isChoosable(l, may) && l.group === 'designs' && l.opinion === 'code' && l.state === 'open' && l.problem === null).slice(0, MOST_TOGETHER).map((l) => l.number)
}

/** What is chosen in a view, and which lines it had: a search hides lines, and shows others for the first time. */
export interface Chosen {
  /** The view, and the words that were searched in it. */
  of: string
  words: string
  /** The lines as they were read last. */
  lines: readonly Line[]
  seen: ReadonlySet<string>
  ids: ReadonlySet<string>
  anchor: string | null
}

const NONE: ReadonlySet<string> = new Set()
export const NOTHING_CHOSEN: Chosen = { of: '', words: '', lines: [], seen: NONE, ids: NONE, anchor: null }

/**
 * What is chosen now that these lines were read. When a view opens, and for the lines that other words show for the first time, what
 * `chosenAtStart` says; nobody's own choice is changed, and what comes while the same words are searched is not chosen by itself.
 */
export function chosenIn(was: Chosen, now: Pick<Chosen, 'of' | 'words' | 'lines'>, may: May, isOpenView: boolean): Chosen {
  const before = was.of === now.of ? was : { ...NOTHING_CHOSEN, of: now.of }
  const fresh = now.lines.filter((l) => !before.seen.has(String(l.number)))
  const isOther = was.of !== now.of || was.words !== now.words
  const start = isOther && isOpenView ? chosenAtStart(fresh, may).slice(0, Math.max(0, MOST_TOGETHER - before.ids.size)) : []
  return {
    ...before,
    words: now.words,
    lines: now.lines,
    seen: fresh.length === 0 ? before.seen : new Set([...before.seen, ...fresh.map((l) => String(l.number))]),
    ids: start.length === 0 ? before.ids : new Set([...before.ids, ...start.map(String)]),
  }
}

export interface Choice {
  designs: readonly Line[]
  requirements: readonly Line[]
  all: readonly Line[]
  isTooMany: boolean
}

export function choiceOf(lines: readonly Line[], chosen: ReadonlySet<string>, may: May): Choice {
  const all = lines.filter((l) => chosen.has(String(l.number)) && isChoosable(l, may))
  return { all, designs: all.filter((l) => l.group === 'designs'), requirements: all.filter((l) => l.group === 'requirements'), isTooMany: all.length > MOST_TOGETHER }
}

/** The order in which the page shows them, for choosing all between two, and for Next. */
export const orderOf = (cards: readonly LineCard[]): number[] => cards.flatMap((c) => c.lines.map((l) => l.number))

/** The lines of the next page behind those that are shown, each once: one that changed meanwhile can come a second time. */
export function withMore(lines: readonly Line[], more: readonly Line[]): Line[] {
  const known = new Set(lines.map((l) => l.number))
  return [...lines, ...more.filter((l) => !known.has(l.number))]
}
