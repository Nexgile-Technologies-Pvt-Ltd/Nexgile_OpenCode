/**
 * DFT-3: what the page of a difference says, without drawing it (docs/specs/drift-checks.md, "The page of a difference"): which words of
 * each side differ, which side stands alone, which answers there are and what each of them changes, and in what order the ones that wait
 * are gone through.
 *
 * An answer is a side, or several that say the same. The question is only answered by a person: what the agent thinks is a line of its
 * own (`opinionSide`) and chooses nothing.
 */
import type { Difference, DifferencePlace } from '@nexgile/platform-client'
import { differingWords, type WordRange } from '@nexgile/spec-model/difference-words'
import { differIn, sidesAgree } from '@nexgile/spec-model/differences'
import { anchorWords } from '../comments/other-place'

/** A sentence of the strings file. */
export interface Words {
  key: string
  values?: Record<string, string | number>
}

export interface SideView {
  place: DifferencePlace
  /** Which words of `place.says` the other sides do not have. */
  marks: readonly WordRange[]
  /** It says something else than all the others, which agree. */
  isAlone: boolean
  chips: ReadonlyArray<Words & { tone: 'good' | 'wait' | 'neutral' }>
}

export interface AnswerView {
  /** What the server is told. */
  answer: 'code_wrong' | 'text_wrong'
  right: number | undefined
  /** The side that is right, whose name and value the answer has. */
  lead: DifferencePlace
  /** The sides that say something else, which then have to change. */
  wrong: readonly DifferencePlace[]
  /** This person may give this answer. */
  isAllowed: boolean
}

const isSilent = (p: DifferencePlace) => p.readable && !p.gone && p.says === null
/** It is there and says something, also when the reader may not see what. */
const speaks = (p: DifferencePlace) => !p.gone && !isSilent(p) && (p.readable || p.kind === 'code')

/**
 * The sides that say the same of what the question is about, together: "28 days" and "two letters from more than 28 days late" do beside code
 * that has 35. Of two documents whose values nobody can compare, they are one side against the code, as the
 * server takes them; between documents alone they are two.
 */
export function groupsOf(places: readonly DifferencePlace[]): DifferencePlace[][] {
  const saying = places.filter(speaks)
  const hasCode = saying.some((p) => p.kind === 'code')
  const about = differIn(saying)
  const goTogether = (a: DifferencePlace, b: DifferencePlace) => sidesAgree([a, b], about) ?? (hasCode && a.kind !== 'code' && b.kind !== 'code')
  const groups: DifferencePlace[][] = []
  for (const place of saying) {
    const own = groups.find((g) => g.every((other) => goTogether(place, other)))
    if (own) own.push(place)
    else groups.push([place])
  }
  if (groups.length > 1) return groups
  // a side that says nothing about it is the other side of the question
  const silent = places.filter(isSilent)
  if (silent.length > 0) return [...groups, silent]
  // the same values, and a check found them to differ in another way
  if (saying.length < 2) return groups
  const [texts, code] = [saying.filter((p) => p.kind !== 'code'), saying.filter((p) => p.kind === 'code')]
  return texts.length > 0 && code.length > 0 ? [texts, code] : saying.map((p) => [p])
}

/** The one place that says something else than all the others. Between a single text and the code it is the code, which people read as the news. */
function aloneOf(groups: readonly DifferencePlace[][]): DifferencePlace | null {
  if (groups.length !== 2 || groups.some((g) => g.every(isSilent))) return null
  const single = groups.filter((g) => g.length === 1).map((g) => g[0]!)
  return single.length === 1 ? single[0]! : (single.find((p) => p.kind === 'code') ?? null)
}

/** The cards, in their order. Once both sides say the same, none of them stands out any more. */
export function sidesOf(d: Pick<Difference, 'places'> & Partial<Pick<Difference, 'ended'>>): SideView[] {
  const isSettled = d.ended?.why === 'agree'
  const groups = isSettled ? [] : groupsOf(d.places)
  const alone = aloneOf(groups)
  const saying = groups.flat().filter((p) => !isSilent(p))
  const about = differIn(saying)
  const marks = isSettled ? [] : differingWords(d.places.map((p) => ({ kind: p.kind, says: p.gone ? null : p.says, value: p.gone ? null : p.value })))
  const requirement = saying.find((p) => p.kind === 'requirement')
  return d.places.map((place, i): SideView => {
    const chips: Array<SideView['chips'][number]> = []
    if (place.gone) chips.push({ key: 'specs.differences.chip.gone', tone: 'neutral' })
    if (place.agreed) chips.push(agreedBy(place.agreed))
    const others = saying.length - 1
    // with three things said, only one that nobody else says differs from all the others
    const isOther = place === alone || (groups.length > 2 && groups.some((g) => g.length === 1 && g[0] === place))
    if (speaks(place) && isOther && others > 1) chips.push({ key: others === 2 ? 'specs.differences.chip.fromBoth' : 'specs.differences.chip.fromAll', tone: place === alone ? 'wait' : 'neutral' })
    else if (speaks(place) && isOther && others === 1) chips.push({ key: `specs.differences.chip.from.${saying.find((p) => p !== place)!.kind}`, tone: 'wait' })
    else if (requirement && requirement !== place && speaks(place) && sidesAgree([requirement, place], about) === true && groups.length > 1 && alone !== requirement) chips.push({ key: 'specs.differences.chip.follows', tone: 'good' })
    return { place, marks: marks[i] ?? [], isAlone: place === alone, chips }
  })
}

function agreedBy({ by, others }: NonNullable<DifferencePlace['agreed']>): SideView['chips'][number] {
  if (!by.name) return { key: 'specs.differences.chip.agreed', tone: 'good' }
  return others > 0 ? { key: 'specs.differences.chip.agreedByMore', values: { name: by.name, count: others }, tone: 'good' } : { key: 'specs.differences.chip.agreedBy', values: { name: by.name }, tone: 'good' }
}

/** The answers in the order of the sides, each once. None when fewer than two sides are left. */
export function answersOf(d: Pick<Difference, 'places' | 'may'>): AnswerView[] {
  const groups = groupsOf(d.places)
  if (groups.length < 2) return []
  const lead = (g: readonly DifferencePlace[]) => g.find((p) => p.kind === 'requirement') ?? g.find((p) => p.kind === 'code') ?? g[0]!
  return groups.flatMap((group): AnswerView[] => {
    const first = lead(group)
    // a document outside the reader's parts: nobody can be told that it is right
    if (first.position === null && first.kind !== 'code') return []
    const wrong = groups.filter((g) => g !== group).flat()
    const isCodeWrong = wrong.some((p) => p.kind === 'code')
    return [{ answer: isCodeWrong ? 'code_wrong' : 'text_wrong', right: first.position ?? undefined, lead: first, wrong, isAllowed: isCodeWrong ? d.may.codeWrong : d.may.textWrong }]
  })
}

/** The side that a person said is right. Without a name of it, as an older answer has: a document against the code, or the code. */
export function rightOf(d: Pick<Difference, 'places' | 'state' | 'decision'>): DifferencePlace | null {
  if (!d.decision) return null
  const named = d.decision.right === null ? undefined : d.places.find((p) => p.position === d.decision!.right)
  if (named) return named
  if (d.state === 'code_wrong') return d.places.find((p) => p.kind !== 'code') ?? null
  return d.state === 'text_wrong' ? (d.places.find((p) => p.kind === 'code') ?? null) : null
}

// ── what a card has room for ─────────────────────────────────────────────────

const CARD_CHARS = 320
const CARD_LINES = 6

export interface Shown {
  says: string
  marks: readonly WordRange[]
  /** Something stands before it, or after it, that the card leaves out: its place shows all of it. */
  isCutBefore: boolean
  isCutAfter: boolean
}

/** The part of a long text, or of many lines of code, that has the first words that differ. */
export function shownOf(place: Pick<DifferencePlace, 'kind' | 'says'>, marks: readonly WordRange[]): Shown {
  const says = place.says ?? ''
  const [from, to] = place.kind === 'code' ? linesAround(says, marks[0]?.from ?? 0) : wordsAround(says, marks[0]?.from ?? 0)
  return {
    says: says.slice(from, to),
    marks: marks.flatMap((m) => (m.from >= from && m.to <= to ? [{ from: m.from - from, to: m.to - from }] : [])),
    isCutBefore: says.slice(0, from).trim() !== '',
    isCutAfter: says.slice(to).trim() !== '',
  }
}

function wordsAround(says: string, at: number): [number, number] {
  if (says.length <= CARD_CHARS) return [0, says.length]
  const near = Math.min(Math.max(0, at - CARD_CHARS / 3), says.length - CARD_CHARS)
  const from = near === 0 ? 0 : Math.min(at, says.indexOf(' ', near - 1) + 1 || near)
  const end = from + CARD_CHARS
  const space = says.lastIndexOf(' ', end)
  return [from, end >= says.length ? says.length : space > at ? space : end]
}

function linesAround(says: string, at: number): [number, number] {
  const starts = [0, ...[...says.matchAll(/\n/g)].map((m) => m.index + 1)]
  if (starts.length <= CARD_LINES) return [0, says.length]
  const line = starts.findLastIndex((start) => start <= at)
  const first = Math.min(Math.max(0, line - 2), starts.length - CARD_LINES)
  return [starts[first]!, first + CARD_LINES < starts.length ? starts[first + CARD_LINES]! - 1 : says.length]
}

// ── names ───────────────────────────────────────────────────────────────────

/** What a side is called in a sentence: "the requirement", or by its place when several of its kind are there. */
export function sideName(d: Pick<Difference, 'places'>, place: DifferencePlace): Words {
  const isOnly = d.places.filter((p) => p.kind === place.kind).length < 2
  const at = isOnly ? '' : place.code ? fileName(place.code.path) : placeWords(place)
  return at === '' ? { key: `specs.differences.side.${place.kind}` } : { key: `specs.differences.sideAt.${place.kind}`, values: { place: at } }
}

export const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** "Saved basket, 2.2": the spec or the document, and the place in it. */
export function placeWords(place: DifferencePlace): string {
  const { document, anchor, heading } = place
  if (!document) return ''
  return [document.specTitle ?? document.title, anchor && anchorWords(anchor, heading ?? '')].filter(Boolean).join(', ')
}

// ── the sentence under the question ─────────────────────────────────────────

/** The kinds that say different things, the news first: the one that stands alone, then one of the others; all of them when all differ. */
export function differingSides(d: Pick<Difference, 'places'>): DifferencePlace[] {
  const groups = groupsOf(d.places)
  const alone = aloneOf(groups)
  if (groups.length !== 2) return groups.map((g) => g[0]!)
  const [news, others] = alone === null || groups[1]!.includes(alone) ? [groups[1]!, groups[0]!] : [groups[0]!, groups[1]!]
  return [news[0]!, others[0]!]
}

/** Whether a commit after the merge gave the code of a side other words: it is no longer what the pull request brought. */
export const isAfterMerge = (place: Pick<DifferencePlace, 'since'>, pr: Pick<NonNullable<Difference['pullRequest']>, 'mergedAt'>): boolean => pr.mergedAt !== null && place.since !== null && place.since > pr.mergedAt

// ── what the agent thinks ───────────────────────────────────────────────────

/** The side that the agent thinks is right, as a name; null when it cannot tell. */
export function opinionSide(d: Pick<Difference, 'places' | 'opinion'>): DifferencePlace | null {
  const side = d.opinion?.side
  if (!side || side === 'unsure') return null
  const there = d.places.filter((p) => !p.gone)
  const code = there.find((p) => p.kind === 'code')
  // between documents "the text" names nothing
  if (!code) return null
  return side === 'code' ? code : (there.find((p) => p.kind === 'requirement') ?? there.find((p) => p.kind === 'design') ?? null)
}

// ── one after the other ─────────────────────────────────────────────────────

/** The numbers to go through: those of before in their order, so that "1 of 3" stays while they are answered, and new ones after them. */
export function goneThrough(before: readonly number[], waiting: readonly number[]): number[] {
  const known = new Set(before)
  return [...before, ...waiting.filter((n) => !known.has(n))]
}

export interface Turn {
  /** From 1; null when the one that is open is not in the list. */
  at: number | null
  of: number
  before: number | null
  after: number | null
}

export function turnOf(queue: readonly number[], number: number): Turn {
  const i = queue.indexOf(number)
  if (i < 0) return { at: null, of: queue.length, before: null, after: queue[0] ?? null }
  return { at: i + 1, of: queue.length, before: queue[i - 1] ?? null, after: queue[i + 1] ?? null }
}
