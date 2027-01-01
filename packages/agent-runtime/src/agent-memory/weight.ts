/**
 * How much an entry of the memory counts today (REM-3, #2167): how important it is, and how fast it fades. The search for memories multiplies both
 * with how well an entry fits, so of two that say the same the fresh one comes first, and whoever looks at it reads three numbers and no secret.
 * Pure.
 */
import type { MemoryRules } from './owners.ts'

export const IMPORTANCE = ['low', 'usual', 'high'] as const
export type Importance = (typeof IMPORTANCE)[number]
/** After this time an entry counts half as much, after twice this time a quarter. */
export const FADING = ['never', 'year', 'quarter', 'month'] as const
export type Fading = (typeof FADING)[number]

export const WORTH: Readonly<Record<Importance, number>> = { low: 0.5, usual: 0.8, high: 1 }
export const HALF_DAYS: Readonly<Record<Exclude<Fading, 'never'>, number>> = { year: 365, quarter: 91, month: 30 }
const DAY_MS = 86_400_000

/** What of an entry says how much it counts. */
export interface Weighable {
  kind: string | null
  /** Set by hand. Null: as its kind or the area says. */
  importance: Importance | null
  fades: Fading | null
  /** When it was written, and by whom: a person who has put an entry right has said that it is so today. */
  at: Date
  person: string | null
  /** Since when it is so, as the program says that has sent it. */
  saidAt: Date | null
  usedAt: Date | null
}

export interface Weight {
  importance: Importance
  fades: Fading
  /** Who says so: a person for this entry, the rule for its kind, or the area for all. */
  by: 'person' | 'kind' | 'area'
  /** From when on it fades, and whether that is because an agent has read it since. */
  since: Date
  isRead: boolean
  /** Between 0 and 1: `worth` of the importance, `age` for what has faded, and both together. */
  worth: number
  age: number
  today: number
}

export function weightOf(entry: Weighable, rules: Pick<MemoryRules, 'ofKind' | 'weight'>, now: Date): Weight {
  const ofKind = entry.kind === null ? undefined : rules.ofKind[entry.kind]
  // a word that only a newer version of the Runtime knows is none that somebody here has said
  const own = { importance: IMPORTANCE.find((one) => one === entry.importance) ?? null, fades: FADING.find((one) => one === entry.fades) ?? null }
  const importance = own.importance ?? ofKind?.importance ?? rules.weight.importance
  const fades = own.fades ?? ofKind?.fades ?? rules.weight.fades
  const written = entry.person === null && entry.saidAt !== null ? entry.saidAt : entry.at
  const isRead = rules.weight.readingKeeps && entry.usedAt !== null && entry.usedAt > written
  const since = isRead ? entry.usedAt! : written
  const days = Math.max(0, now.getTime() - since.getTime()) / DAY_MS
  const [worth, age] = [WORTH[importance], fades === 'never' ? 1 : 0.5 ** (days / HALF_DAYS[fades])]
  const by = own.importance !== null || own.fades !== null ? 'person' : ofKind && (ofKind.importance !== null || ofKind.fades !== null) ? 'kind' : 'area'
  return { importance, fades, by, since, isRead, worth, age, today: worth * age }
}

/** How an entry came to its place: `score` is `fits` × `worth` × `age`. `fits` is null when the words made no difference: none were asked, or all entries had room. */
export interface Score {
  score: number
  fits: number | null
  worth: number
  age: number
}

/**
 * Puts entries in the order of their scores. They come in the order in which they fit the question, and one that stands before another one never fits
 * less than it: so entries that weigh the same stay as they are. Of those that do not fit at all, what counts the most today comes first.
 */
export function inOrder<T extends { fits: number | null; weight: Pick<Weight, 'worth' | 'age' | 'today'> }>(entries: readonly T[]): Array<T & { score: Score }> {
  let behind = 0
  const raised = entries.toReversed().map((entry) => {
    behind = Math.max(behind, Math.min(1, Math.max(0, entry.fits ?? 0)))
    return { ...entry, fits: entry.fits === null ? null : behind }
  }).reverse()
  return raised
    .map((entry) => ({ ...entry, score: { score: (entry.fits ?? 1) * entry.weight.today, fits: entry.fits, worth: entry.weight.worth, age: entry.weight.age } }))
    .sort((one, other) => other.score.score - one.score.score || other.weight.today - one.weight.today)
}
