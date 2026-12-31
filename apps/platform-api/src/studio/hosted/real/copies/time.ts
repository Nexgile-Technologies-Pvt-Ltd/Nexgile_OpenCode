/**
 * Which copies there are, back to which moments they lead, and what of them goes because its time is over (RDY-7). Each moment of the last 7 days, and one copy a day for 35 days. Nothing here asks a database or a place.
 */
import { STUDIO_HOSTED_COPIES as C } from '@nexgile/platform-client'
import { nextCronTime } from '@nexgile/shared/automations/cron-next'
import type { ListedFile } from '../buckets.ts'
import type { BeginCopy } from '../spec.ts'
import type { HostedRow } from '../store.ts'
import type { CopyRow } from './store.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** A file that is just being written, or of a copy that is being made, is left alone. */
const JUST_NOW_MS = DAY
const HALF_MADE_MS = 2 * DAY

export type Made = CopyRow & { state: 'made'; chain: string; fromFile: string; toFile: string; moment: Date; bytes: number }
const isMade = (copy: CopyRow): copy is Made => copy.state === 'made'
/** The newest first. */
export const madeOf = (copies: readonly CopyRow[]): Made[] => copies.filter(isMade).sort((a, b) => b.moment.getTime() - a.moment.getTime())

type Line = Pick<HostedRow, 'copiesChain' | 'copiedUntil'>
/** How far the log goes that belongs to this copy. */
const endOf = (copy: Made, { copiesChain, copiedUntil }: Line): Date => (copy.chain === copiesChain ? copiedUntil : copy.untilAt) ?? copy.moment

export interface Range {
  from: Date
  to: Date
}
/** The times within which it goes back to each moment, the newest first. Between two of them there is a gap: another line of the log began. */
export function rangesOf(copies: readonly CopyRow[], line: Line, now: number): Range[] {
  const made = madeOf(copies)
  const since = now - C.everyMomentDays * DAY
  return [...new Set(made.map(({ chain }) => chain))].flatMap((chain) => {
    const mine = made.filter((one) => one.chain === chain)
    const [from, to] = [Math.max(since, mine.at(-1)!.moment.getTime()), endOf(mine[0]!, line).getTime()]
    return to > from ? [{ from: new Date(from), to: new Date(to) }] : []
  })
}

/** How it comes back to this moment. Null: there is no way to it. */
export function beginAt(id: string, at: Date, copies: readonly CopyRow[], line: Line, now: number): BeginCopy | null {
  if (!rangesOf(copies, line, now).some(({ from, to }) => at >= from && at <= to)) return null
  const base = madeOf(copies).find((one) => one.moment <= at && endOf(one, line) >= at)
  return base ? { id, base: base.id, point: base.id, to: { kind: 'at', at: at.toISOString() } } : null
}
/** Exactly as this copy has it. */
export const beginWith = (id: string, copy: Pick<CopyRow, 'id'>): BeginCopy => ({ id, base: copy.id, point: copy.id, to: { kind: 'point' } })

/** To try it, the log between two copies is needed as well, when there are two. */
export function beginToTry(id: string, copies: readonly CopyRow[], now: number): BeginCopy | null {
  const [newest, ...others] = madeOf(copies)
  if (!newest) return null
  const before = others.find((one) => one.chain === newest.chain && now - one.moment.getTime() < C.everyMomentDays * DAY)
  return { id, base: (before ?? newest).id, point: newest.id, to: { kind: 'point' } }
}

/** What is tried when the volume is lost, one after the other: everything that was copied; else the newest copy by itself, because its log can be broken; else the one before. None: there is no copy. */
export function waysAfterLoss(id: string, copies: readonly CopyRow[]): BeginCopy[] {
  const [newest, before] = madeOf(copies)
  return newest ? [{ ...beginWith(id, newest), to: { kind: 'end' } }, beginWith(id, newest), ...(before ? [beginWith(id, before)] : [])] : []
}

export interface Over {
  /** Whole copies whose time is over. What says what one of them is goes first, so none is taken for a whole one afterwards. */
  copies: string[]
  /** Other files: of the log, files of the Runtime, and what was only half made. */
  files: string[]
}

const NAME = /^(?:base\/([^/]+)\/(\w+)|log\/([^/]+)\/([0-9A-F]{24}|[^/]+)|files\/([^/]+)\/\w+|(gone)\/([^/]+)|since\/([^/]+))$/

/** `all`: everything in the place, in any order. */
export function overIn(all: readonly ListedFile[], copies: readonly CopyRow[], now: number): Over {
  const made = madeOf(copies)
  const old = now - C.days * DAY
  const since = now - C.everyMomentDays * DAY
  // the last one stays, however old it is
  const gone = made.slice(1).filter(({ moment }) => moment.getTime() < old)
  const kept = made.filter((one) => !gone.includes(one))
  const making = new Set(copies.filter(({ state }) => state === 'making').map(({ id }) => id))
  const isKept = new Set(kept.map(({ id }) => id))
  /** Of each line of the log: from this file on everything, for the moments of the last days; and what each older copy needs by itself. */
  const lines = new Map<string, { from: string | null; pieces: Array<[string, string]> }>()
  for (const chain of new Set(kept.map((one) => one.chain))) {
    const mine = kept.filter((one) => one.chain === chain)
    const isRecent = mine[0]!.untilAt === null || mine[0]!.untilAt.getTime() >= since
    lines.set(chain, { from: isRecent ? (mine.find(({ moment }) => moment.getTime() <= since) ?? mine.at(-1)!).fromFile : null, pieces: mine.map(({ fromFile, toFile }) => [fromFile, toFile]) })
  }
  const files: string[] = []
  const versions = new Map<string, ListedFile[]>()
  const goneSince = new Map<string, ListedFile>()
  for (const file of all) {
    const [, base, , chain, piece, name, isGone, goneName, done] = NAME.exec(file.key) ?? []
    const age = now - file.at.getTime()
    if (base !== undefined) {
      if (!isKept.has(base) && !making.has(base) && !gone.some(({ id }) => id === base) && age > HALF_MADE_MS) files.push(file.key)
    } else if (chain !== undefined) {
      const line = lines.get(chain)
      const isNeeded = line !== undefined && (!/^[0-9A-F]{24}$/.test(piece!) || (line.from !== null && piece! >= line.from) || line.pieces.some(([from, to]) => piece! >= from && piece! <= to))
      // of a line that has no whole copy yet, nothing is known: its first one is being made
      if (!isNeeded && age > (line ? JUST_NOW_MS : C.everyMomentDays * DAY)) files.push(file.key)
    } else if (name !== undefined) versions.set(name, [...(versions.get(name) ?? []), file])
    else if (isGone !== undefined) goneSince.set(goneName!, file)
    else if (done !== undefined && file.at.getTime() < old) files.push(file.key)
  }
  // a copy of the database that is as old as the oldest one can name a file that went a little later
  const before = old - DAY
  for (const [name, found] of versions) {
    found.sort((a, b) => a.at.getTime() - b.at.getTime())
    const mark = goneSince.get(name)
    const isAllGone = mark !== undefined && mark.at.getTime() < before && found.at(-1)!.at <= mark.at
    found.forEach((file, i) => {
      const next = found[i + 1]
      if (isAllGone || (next !== undefined && next.at.getTime() < before)) files.push(file.key)
    })
  }
  for (const [name, mark] of goneSince) {
    const found = versions.get(name)
    if (mark.at.getTime() < before && (!found || found.at(-1)!.at <= mark.at)) files.push(mark.key)
  }
  return { copies: gone.map(({ id }) => id), files }
}

/** The first time of the window from then on. In the night in which the clock goes forward, an hour that there is not is the one after it; one that comes twice is the first. */
export const nextWindow = ({ windowDay, windowHour, windowZone }: Pick<HostedRow, 'windowDay' | 'windowHour' | 'windowZone'>, from: number): Date => nextCronTime(`0 ${windowHour} * * ${windowDay}`, windowZone, new Date(from - 1))!
