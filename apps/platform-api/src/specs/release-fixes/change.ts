/**
 * RPO-14: whether a change that was made on one branch is on another one too, by what it says and not by its commit.
 *
 * `placesOf` reads a commit's diff as places: the lines that went, the lines that came, and up to three lines before and
 * after them. `answerOf` looks for one place in the other branch's version of the file:
 *
 * - `there`: the new lines are in the file, and the old ones are not in their place any more;
 * - `missing`: the old lines are still there, or nothing of the new ones is while the lines around them are;
 * - `unclear`: neither, because the file was changed there in another way.
 *
 * What does not count: spaces and line breaks (a line is compared without any), braces at its ends and lines without a
 * letter or a digit, the lines' numbers (they are looked for in the whole file), and a neighbour that is different: some of the
 * lines around a place decide only where the same words are in the file twice. Of a place with five lines or more, one in
 * five may differ, as when a person adapted the fix.
 *
 * Only hashes of the lines are kept (`Place`), never the code: with them a later version of the file is compared without the
 * commit, which the host may not have any more when its branch is gone. Short lines are marked (`~`): `return null` in a file
 * says little by itself, so it counts only beside a line that was beside it in the change.
 *
 * Pure.
 */
import { createHash } from 'node:crypto'
import type { ReleaseFixAnswer } from '@nexgile/platform-client'
import { isIndexedPath } from '@nexgile/shared/codebase-index/file-rules'
import { fileTypeOf } from '@nexgile/shared/codebase-index/file-types'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'

/** One place that a change changed, its lines as `keyOf` keeps them. */
export interface Place {
  path: string
  /** The path that the file had before, when the change renamed it. */
  was?: string
  /** Where the place starts in the changed file; null for a file that is compared whole. */
  line: number | null
  gone: string[]
  came: string[]
  before: string[]
  after: string[]
  /** The change made the file, or took it away. */
  file?: 'added' | 'removed'
  /** Of a file without a diff (a very large one, or one of a very large change): its blob after the change. */
  blob?: string | null
}

/** What a commit changed in one file, as the Git hosts' clients answer it. */
export interface ChangedFile {
  path: string
  previousPath: string | null
  status: string
  patch: string | null
  /** False: the host shows no diff for it. */
  edited?: boolean | undefined
}

/** Lines of context kept on each side. */
const CONTEXT = 3
/** A line of fewer characters, without its spaces, is a short one. */
const SHORT = 14
/** Lines around a match in which its context is looked for. */
const NEAR = 6
/** A line that is in the file more often than this is looked at in its first places only. */
const STARTS = 500
/** Lines of one place that are kept: a longer one is known by its first ones. */
const PLACE_LINES = 200
/** Lines kept of one change. The files after that many are compared whole. */
const CHANGE_LINES = 4000

/** A line without its spaces, and without a brace at either end: which line that stands on is a matter of style. */
const bare = (line: string): string => line.replace(/\s+/g, '').replace(/^[{}]+|(?<![{}])[{}]+$/g, '')
const says = (line: string): boolean => /[\p{L}\p{N}]/u.test(line)

/** A line as it is kept; null for one that says nothing (empty, or brackets only). */
export function keyOf(line: string): string | null {
  const text = bare(line)
  if (!says(text)) return null
  return `${text.length < SHORT ? '~' : ''}${createHash('sha256').update(text).digest('hex').slice(0, 12)}`
}

const keysOf = (lines: readonly string[]): string[] => lines.map(keyOf).filter((k): k is string => k !== null)
const strong = (key: string): boolean => !key.startsWith('~')

/** The lines of a file that say something, as they are kept. */
export const fileKeys = (text: string): string[] => keysOf(text.split('\n'))

// ── which files, and which lines ────────────────────────────────────────────

/**
 * Whether a fix can be in the file: the product's own code and its settings. Not tests, texts, lock files, or what is
 * generated or copied, by the path alone: a release branch has those of its own.
 */
export function mayHoldFix(path: string): boolean {
  if (!isIndexedPath(path) || isTestPath(path)) return false
  const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const dot = base.lastIndexOf('.')
  return fileTypeOf(base, dot > 0 ? base.slice(dot + 1) : '')?.group !== 'document'
}

const VERSION = /\bv?\d+(?:\.\d+){1,3}(?:[-+.][\w.-]+)?/g
/** A release has a version number of its own: a line that changed nothing else is no fix. */
function onlyVersion(path: string, gone: readonly string[], came: readonly string[]): boolean {
  if (gone.length !== came.length || gone.length === 0) return false
  const named = /version/i.test(path.slice(path.lastIndexOf('/') + 1))
  return gone.every((g, i) => (named || /version/i.test(g)) && bare(g).replace(VERSION, '#') === bare(came[i]!).replace(VERSION, '#'))
}

// ── a diff as places ────────────────────────────────────────────────────────

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/

/** The places of one file's diff. */
function placesInPatch(path: string, patch: string): Array<Omit<Place, 'path'>> {
  const out: Array<Omit<Place, 'path'>> = []
  let same: string[] = []
  let gone: string[] = []
  let came: string[] = []
  let before: string[] = []
  /** The last place still takes the lines after it. */
  let open: Omit<Place, 'path'> | null = null
  let line = 1
  let start = 1

  const close = () => {
    if (gone.length + came.length === 0) return
    let [g, c] = [gone, came]
    // what is on both sides (only its spaces changed) stands around the place
    const equal = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && bare(a) === bare(b)
    while (equal(g[0], c[0])) {
      before.push(g[0]!)
      g = g.slice(1)
      c = c.slice(1)
      start++
    }
    const tail: string[] = []
    while (equal(g.at(-1), c.at(-1))) {
      tail.unshift(g.at(-1)!)
      g = g.slice(0, -1)
      c = c.slice(0, -1)
    }
    const place = { line: start, gone: keysOf(g).slice(0, PLACE_LINES), came: keysOf(c).slice(0, PLACE_LINES), before: keysOf(before).slice(-CONTEXT), after: keysOf(tail).slice(0, CONTEXT) }
    if (place.gone.length + place.came.length > 0 && !onlyVersion(path, g.filter(says), c.filter(says))) {
      out.push(place)
      open = place
    }
    same = tail
    gone = []
    came = []
  }

  for (const raw of patch.split('\n')) {
    const hunk = HUNK.exec(raw)
    if (hunk) {
      close()
      same = []
      open = null
      line = Number(hunk[1])
      continue
    }
    const text = raw.slice(1)
    if (raw.startsWith('-') || raw.startsWith('+')) {
      if (gone.length + came.length === 0) {
        before = same
        same = []
        start = line
      }
      if (raw.startsWith('+')) {
        came.push(text)
        line++
      } else gone.push(text)
      continue
    }
    if (raw.startsWith('\\')) continue
    close()
    same.push(text)
    const key = keyOf(text)
    const last = open as Omit<Place, 'path'> | null
    if (key && last && last.after.length < CONTEXT) last.after.push(key)
    line++
  }
  close()
  return out
}

/** The places of a commit in the files that may hold a fix. */
export function placesOf(files: readonly ChangedFile[]): Place[] {
  let lines = 0
  return files.flatMap((f): Place[] => {
    if (!mayHoldFix(f.path)) return []
    const was = f.previousPath && f.previousPath !== f.path ? { was: f.previousPath } : {}
    const file = f.status === 'added' || f.status === 'removed' ? { file: f.status as 'added' | 'removed' } : {}
    const whole: Place = { path: f.path, ...was, line: null, gone: [], came: [], before: [], after: [], ...file }
    // taken away: only whether it is there counts
    if (f.status === 'removed') return [whole]
    if (f.patch === null) return f.status === 'renamed' && !f.edited ? [] : [{ ...whole, blob: null }]
    if (lines > CHANGE_LINES) return [{ ...whole, blob: null }]
    const places = placesInPatch(f.path, f.patch)
    for (const p of places) lines += p.gone.length + p.came.length
    return places.map((p) => ({ path: f.path, ...was, ...file, ...p }))
  })
}

/** The same for the same change, on whatever branch and wherever in the file: what a fix is known by. */
export function changeKey(places: readonly Place[]): string {
  const parts = places.map((p) => JSON.stringify([p.path, p.file ?? '', p.blob ?? '', p.gone, p.came])).sort()
  return createHash('sha256').update(parts.join('\n')).digest('hex')
}

// ── one place in another version of the file ────────────────────────────────

/** How many of the lines around the change are around `from`..`to` too; a short one counts half. */
function around(file: readonly string[], from: number, to: number, place: Pick<Place, 'before' | 'after'>): number {
  const near = (keys: readonly string[], lines: readonly string[]) => keys.reduce((n, k) => n + (lines.includes(k) ? (strong(k) ? 2 : 1) : 0), 0)
  return near(place.before, file.slice(Math.max(0, from - NEAR), from)) + near(place.after, file.slice(to + 1, to + 1 + NEAR))
}

/** Where `lines` are in the file, one after the other: how much around the best such place is the same, or -1. */
function find(lines: readonly string[], file: readonly string[], place: Pick<Place, 'before' | 'after'>): number {
  if (lines.length === 0) return -1
  const spare = Math.floor(lines.length / 5)
  const room = Math.max(3, Math.ceil(lines.length / 2))
  const firsts = lines.slice(0, spare + 1)
  let best = -1
  let starts = 0
  for (let from = 0; from < file.length && starts < STARTS; from++) {
    const first = firsts.indexOf(file[from]!)
    if (first < 0) continue
    starts++
    const window = file.slice(from, from + lines.length + room)
    let missed = first
    let at = 0
    for (let i = first + 1; i < lines.length && missed <= spare; i++) {
      const next = window.indexOf(lines[i]!, at + 1)
      if (next < 0) missed++
      else at = next
    }
    if (missed <= spare) best = Math.max(best, around(file, from, from + at, place))
  }
  return best
}

/** The share of the lines that say much which are anywhere in the file; null when all are short. */
function shareIn(lines: readonly string[], file: ReadonlySet<string>): number | null {
  const count = lines.filter(strong)
  return count.length === 0 ? null : count.filter((k) => file.has(k)).length / count.length
}

/**
 * Whether the change of one place is in `file`, the other branch's version (`fileKeys`), or null when that branch has no
 * such file. `blob`: the file there, for a place that is compared whole.
 */
export function answerOf(place: Place, file: readonly string[] | null, blob: string | null = null): ReleaseFixAnswer {
  if (place.file === 'removed') return file === null && blob === null ? 'there' : 'missing'
  if (place.blob !== undefined) {
    if (blob === null) return place.file === 'added' ? 'missing' : 'unclear'
    return place.blob !== null && place.blob === blob ? 'there' : 'unclear'
  }
  // a file that the change made, or one that the other branch does not have any more
  if (file === null) return place.file === 'added' ? 'missing' : 'unclear'

  const came = find(place.came, file, place)
  const gone = find(place.gone, file, place)
  // words that are found with nothing around them say it only when there is much of them
  const sure = (score: number, lines: readonly string[]) => score > 0 || lines.some(strong)
  const all = new Set(file)

  if (place.came.length === 0) {
    if (gone >= 0) return sure(gone, place.gone) ? 'missing' : 'unclear'
    return (shareIn(place.gone, all) ?? 0) >= 0.5 ? 'unclear' : 'there'
  }
  if (came >= 0 && gone >= 0) return came > gone ? 'there' : gone > came ? 'missing' : 'unclear'
  if (came >= 0) return sure(came, place.came) ? 'there' : 'unclear'

  const some = shareIn(place.came, all) ?? 0
  if (gone >= 0) return some < 0.5 && sure(gone, place.gone) ? 'missing' : 'unclear'
  if (some > 0) return 'unclear'
  if (place.gone.length > 0) return (shareIn(place.gone, all) ?? 0) >= 0.5 ? 'missing' : 'unclear'
  // nothing of what was added is there: it is missing where the lines around it are
  const context = [...place.before, ...place.after]
  return context.length === 0 || context.some((k) => strong(k) && all.has(k)) || besideEachOther(place, file) ? 'missing' : 'unclear'
}

/** For an addition between short lines: the last one before it and the first one after it stand together in the file. */
function besideEachOther(place: Pick<Place, 'before' | 'after'>, file: readonly string[]): boolean {
  const last = place.before.at(-1)
  const first = place.after[0]
  return last !== undefined && first !== undefined && file.some((k, i) => k === last && file[i + 1] === first)
}

/** The lines that stand where the place is: between the last lines before it and the first ones after it; null when they are not there once. */
function between(place: Pick<Place, 'before' | 'after'>, file: readonly string[]): string[] | null {
  const at = (keys: readonly string[]) => (keys.length === 0 ? [] : file.flatMap((_, i) => (keys.every((k, n) => file[i + n] === k) ? [i] : [])))
  const [start, second] = at(place.before)
  if (start === undefined || second !== undefined || !place.before.some(strong)) return null
  const from = start + place.before.length
  const ends = at(place.after).filter((i) => i >= from)
  return ends.length === 0 ? null : file.slice(from, ends[0])
}

/**
 * Whether the two branches say the same where the place is, whatever that is: a fix that a later commit of the release
 * branch changed again comes to the other branch in its last form.
 */
export function sameThere(place: Place, release: readonly string[] | null, other: readonly string[] | null): boolean {
  if (place.file === 'removed' || place.blob !== undefined || !release || !other) return false
  if (release.length === other.length && release.every((k, i) => other[i] === k)) return true
  const a = between(place, release)
  const b = between(place, other)
  return a !== null && b !== null && a.length === b.length && a.every((k, i) => b[i] === k)
}

/** One answer for a change of several places: missing when any place is, else unclear when any is. */
export function answerOfAll(answers: readonly ReleaseFixAnswer[]): ReleaseFixAnswer {
  return answers.includes('missing') ? 'missing' : answers.includes('unclear') ? 'unclear' : 'there'
}
