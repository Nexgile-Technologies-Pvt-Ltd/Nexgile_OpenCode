/**
 * LRN-4: the rules of what a team's skills learn from, that need no database (docs/specs/skills.md#proposals).
 *
 * - Places: what a run may read, numbered from 1 in the order in which the kinds take turns, the newest first, so that a run that
 *   ends early has read of each kind.
 * - `evidenceOf`: how many different places, people and days a pattern or a proposal rests on, counted from the run's own list and
 *   never from what the agent says. `isEnough`: at least three places, of two people or two days.
 * - `applyEdits`: a skill's text with the words put in; each place that is replaced has to stand in it exactly once.
 * - `theSame` and `mayComeAgain`: what was proposed before is not proposed again, and after a rejection only when at least
 *   twice as many places speak for it.
 * - `countsInWords`, `seenInWords`: what was read, and what a pattern rests on, in words.
 */
import { SKILL_LEARNING_LIMITS, type LearningCounts, type LearningPlaceEvent, type LearningPlaceKind, type SkillEdit, type SkillProposalKind, type SkillProposalState } from '@nexgile/platform-client'
import { readSkillFrontMatter, skillIssues } from '@nexgile/spec-model/skills'

const L = SKILL_LEARNING_LIMITS

/** A place as a run's list keeps it: ids and its time, never its words nor a person's id. */
export interface Place {
  /** Its number in the run's list, from 1. */
  no: number
  k: LearningPlaceKind
  e: LearningPlaceEvent
  /** The share, comment thread, suggestion, automation run or cloud run. */
  id: string
  doc: string | null
  item: string | null
  automation: string | null
  at: string
  /** Stands for the person within this list alone; null when nobody is known. */
  p: number | null
}
/** A place as a proposal keeps it: without its number and the person's. */
export type Evidence = Omit<Place, 'no' | 'p'>

/** A place as it was found, with the person whose words or decision it is. */
export interface FoundPlace extends Evidence {
  person: string | null
}

export interface Pattern {
  no: number
  saw: string
  /** The skill that it is about, by name, when one is. */
  skill: string | null
  places: number[]
}

/** The places of one run: the kinds take turns, the newest of each first; people become numbers in the order they appear. */
export function numbered(found: Readonly<Record<LearningPlaceKind, readonly FoundPlace[]>>): Place[] {
  const lists = Object.values(found).map((l) => [...l])
  const people = new Map<string, number>()
  const out: Place[] = []
  for (let i = 0; lists.some((l) => i < l.length); i++) {
    for (const l of lists) {
      const f = l[i]
      if (!f) continue
      const { person, ...place } = f
      if (person !== null && !people.has(person)) people.set(person, people.size + 1)
      out.push({ no: out.length + 1, ...place, p: person === null ? null : people.get(person)! })
    }
  }
  return out
}

export interface Counted {
  places: number
  people: number
  days: number
  seen: Partial<Record<LearningPlaceKind, [places: number, of: number]>>
}

/** What these places come to: each counted once, days in UTC. */
export function evidenceOf(places: readonly Place[], counts: LearningCounts): Counted {
  const once = [...new Map(places.map((p) => [p.no, p])).values()]
  const seen: Counted['seen'] = {}
  for (const p of once) seen[p.k] = [(seen[p.k]?.[0] ?? 0) + 1, counts[p.k].read]
  return {
    places: once.length,
    people: new Set(once.flatMap((p) => (p.p === null ? [] : [p.p]))).size,
    days: new Set(once.map((p) => p.at.slice(0, 10))).size,
    seen,
  }
}

export const isEnough = (c: Pick<Counted, 'places' | 'people' | 'days'>): boolean => c.places >= L.minPlaces && (c.people >= L.minPeople || c.days >= L.minDays)

export type Applied = { ok: true; text: string } | { ok: false; edit: number; why: 'not_found' | 'twice' }

/** `text` with the edits, each made on what the ones before it left; nothing of it when one does not fit. */
export function applyEdits(text: string, edits: readonly SkillEdit[]): Applied {
  let out = text
  for (const [i, e] of edits.entries()) {
    if (e.find === '') {
      out = `${out.replace(/(?<!\n)\n+$/, '')}\n\n${e.put.replace(/^\n+/, '')}`.replace(/(?<!\n)\n*$/, '\n')
      continue
    }
    const at = out.indexOf(e.find)
    if (at < 0) return { ok: false, edit: i, why: 'not_found' }
    if (out.indexOf(e.find, at + 1) >= 0) return { ok: false, edit: i, why: 'twice' }
    out = out.slice(0, at) + e.put + out.slice(at + e.find.length)
  }
  return { ok: true, text: out }
}

/** What a change may not do to a skill: its name, category and rules stay, and its front matter stays as readable as it was. */
export function frontMatterProblem(before: string, after: string): string | null {
  const [a, b] = [readSkillFrontMatter(before), readSkillFrontMatter(after)]
  if (a.name !== b.name || a.category !== b.category || JSON.stringify(a.rules ?? null) !== JSON.stringify(b.rules ?? null)) return 'the name, the category and the rules in the first lines of a skill stay as they are'
  const had = new Set(skillIssues(a))
  const made = skillIssues(b).find((i) => !had.has(i))
  return made ? `the first lines of the skill would not be right any more (${made})` : null
}

// ── the same proposal ─────────────────────────────────────────────────────────

const wordsOf = (text: string): Set<string> => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
function alike(a: string, b: string): number {
  const [x, y] = [wordsOf(a), wordsOf(b)]
  if (x.size === 0 || y.size === 0) return 0
  const both = [...x].filter((w) => y.has(w)).length
  return both / (x.size + y.size - both)
}

/** What a proposal is compared by. */
export interface Comparable {
  kind: SkillProposalKind
  /** The skill's or automation's id; null for something new. */
  target: string | null
  /** The words it adds (or the name and text of something new); empty for a removal. */
  adds: string
  saw: string
  evidence: ReadonlyArray<Pick<Evidence, 'k' | 'id'>>
  runId: string | null
}

/** Like words: half of them for what is added; more for the sentences about it, which all begin with "People asked for the …". */
const ALIKE = 0.5
const SENTENCE_ALIKE = 0.75
/** Mostly the same places: four of five. */
const SAME_PLACES = 0.8

function saysTheSame(a: Comparable, b: Comparable): boolean {
  return a.kind === 'remove_skill' || a.kind === 'remove_automation' || alike(a.adds, b.adds) >= ALIKE || alike(a.saw, b.saw) >= SENTENCE_ALIKE
}
function restsOnTheSame(a: Comparable, b: Comparable): boolean {
  const places = new Set(b.evidence.map((e) => `${e.k}:${e.id}`))
  const common = a.evidence.filter((e) => places.has(`${e.k}:${e.id}`)).length
  return common >= SAME_PLACES * Math.min(a.evidence.length, b.evidence.length)
}

/**
 * Those of `before` that ask for the same as `a`: the same kind for the same target, and like words. The next night the agent may say the same
 * thing in other words: then one that a run before proposed on mostly the same places is the same too. When several rest on those places, they
 * show more than one thing, and the words alone decide.
 */
export function theSame<T extends Comparable>(a: Comparable, before: readonly T[]): T[] {
  const related = before.filter((b) => b.kind === a.kind && b.target === a.target)
  const onThePlaces = related.filter((b) => (a.runId === null || b.runId !== a.runId) && restsOnTheSame(a, b))
  return related.filter((b) => saysTheSame(a, b) || (onThePlaces.length === 1 && onThePlaces[0] === b))
}

/** Whether what was decided before may be proposed again: not while it waits, and else only on at least twice as many places. */
export const mayComeAgain = (before: { state: SkillProposalState; places: number }, now: { places: number }): boolean => before.state !== 'waits' && now.places >= 2 * before.places

// ── words ─────────────────────────────────────────────────────────────────────

const KIND_WORDS: Record<LearningPlaceKind, [one: string, many: string]> = {
  chat: ['shared chat', 'shared chats'],
  rating: ['comment of an agent rated not useful', 'comments of an agent rated not useful'],
  finding: ['finding a person called not a problem', 'findings a person called not a problem'],
  suggestion: ['suggestion of an agent rejected or changed right after', 'suggestions of an agent rejected or changed right after'],
  run: ['run that failed or was sent back', 'runs that failed or were sent back'],
}
export const kindInWords = (k: LearningPlaceKind, n: number): string => KIND_WORDS[k][n === 1 ? 0 : 1]

/** What a run has before it: "11 shared chats; the newest 200 of 5,000 suggestions …; no runs …". */
export function countsInWords(counts: LearningCounts): string {
  const num = (n: number) => n.toLocaleString('en-US')
  return (Object.keys(KIND_WORDS) as LearningPlaceKind[])
    .map((k) => {
      const { found, read } = counts[k]
      if (found === 0) return `no ${kindInWords(k, 0)}`
      return found > read ? `the newest ${num(read)} of ${num(found)} ${kindInWords(k, found)}` : `${num(found)} ${kindInWords(k, found)}`
    })
    .join('; ')
}

/** "8 of 11 shared chats and 2 of 5 findings …, by 4 people on 6 days". */
export function seenInWords(c: Counted): string {
  const parts = (Object.entries(c.seen) as Array<[LearningPlaceKind, [number, number]]>).map(([k, [n, of]]) => `${n} of ${of} ${kindInWords(k, of)}`)
  const who = c.people > 0 ? `by ${c.people} ${c.people === 1 ? 'person' : 'people'} ` : ''
  return `${parts.join(' and ')}, ${who}on ${c.days} ${c.days === 1 ? 'day' : 'days'}`
}

/** A count in the agent's own sentence: the server counts, so that no number on a proposal is made up. */
const COUNTS = /\d+\s*(%|percent|of\s+(the\s+)?\d+|times\b|chats?\b|people\b|persons?\b|users?\b|suggestions?\b|findings?\b|comments?\b|runs?\b|days\b)/i
export const saysACount = (saw: string): boolean => COUNTS.test(saw)

/** `text` in at most `max` UTF-16 units (what the schemas count), cut with an ellipsis and never through a character. */
export function within(text: string, max: number): string {
  if (text.length <= max) return text
  const code = text.charCodeAt(max - 2)
  return `${text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 2 : max - 1)}…`
}

/** `text` in one paragraph of at most `max` characters. */
export function short(text: string, max: number): string {
  const line = [...text.replace(/\s+/g, ' ').trim()]
  return line.length <= max ? line.join('') : `${line.slice(0, max - 1).join('')}…`
}
