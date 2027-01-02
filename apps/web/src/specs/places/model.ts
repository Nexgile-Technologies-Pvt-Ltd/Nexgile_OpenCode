/**
 * RPL-7: what the page of the places works out for itself (docs/specs/places.md): the matrix of features and places with its
 * filters, the cells a person chose and where the keys go, names to add, and the sentences for what the API refuses. No
 * React.
 */
import { PLACE_LIMITS, type FeaturePlaces, type Place, type PlaceFeature, type PlaceOldFeature, type PlaceRefusal, type Places, type PlaceState } from '@nexgile/platform-client'
import { NOT_YET, usedIn, type PLACE_DAY, type PlaceCell } from '@nexgile/spec-model/places'
import { codeOf, detailsOf, invalidFields, reasonOf } from '../../shell/errors'
import { someOf } from '../some-of'
import { specsProblem, type SpecsProblem } from '../specs-errors'

// ---- words ----

export const STATE_KEYS = {
  not_yet: 'specs.places.state.not_yet',
  pilot: 'specs.places.state.pilot',
  live: 'specs.places.state.live',
  off: 'specs.places.state.off',
  not_planned: 'specs.places.state.not_planned',
} as const satisfies Record<PlaceState, string>

export const EXPLAIN_KEYS = {
  not_yet: 'specs.places.explain.not_yet',
  pilot: 'specs.places.explain.pilot',
  live: 'specs.places.explain.live',
  off: 'specs.places.explain.off',
  not_planned: 'specs.places.explain.not_planned',
} as const satisfies Record<PlaceState, string>

const SINCE_KEYS = { pilot: 'specs.places.since.pilot', live: 'specs.places.since.live', off: 'specs.places.since.off' } as const

type Translate = (key: string, values?: Record<string, unknown>) => string

/** The state with its day: "Live since 1 Dec 2026". */
export const cellWords = (cell: PlaceCell, t: Translate, day: (ymd: string) => string): string =>
  cell.since !== null && cell.state !== 'not_yet' && cell.state !== 'not_planned' ? t(SINCE_KEYS[cell.state], { day: day(cell.since) }) : t(STATE_KEYS[cell.state])

/** What a reader calls the places: the team's word, else "places". */
export const wordOf = (word: string | null, t: Translate): string => word ?? t('specs.places.word.default')

/** The place's name; its number for somebody who may not see the names. `number` counts from 1. */
export const placeName = (place: Pick<Place, 'name'>, number: number, t: Translate): string => place.name ?? t('specs.places.numbered', { number })

// ---- the matrix ----

/** A shown place, with its number among all of them (from 0). */
export interface Column {
  place: Place
  n: number
  /** Features that are live there. */
  live: number
}
export interface MatrixRow {
  feature: PlaceFeature
  /** Its state in each place, by the place's number; a place that is not there is not yet. */
  cells: ReadonlyMap<number, PlaceCell>
  /** In how many places it is live. */
  live: number
}
export interface Matrix {
  rows: MatrixRow[]
  columns: Column[]
}

export function matrixOf({ features, places }: Pick<Places, 'features' | 'places'>): Matrix {
  const live = places.map(() => 0)
  const rows = features.map((feature): MatrixRow => {
    const cells = new Map<number, PlaceCell>()
    let count = 0
    for (const s of feature.states)
      for (const n of s.places) {
        cells.set(n, { state: s.state, since: s.since })
        if (s.state !== 'live') continue
        count += 1
        live[n] = live[n]! + 1
      }
    return { feature, cells, live: count }
  })
  return { rows, columns: places.map((place, n) => ({ place, n, live: live[n]! })) }
}
export const cellAt = (row: MatrixRow, column: Pick<Column, 'n'>): PlaceCell => row.cells.get(column.n) ?? NOT_YET

export interface Filters {
  feature: string
  place: string
  /** A group's name; '' for those without one; null for all. */
  group: string | null
  state: PlaceState | null
}
export const NO_FILTERS: Filters = { feature: '', place: '', group: null, state: null }
export const hasFilters = (f: Filters): boolean => f.feature.trim() !== '' || f.place.trim() !== '' || f.group !== null || f.state !== null

const folded = (s: string) => s.normalize('NFC').toLowerCase()
const holds = (text: string, words: string): boolean => folded(words).split(/\s+/u).filter(Boolean).every((w) => folded(text).includes(w))

/** The features and places that fit the filters; a state is looked for in the places that are shown. */
export function filtered(matrix: Matrix, f: Filters, nameOf: (c: Column) => string): Matrix {
  const columns = matrix.columns.filter((c) => holds(nameOf(c), f.place) && (f.group === null || (c.place.group ?? '') === f.group))
  const rows = matrix.rows.filter((r) => holds(`${r.feature.title} ${r.feature.name}`, f.feature) && (f.state === null || columns.some((c) => cellAt(r, c).state === f.state)))
  return { rows, columns }
}

/** The groups in the order of their places, each with where it begins and how many follow. A place without a group is in the last one, which has no name. */
export function groupsOf(columns: readonly Column[]): Array<{ name: string | null; from: number; count: number }> {
  const out: Array<{ name: string | null; from: number; count: number }> = []
  columns.forEach((c, n) => {
    const last = out.at(-1)
    if (last && last.name === c.place.group) last.count += 1
    else out.push({ name: c.place.group, from: n, count: 1 })
  })
  return out
}

// ---- the chosen cells and the keys ----

/** A cell of the shown matrix. Row -1 has the places' names, row -2 their groups; column -1 has the features' names. */
export interface At {
  row: number
  column: number
}
/** Two corners of a block of cells; the second one moves with Shift. */
export interface Block {
  from: At
  to: At
}
export interface Size {
  rows: number
  columns: number
  groups: boolean
}

export const inside = ({ from, to }: Block, at: At): boolean =>
  at.row >= Math.min(from.row, to.row) && at.row <= Math.max(from.row, to.row) && at.column >= Math.min(from.column, to.column) && at.column <= Math.max(from.column, to.column)
export const rowsIn = ({ from, to }: Block): [first: number, last: number] => [Math.min(from.row, to.row), Math.max(from.row, to.row)]
export const columnsIn = ({ from, to }: Block): [first: number, last: number] => [Math.min(from.column, to.column), Math.max(from.column, to.column)]
export const wholeRow = (row: number, size: Size): Block => ({ from: { row, column: 0 }, to: { row, column: size.columns - 1 } })
export const wholeColumns = (first: number, last: number, size: Size): Block => ({ from: { row: 0, column: first }, to: { row: size.rows - 1, column: last } })
export const everything = (size: Size): Block => ({ from: { row: 0, column: 0 }, to: { row: size.rows - 1, column: size.columns - 1 } })

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
export const clampAt = (at: At, size: Size): At => ({ row: clamp(at.row, size.groups ? -2 : -1, size.rows - 1), column: clamp(at.column, -1, size.columns - 1) })
/** Rows one press of Page Up or Page Down goes. */
export const PAGE_ROWS = 10

/** Where a key goes, or null for a key that is not the grid's. */
export function moved(at: At, key: string, ctrl: boolean, size: Size, groups: ReadonlyArray<{ from: number; count: number }>): At | null {
  const to = (row: number, column: number) => clampAt({ row, column }, size)
  // from group to group
  if (at.row === -2 && (key === 'ArrowLeft' || key === 'ArrowRight') && at.column >= 0) {
    const now = groups.findIndex((g) => at.column >= g.from && at.column < g.from + g.count)
    if (key === 'ArrowRight') return groups[now + 1] ? to(-2, groups[now + 1]!.from) : at
    return to(-2, now > 0 ? groups[now - 1]!.from : -1)
  }
  switch (key) {
    case 'ArrowUp':
      return ctrl ? to(0, at.column) : to(at.row - 1, at.column)
    case 'ArrowDown':
      return ctrl ? to(size.rows - 1, at.column) : to(at.row + 1, at.column)
    case 'ArrowLeft':
      return ctrl ? to(at.row, 0) : to(at.row, at.column - 1)
    case 'ArrowRight':
      return ctrl ? to(at.row, size.columns - 1) : to(at.row, at.column + 1)
    case 'PageUp':
      return to(at.row < 0 ? at.row : Math.max(0, at.row - PAGE_ROWS), at.column)
    case 'PageDown':
      return to(at.row + PAGE_ROWS, at.column)
    case 'Home':
      return ctrl ? to(0, 0) : to(at.row, 0)
    case 'End':
      return ctrl ? to(size.rows - 1, size.columns - 1) : to(at.row, size.columns - 1)
    default:
      return null
  }
}

/** What is chosen, as it is kept while the page is read again or the filters change: features and places, not positions. */
export interface Chosen {
  features: PlaceFeature[]
  places: Column[]
}
export function chosenIn(matrix: Matrix, block: Block | null): Chosen | null {
  if (!block) return null
  const [r0, r1] = rowsIn(block)
  const [c0, c1] = columnsIn(block)
  const features = matrix.rows.slice(Math.max(0, r0), r1 + 1).map((r) => r.feature)
  const places = matrix.columns.slice(Math.max(0, c0), c1 + 1)
  return features.length > 0 && places.length > 0 ? { features, places } : null
}

/** Where the state can go: the chosen places, the whole of a group one of them is in, or everywhere; each only when it is more than the chosen ones. */
export interface Where {
  value: string
  kind: 'chosen' | 'group' | 'all'
  group: string | null
  places: readonly Column[]
}
export function wheresOf(chosen: Chosen, columns: readonly Column[]): Where[] {
  const groups = [...new Set(chosen.places.flatMap((c) => c.place.group ?? []))]
  const all: Where[] = [
    ...groups.map((group, n): Where => ({ value: `group${n}`, kind: 'group', group, places: columns.filter((c) => c.place.group === group) })),
    { value: 'all', kind: 'all', group: null, places: columns },
  ]
  return [{ value: 'chosen', kind: 'chosen', group: null, places: chosen.places }, ...all.filter((w) => w.places.length > chosen.places.length)]
}

// ---- names to add ----

export interface NamesToAdd {
  names: string[]
  /** The first name that cannot be added, and why. */
  fault: { kind: 'tooLong' | 'twice' | 'exists'; name: string } | { kind: 'tooMany'; room: number } | { kind: 'none' } | null
}
/** The names of a text with one on each line. */
export function namesToAdd(text: string, there: readonly Pick<Place, 'name'>[]): NamesToAdd {
  const names = text.split(/\r\n|\r|\n/u).map((l) => l.replace(/\s+/gu, ' ').trim()).filter(Boolean)
  if (names.length === 0) return { names, fault: { kind: 'none' } }
  const long = names.find((n) => n.length > PLACE_LIMITS.nameChars)
  if (long !== undefined) return { names, fault: { kind: 'tooLong', name: long } }
  const known = new Set(there.flatMap((p) => (p.name === null ? [] : [folded(p.name)])))
  const seen = new Set<string>()
  for (const name of names) {
    if (known.has(folded(name))) return { names, fault: { kind: 'exists', name } }
    if (seen.has(folded(name))) return { names, fault: { kind: 'twice', name } }
    seen.add(folded(name))
  }
  const room = PLACE_LIMITS.places - there.length
  return { names, fault: names.length > room ? { kind: 'tooMany', room } : null }
}

/** A day that has not come yet on the reader's clock. */
export const isLater = (day: string, today: string): boolean => day > today
/** The first day a state can have: a year that somebody has not typed to its end (`0202`) is before it. */
export const FIRST_DAY = '2000-01-01'
/** What is wrong with the day of a state, as the key of its sentence. */
export function sinceFault(needs: (typeof PLACE_DAY)[PlaceState], day: string, today: string): string | null {
  if (needs === 'none') return null
  if (day === '') return needs === 'needed' ? 'specs.places.set.sinceMissing' : null
  if (day < FIRST_DAY) return 'specs.places.set.sinceEarly'
  return isLater(day, today) ? 'specs.places.set.sinceFuture' : null
}
export const todayOf = (now: Date): string => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

// ---- one feature ----

/** The place a reader looks at a feature for, remembered for each project by the id of the place. */
const shownKey = (projectId: string) => `specs.places.shown.${projectId}`
export function rememberedPlace(projectId: string): string | null {
  try {
    return window.localStorage.getItem(shownKey(projectId))
  } catch {
    return null
  }
}
export function rememberPlace(projectId: string, placeId: string | null): void {
  try {
    if (placeId === null) window.localStorage.removeItem(shownKey(projectId))
    else window.localStorage.setItem(shownKey(projectId), placeId)
  } catch {
    // a browser that keeps nothing: the choice holds until the page is left
  }
}

const ONE_KEYS = {
  not_yet: 'specs.places.one.not_yet',
  pilot: 'specs.places.one.pilot',
  live: 'specs.places.one.live',
  off: 'specs.places.one.off',
  not_planned: 'specs.places.one.not_planned',
} as const satisfies Record<PlaceState, string>
const ONE_SINCE_KEYS: Partial<Record<PlaceState, string>> = { pilot: 'specs.places.one.pilotSince', live: 'specs.places.one.liveSince' }

export interface ShownFor {
  place: FeaturePlaces['places'][number]
  number: number
  /** The sentence about its state there. */
  key: string
  /** Which system counts there. */
  counts: ReturnType<typeof usedIn>
  /** The old system's features to look at instead, or as well. */
  old: PlaceOldFeature[]
}
export function shownFor(answer: Pick<FeaturePlaces, 'places' | 'old'>, placeId: string | null): ShownFor | null {
  const n = answer.places.findIndex((p) => p.id === placeId)
  const place = answer.places[n]
  if (!place) return null
  const counts = usedIn(place.state)
  return { place, number: n + 1, key: (place.since && ONE_SINCE_KEYS[place.state]) || ONE_KEYS[place.state], counts, old: counts === 'new' ? [] : answer.old }
}

// ---- what the API refuses ----

/** `stale`: what the page shows is not what is there any more; it reads it again. */
export interface PlaceProblem extends SpecsProblem {
  stale?: boolean
}
const REFUSAL_KEYS = {
  place_exists: 'specs.places.add.exists',
  places_undone: 'specs.places.undo.again',
  places_step_answered: 'specs.places.step.answered',
} as const satisfies Record<PlaceRefusal, string>

/** `asked`: the names of the request, for those that the project has already. */
export function placesProblem(error: unknown, asked?: { names: readonly string[]; t: Translate }): PlaceProblem {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REFUSAL_KEYS, reason)) {
    const at = (detailsOf(error) as { at?: unknown } | null)?.at
    const taken = Array.isArray(at) && asked ? at.flatMap((n) => (typeof n === 'number' && asked.names[n] !== undefined ? [asked.names[n]!] : [])) : []
    return { key: REFUSAL_KEYS[reason as PlaceRefusal], stale: true, ...(reason === 'place_exists' ? { values: { names: asked ? someOf(taken, asked.t) : '' } } : {}) }
  }
  const code = codeOf(error)
  if (code === 'limit_reached') return { key: 'specs.places.add.tooMany', values: { count: 0, formatted: '0' }, stale: true }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    if (fields.some((f) => f.endsWith('since'))) return { key: 'specs.places.set.sinceFuture' }
    if (fields.some((f) => f.endsWith('features') || f.endsWith('places'))) return { key: 'specs.places.problem.gone', stale: true }
  }
  if (code === 'not_found') return { key: 'specs.places.problem.gone', stale: true }
  if (code === 'feature_disabled') return { key: 'specs.places.off', stale: true }
  return specsProblem(error)
}
