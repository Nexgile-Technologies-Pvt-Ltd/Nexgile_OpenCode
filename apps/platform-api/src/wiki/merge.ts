/**
 * What becomes of the parts of a page when it is written again (docs/cloud/repository-wiki.md). A part that a person wrote stays,
 * where it was, and so does it that they took one away; the agent's text for such a part is an offer. Everything else is the agent's.
 *
 * Also here: what a person's change of the whole text means for the parts, and where lines went that read otherwise now.
 *
 * Pure: no host and no database.
 */
import { isSameRange, LINES_RE, namedInText, nameOfRange, rangesIn, withMovedLines, type KeptLines, type LineRange } from './lines.ts'
import type { SectionChange } from './changes.ts'
import type { SectionText } from './text.ts'

/** Lines behind a part of a person that read otherwise now keep the commit at which they were right (`at`). */
export type SectionLines = KeptLines & { at?: string }

export interface MergeSection {
  id: string
  heading: string
  body: string
  lines: readonly SectionLines[]
  byHand: boolean
  writtenBy: string | null
  writtenAt: Date
  isRemoved: boolean
  look: { commit: string; at: Date; offer: { body: string; lines: readonly KeptLines[] } | null } | null
}

export interface FreshSection {
  heading: string
  body: string
  lines: readonly KeptLines[]
}

const nameOf = (heading: string): string => heading.trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * The part with its lines where they are at `commit`. When a person wrote it and some of its lines read otherwise, it wants a look;
 * one that wants a look already keeps the commit since when.
 */
export function atCommit(section: MergeSection, change: SectionChange | undefined, commit: { sha: string; before: string; at: Date }, isToLookAt = false): MergeSection {
  if (!change) return section
  const to = (moved: SectionChange['moved']) => (range: LineRange) => moved.find((one) => isSameRange(one.from, range))?.to ?? null
  const body = withMovedLines(section.body, to(change.moved))
  if (!section.byHand) return { ...section, body, lines: change.lines }
  const stale = section.lines.filter((kept) => change.stale.some((range) => isSameRange(range, kept))).map((kept) => ({ ...kept, at: kept.at ?? commit.before }))
  let look = section.look
  if (look) {
    // the code is again what it was when they wrote it
    if (stale.length === 0 && section.lines.some((kept) => kept.at !== undefined)) look = null
    else if (look.offer) look = { ...look, offer: change.offer && { body: withMovedLines(look.offer.body, to(change.offer.moved)), lines: change.offer.lines } }
  } else if (!section.isRemoved && (change.changed.length > 0 || isToLookAt)) look = { commit: commit.sha, at: commit.at, offer: null }
  return { ...section, body, lines: [...change.lines, ...stale], look }
}

/** The text of a person's part with its old lines where they are now; null: they are nowhere any more, and are not named. */
export function settled(section: MergeSection, places: ReadonlyMap<string, KeptLines | null>): MergeSection {
  const placeOf = (range: LineRange): LineRange | null => {
    const place = places.get(nameOfRange(range))
    return place === undefined ? range : place
  }
  const body = section.body
    .replace(LINES_RE, (whole, inner: string) => {
      const ranges = rangesIn(inner)
      return ranges.length === 0 ? whole : namedInText(ranges.flatMap((range) => placeOf(range) ?? []))
    })
    .replace(/[ \t]+$/gm, '')
  const lines = section.lines.flatMap((kept): KeptLines[] => {
    const { at: _, ...line } = kept
    const place = places.get(nameOfRange(kept))
    return place === undefined ? [line] : place ? [place] : []
  })
  return { ...section, body, lines: lines.filter((line, i) => lines.findIndex((other) => isSameRange(other, line)) === i), look: null }
}

const made = (fresh: FreshSection, at: Date, id = Bun.randomUUIDv7()): MergeSection => ({ id, ...fresh, byHand: false, writtenBy: null, writtenAt: at, isRemoved: false, look: null })

/** The whole page anew: `fresh` in its order, with every part that a person wrote or took away in its old place. */
export function wholeAnew(current: readonly MergeSection[], fresh: readonly FreshSection[], at: Date): MergeSection[] {
  const own = current.filter((section) => section.byHand)
  const agent = new Map(current.filter((section) => !section.byHand).map((section) => [nameOf(section.heading), section]))
  const out: MergeSection[] = []
  const placed = new Set<string>()
  for (const one of fresh) {
    const person = own.find((section) => nameOf(section.heading) === nameOf(one.heading) && !placed.has(section.id))
    if (person) {
      placed.add(person.id)
      out.push(person.look && !person.isRemoved ? { ...person, look: { ...person.look, offer: { body: one.body, lines: one.lines } } } : person)
      continue
    }
    const before = agent.get(nameOf(one.heading))
    agent.delete(nameOf(one.heading))
    // the same words: a link to the part and the time when it was written stay
    out.push(before ? (before.body === one.body ? { ...before, lines: one.lines } : made(one, at, before.id)) : made(one, at))
  }
  for (const section of own) {
    if (placed.has(section.id)) continue
    // behind the part that it stood behind
    const place = current.indexOf(section)
    let after = -1
    for (let i = place - 1; i >= 0 && after < 0; i--) after = current[i]!.isRemoved ? -1 : out.findIndex((other) => other.id === current[i]!.id || nameOf(other.heading) === nameOf(current[i]!.heading))
    out.splice(place === 0 ? 0 : after < 0 ? out.length : after + 1, 0, section)
  }
  return out
}

/** Only the parts `again` anew. A part of the agent that `fresh` leaves out has nothing to say any more and goes. */
export function partsAnew(current: readonly MergeSection[], again: ReadonlySet<string>, fresh: readonly FreshSection[], at: Date): MergeSection[] {
  const left = [...fresh]
  const take = (heading: string): FreshSection | null => {
    const i = left.findIndex((one) => nameOf(one.heading) === nameOf(heading))
    return i < 0 ? null : left.splice(i, 1)[0]!
  }
  const asked = current.filter((section) => again.has(section.id))
  const found = new Map(asked.map((section) => [section.id, take(section.heading)]))
  // a part that got another heading: the first one without a text takes the first text without a part
  const known = new Set(current.map((section) => nameOf(section.heading)))
  const missing = asked.filter((section) => found.get(section.id) === null)
  const renamed = left.filter((one) => !known.has(nameOf(one.heading)))
  if (missing.length > 0 && missing.length === renamed.length) {
    missing.forEach((section, i) => {
      found.set(section.id, renamed[i]!)
      left.splice(left.indexOf(renamed[i]!), 1)
    })
  }
  const out: MergeSection[] = []
  for (const section of current) {
    if (!again.has(section.id)) {
      // one that nobody asked for is not taken, however well it is meant
      take(section.heading)
      out.push(section)
      continue
    }
    const text = found.get(section.id) ?? null
    if (section.byHand) out.push(section.look && text ? { ...section, look: { ...section.look, offer: { body: text.body, lines: text.lines } } } : section)
    else if (text) out.push(text.body === section.body ? { ...section, lines: text.lines } : made(text, at, section.id))
  }
  return [...out, ...left.map((one) => made(one, at))]
}

export const isSamePage = (a: readonly MergeSection[], b: readonly MergeSection[]): boolean =>
  a.length === b.length && a.every((section, i) => section.id === b[i]!.id && section.heading === b[i]!.heading && section.body === b[i]!.body && section.isRemoved === b[i]!.isRemoved && section.look?.offer?.body === b[i]!.look?.offer?.body && Boolean(section.look) === Boolean(b[i]!.look))

// ── a person's change ───────────────────────────────────────────────────────

/** The text of a section as it was written, and what of it a person has to have changed so that it is theirs. */
const words = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * The parts after a person changed the text of the page: one with other words is theirs from now on, one that is not there any more
 * stays away, and one that is as it was is still the agent's. `isMine`: parts that changed, for their lines.
 */
export function changedByPerson(current: readonly MergeSection[], text: readonly SectionText[], person: { userId: string; at: Date }): Array<MergeSection & { isNew: boolean }> {
  const left = current.filter((section) => !section.isRemoved)
  const kept = new Map<number, MergeSection>()
  const match = (test: (section: MergeSection, one: SectionText) => boolean) => {
    text.forEach((one, i) => {
      if (kept.has(i)) return
      const at = left.findIndex((section) => test(section, one))
      if (at >= 0) kept.set(i, left.splice(at, 1)[0]!)
    })
  }
  match((section, one) => nameOf(section.heading) === nameOf(one.heading) && words(section.body) === words(one.text))
  match((section, one) => nameOf(section.heading) === nameOf(one.heading))
  match((section, one) => words(section.body) === words(one.text) && one.text !== '')
  const out = text.map((one, i): MergeSection & { isNew: boolean } => {
    const before = kept.get(i)
    if (before && before.heading === one.heading && words(before.body) === words(one.text)) return { ...before, isNew: false }
    return { id: before?.id ?? Bun.randomUUIDv7(), heading: one.heading, body: one.text, lines: before?.lines ?? [], byHand: true, writtenBy: person.userId, writtenAt: person.at, isRemoved: false, look: null, isNew: true }
  })
  const gone = [
    ...current.filter((section) => section.isRemoved && !text.some((one) => nameOf(one.heading) === nameOf(section.heading))),
    // what the agent would only write again is remembered; a person's own part is simply gone
    ...left.filter((section) => !section.byHand).map((section) => ({ ...section, body: '', lines: [], byHand: true, writtenBy: person.userId, writtenAt: person.at, isRemoved: true, look: null })),
  ]
  return [...out, ...gone.map((section) => ({ ...section, isNew: false }))]
}

// ── where changed lines went ────────────────────────────────────────────────

/**
 * Where a range of a file is after a change of its text: between the nearest lines before and behind it that are the same and stand
 * only once in both. Null when nothing is there any more.
 */
export function rangeAfter(range: Pick<LineRange, 'from' | 'to'>, before: readonly string[], now: readonly string[]): { from: number; to: number } | null {
  const once = (lines: readonly string[]): Map<string, number> => {
    const places = new Map<string, number>()
    lines.forEach((line, i) => {
      const text = line.trim()
      if (text.length > 1) places.set(text, places.has(text) ? 0 : i + 1)
    })
    return places
  }
  const [old, fresh] = [once(before), once(now)]
  const placeNow = (line: number): number | null => {
    const text = before[line - 1]!.trim()
    const place = fresh.get(text)
    return old.get(text) && place ? place : null
  }
  let from = 1
  for (let line = Math.min(range.from, before.length); line >= 1; line--) {
    const place = placeNow(line)
    if (place) {
      from = line === range.from ? place : place + 1
      break
    }
  }
  let to = now.length
  for (let line = Math.max(1, range.to); line <= before.length; line++) {
    const place = placeNow(line)
    if (place && place >= from) {
      to = line === range.to ? place : place - 1
      break
    }
  }
  while (from <= to && (now[from - 1] ?? '').trim() === '') from++
  while (to >= from && (now[to - 1] ?? '').trim() === '') to--
  return from <= to ? { from, to } : null
}
