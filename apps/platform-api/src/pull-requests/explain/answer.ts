/**
 * Reads what the model wrote about a pull request (PRQ-4). A sentence stays only with lines that are in the difference: a place that is not there is taken
 * out, and a sentence without a place with it. Each place keeps a fingerprint of its lines, so that after a new commit the sentences whose lines are still
 * there can be shown at their new numbers (`stillThere`).
 *
 * Pure.
 */
import { createHash } from 'node:crypto'
import type { PullRequestExplanation, PullRequestPlace, PullRequestSaid } from '@nexgile/platform-client'
import { parsePatch } from '../../review/diff.ts'
import { objectIn } from '../../wiki/plan.ts'
import type { Change } from '../read.ts'

export interface KeptPlace extends PullRequestPlace {
  print: string
}
export interface KeptSaid {
  text: string
  places: KeptPlace[]
}
export interface Explained {
  what: KeptSaid[]
  order: PullRequestExplanation['order']
  risks: KeptSaid[]
  untested: KeptSaid[]
  leftOut: number
}

const MOST = { what: 8, order: 20, risks: 6, untested: 6, places: 4, textChars: 600, nameChars: 80, whyChars: 300 } as const
/** Lines of one place: a longer one shows nothing in particular. */
const PLACE_LINES = 200

const CONTROLS = /[\p{Cc}\u202A-\u202E\u2066-\u2069\u200B\uFEFF]+/gu
const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).toWellFormed()}…` : text)
/** One line of plain words; `code` stays between its signs, a link keeps its words. */
const lineOf = (value: unknown, max: number): string =>
  typeof value === 'string' ? cut(value.replace(/!?\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g, '$1').replace(CONTROLS, ' ').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\s+/g, ' ').trim(), max) : ''

type Side = 'old' | 'new'
/** The lines of a file on one side that the difference shows. */
type Lines = Map<number, string>

/** The changed files by their names, with the lines that can be shown. */
export class ChangedLines {
  private readonly byPath = new Map<string, Change>()
  private readonly lines = new Map<string, Record<Side, Lines>>()
  private readonly byEnd = new Map<string, string | null>()
  private readonly firsts = new Map<string, Map<string, number[]>>()
  constructor(files: readonly Change[]) {
    for (const file of files) {
      this.byPath.set(file.path, file)
      const name = file.path.slice(file.path.lastIndexOf('/') + 1)
      this.byEnd.set(name, this.byEnd.has(name) ? null : file.path)
    }
    for (const file of files) if (file.previousPath && !this.byPath.has(file.previousPath)) this.byPath.set(file.previousPath, file)
  }

  /** The file that a name means: its whole path, or the one file with this name. */
  file(said: string): Change | null {
    const path = said.trim().replace(/^`|`$/g, '').replace(/^\.?\//, '')
    const found = this.byPath.get(path) ?? this.byPath.get(path.replace(/^[ab]\//, ''))
    if (found) return found
    const end = this.byEnd.get(path.slice(path.lastIndexOf('/') + 1))
    return end && end.endsWith(`/${path}`) ? this.byPath.get(end)! : null
  }

  of(path: string, side: Side): Lines {
    let both = this.lines.get(path)
    if (!both) {
      both = { old: new Map(), new: new Map() }
      const patch = this.byPath.get(path)?.patch
      for (const hunk of patch ? parsePatch(patch) : []) {
        for (const l of hunk.lines) {
          if (l.oldLine !== null) both.old.set(l.oldLine, l.text)
          if (l.newLine !== null) both.new.set(l.newLine, l.text)
        }
      }
      this.lines.set(path, both)
    }
    return both[side]
  }

  /** The numbers of the lines that begin a print. */
  beginning(path: string, side: Side, print: string): readonly number[] {
    const key = `${side}:${path}`
    let firsts = this.firsts.get(key)
    if (!firsts) {
      this.firsts.set(key, (firsts = new Map()))
      for (const [n, text] of this.of(path, side)) {
        const first = short(text, 6)
        const there = firsts.get(first)
        if (there) there.push(n)
        else firsts.set(first, [n])
      }
    }
    return firsts.get(print.slice(0, 6)) ?? []
  }
}

const short = (text: string, length: number): string => createHash('sha256').update(text).digest('base64url').slice(0, length)
/** Two parts, of the first line and of all: so lines that moved are found without looking at each place of a long file whole. */
const printOf = (lines: readonly string[]): string => `${short(lines[0]!, 6)}.${short(lines.join('\n'), 16)}`

const PLACE = /^(.+?):\s*(old\b\s*|-)?L?(\d{1,7})(?:\s*(?:[-–—]|to|bis)\s*L?(\d{1,7}))?$/i

function placeOf(said: unknown, changed: ChangedLines): KeptPlace | null {
  const m = typeof said === 'string' ? PLACE.exec(said.trim()) : null
  const file = m && changed.file(m[1]!)
  if (!m || !file) return null
  const [first, last] = [Number(m[3]), Number(m[4] ?? m[3])]
  // of a file that went only the lines of before are there, whatever the model calls them
  const side: Side = m[2] || file.status === 'removed' ? 'old' : 'new'
  const lines = changed.of(file.path, side)
  let from = Math.min(first, last)
  const until = Math.min(Math.max(first, last), from + PLACE_LINES - 1)
  while (from <= until && !lines.has(from)) from += 1
  if (from > until) return null
  let to = from
  while (to < until && lines.has(to + 1)) to += 1
  return { path: file.path, side, from, to, print: printOf(Array.from({ length: to - from + 1 }, (_, i) => lines.get(from + i)!)) }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const listIn = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value])

function saidIn(value: unknown, most: number, changed: ChangedLines, mask: (text: string) => string): KeptSaid[] {
  const out: KeptSaid[] = []
  for (const one of listIn(value).slice(0, 40)) {
    if (!isObject(one) || out.length >= most) continue
    const text = lineOf(typeof one['text'] === 'string' ? mask(one['text']) : null, MOST.textChars)
    const places: KeptPlace[] = []
    for (const place of listIn(one['lines']).slice(0, 12).map((said) => placeOf(said, changed))) {
      if (place && places.length < MOST.places && !places.some((p) => p.path === place.path && p.side === place.side && p.from === place.from && p.to === place.to)) places.push(place)
    }
    if (text !== '' && places.length > 0 && !out.some((s) => s.text === text)) out.push({ text, places })
  }
  return out
}

/** The files in the groups that the model proposes; what needs no reading stays where it is, and each file is in the first group that names it. */
function orderIn(value: unknown, files: readonly Change[], changed: ChangedLines, mask: (text: string) => string): Explained['order'] {
  const toRead = files.filter((f) => f.quiet === null).map((f) => f.path)
  const groups = listIn(value).slice(0, 60).filter(isObject).map((group) => ({
    name: lineOf(typeof group['name'] === 'string' ? mask(group['name']) : null, MOST.nameChars), why: lineOf(typeof group['why'] === 'string' ? mask(group['why']) : null, MOST.whyChars),
    said: listIn(group['files']).filter((f): f is string => typeof f === 'string').slice(0, 1_000), paths: new Set<string>(),
  }))
  const taken = new Set<string>()
  const take = (group: (typeof groups)[number], path: string) => {
    if (taken.has(path)) return
    taken.add(path)
    group.paths.add(path)
  }
  const isToRead = new Set(toRead)
  // a file that is named goes before a folder that has it
  for (const group of groups) {
    for (const said of group.said) {
      const path = changed.file(said)?.path
      if (path && isToRead.has(path)) take(group, path)
    }
  }
  for (const group of groups) {
    for (const said of group.said) {
      const folder = said.trim().replace(/^\.?\//, '').replace(/\*+$/, '')
      if (folder.endsWith('/')) for (const path of toRead) if (path.startsWith(folder)) take(group, path)
    }
  }
  return groups.flatMap(({ name, why, paths }) => (name !== '' && paths.size > 0 ? [{ name, why, paths: [...paths] }] : [])).slice(0, MOST.order)
}

/** Null: the answer cannot be used, or nothing of it can be shown by lines of the difference. */
export function explainedIn(answer: string, files: readonly Change[], more: { leftOut: number; mask: (text: string) => string }): Explained | null {
  const said = objectIn(answer)
  if (!said) return null
  const changed = new ChangedLines(files)
  const what = saidIn(said['what'], MOST.what, changed, more.mask)
  if (what.length === 0) return null
  return {
    what, order: orderIn(said['order'], files, changed, more.mask), risks: saidIn(said['risks'], MOST.risks, changed, more.mask), untested: saidIn(said['untested'], MOST.untested, changed, more.mask), leftOut: more.leftOut,
  }
}

/** The same lines in the difference of another commit, the nearest ones when they stand there several times. */
function foundAgain(place: KeptPlace, changed: ChangedLines): KeptPlace | null {
  const file = changed.file(place.path)
  if (!file) return null
  const lines = changed.of(file.path, place.side)
  const length = place.to - place.from
  for (const from of [...changed.beginning(file.path, place.side, place.print)].sort((a, b) => Math.abs(a - place.from) - Math.abs(b - place.from))) {
    const texts: string[] = []
    for (let n = from; n <= from + length && lines.has(n); n += 1) texts.push(lines.get(n)!)
    if (texts.length === length + 1 && printOf(texts) === place.print) return { ...place, path: file.path, from, to: from + length }
  }
  return null
}

/** What an explanation of an earlier commit still shows: sentences that lost all their lines are left out, and files that are not changed any more. */
export function stillThere(content: Explained, files: readonly Change[]): Explained {
  const changed = new ChangedLines(files)
  const keep = (said: readonly KeptSaid[]): KeptSaid[] => said.flatMap(({ text, places }) => {
    const now = places.flatMap((p) => foundAgain(p, changed) ?? [])
    return now.length > 0 ? [{ text, places: now }] : []
  })
  const toRead = new Set(files.filter((f) => f.quiet === null).map((f) => f.path))
  return {
    what: keep(content.what), risks: keep(content.risks), untested: keep(content.untested), leftOut: content.leftOut,
    order: content.order.flatMap((group) => {
      const paths = group.paths.filter((path) => toRead.has(path))
      return paths.length > 0 ? [{ ...group, paths }] : []
    }),
  }
}

export const saidView = (said: readonly KeptSaid[]): PullRequestSaid[] => said.map(({ text, places }) => ({ text, places: places.map(({ path, side, from, to }) => ({ path, side, from, to })) }))
