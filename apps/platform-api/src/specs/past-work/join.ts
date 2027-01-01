/**
 * PAS-1: which pieces of merged work are one: the same ticket, also over several repositories; the same commit in two of them;
 * "part 2 of 3"; a correction right behind; and a message that says nothing, which goes to what was done next to it. What was
 * taken back and never made again is not told at all. No agent is asked. Pure.
 */
import type { PastWorkLeftOut } from '@nexgile/platform-client'
import { withoutEnd } from '@nexgile/spec-model/text-ends'
import { oneLine, saysNothing } from './sources.ts'

export interface JoinableWork {
  id: string
  /** The repository; null for a ticket that no merge names. */
  repository: string | null
  sha: string | null
  /** When it was done, in milliseconds, and its place in the branch: 0 is the oldest. */
  at: number
  place: number
  title: string
  /** More of its text: where a revert says what it takes back. */
  note: string
  request: number | null
  tickets: readonly string[]
  files: readonly string[]
  /** Counted and not told already, for this reason. */
  leftOut: PastWorkLeftOut | null
}

export interface JoinedWork {
  /** The ids of what is one piece of work, the one that says most first. */
  bundles: string[][]
  leftOut: Map<string, PastWorkLeftOut>
}

const DAY = 86_400_000
export const JOIN_LIMITS = {
  /** A ticket that more pieces of work name is no piece of work of its own. */
  perTicket: 20,
  /** A pause after which the same ticket is another piece of work. */
  ticketPauseDays: 90,
  seriesDays: 180,
  sameTitleDays: 30,
  /** What says nothing is joined with its neighbours: so many places and days away. */
  neighbours: 8,
  neighbourDays: 14,
  redoneDays: 365,
  bundle: 40,
} as const
const L = JOIN_LIMITS

const REVERTS = [/^(?:\w+(?:\([^)]*\))?!?:\s*)?revert(?:s|ed)?:?\s+["“”'„«](?<title>.+)["“”'»]\s*(?:\(#?[^)]*\))?\s*$/i, /^(?:reverts?|reverted|rückgängig|annulation)\b:?\s*(?<title>.*)$/i]
export const takesBack = (title: string): boolean => REVERTS.some((pattern) => pattern.test(title))
const REAPPLIES = /^(?:reapply|re-apply|redo|reland|re-land|bring back|restore)\s+(?!\s)["“”'„«]?(?<title>.+?)(?:["“”'»]\s*|(?<!\s)\s*)$/i
const TAKES_BACK_COMMIT = /\breverts?\s+(?:the\s+)?(?:commits?\s+)?([0-9a-f]{7,40})\b/i
const TAKES_BACK_REQUEST = /\breverts?\s+(?:merge request\s+|pull request\s+|PR\s+)?(?:[\w./-]+)?[#!](\d{1,9})\b/i

/** A title as it is compared: without the marks around it. */
const plain = (title: string) =>
  oneLine(title)
    .toLowerCase()
    .replace(/\s*\((?:#|!|pull request #)\d+\)\s*$/, '')
    .replace(/^[\w-]+(?:\([^)]*\))?!?:\s*/, '')
    .replace(/[\s.!…"“”'`]+$|^[\s"“”'`]+/g, '')

const SERIES = [
  /(?<!\p{L})(?:part|pt\.?|step|phase|stage|teil|schritt|partie|étape|parte|deel|その)\s*(?<nth>\d{1,2}|i{1,3}|iv|v)(?:\s*(?:of|\/|von|sur|de|van)\s*(?<of>\d{1,2}))?(?![\p{L}\d])/iu,
  /[([]\s?(?<nth>\d{1,2})\s?(?:\/|of|von|sur|de|van)\s?(?<of>\d{1,2})\s?[)\]]/i,
  /^\[(?<nth>\d{1,2})\/(?<of>\d{1,2})\]/,
]
/** What stands between a title and the number of its part. */
const BESIDE_PART = ' ,;:–—-([)]'
/** The name of a series that a title is a part of ("Basket (part 2 of 3)": "basket"); null when it is none. */
export function seriesOf(raw: string): string | null {
  const title = oneLine(raw)
  for (const pattern of SERIES) {
    const found = pattern.exec(title)
    if (!found) continue
    const { nth, of } = found.groups!
    if (of !== undefined && (Number(of) < 2 || Number(nth) > Number(of))) continue
    const stem = plain(`${withoutEnd(title.slice(0, found.index), BESIDE_PART)} ${title.slice(found.index + found[0].length).replace(/^[\s,;:–—)\]-]+/, '')}`)
    if (stem.length >= 3) return stem
  }
  return null
}

const FOLLOWS = /\b(?:follow[- ]?up (?:to|of|for|on)|addition to|amends|completes|fix(?:es)? for|nachtrag zu|suite de)\s+(?:pull request |merge request |pr )?[#!](\d{1,9})\b/i

class Groups {
  private readonly parent = new Map<string, string>()
  private readonly size = new Map<string, number>()
  root(id: string): string {
    let at = id
    while (this.parent.has(at)) at = this.parent.get(at)!
    // the next question is short
    for (let from = id; from !== at; ) {
      const next = this.parent.get(from)!
      this.parent.set(from, at)
      from = next
    }
    return at
  }
  join(a: string, b: string): void {
    const [x, y] = [this.root(a), this.root(b)]
    if (x === y) return
    const size = (this.size.get(x) ?? 1) + (this.size.get(y) ?? 1)
    // a chain of small reasons must not make one piece of work of a whole year
    if (size > L.bundle) return
    this.parent.set(y, x)
    this.size.set(x, size)
  }
}

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

export function joinWork(works: readonly JoinableWork[]): JoinedWork {
  const leftOut = new Map<string, PastWorkLeftOut>()
  for (const w of works) if (w.leftOut) leftOut.set(w.id, w.leftOut)
  const groups = new Groups()
  const byId = new Map(works.map((w) => [w.id, w]))
  const told = (w: JoinableWork) => !leftOut.has(w.id)
  // within a repository its own order counts, else the days
  const inOrder = [...works].sort((a, b) => (a.repository === b.repository ? a.place - b.place : 0) || a.at - b.at || (a.id < b.id ? -1 : 1))
  const ofRepository = Map.groupBy(works, (w) => w.repository)

  takeBack([...ofRepository].flatMap(([repository, own]) => (repository === null ? [] : [own])), groups, leftOut)

  // the same commit in two repositories, or the same words written at the same second: a copy
  joinEqual(inOrder.filter(told), groups, (w) => (w.sha === null ? null : w.sha))
  joinEqual(inOrder.filter((w) => told(w) && w.repository !== null && !saysNothing(w.title)), groups, (w) => `${w.at} ${plain(w.title)}`)

  joinTickets(works, groups, leftOut)

  for (const own of ofRepository.values()) {
    const line = own.filter(told).sort((a, b) => a.place - b.place)
    joinNear(line, groups, L.seriesDays, (w) => seriesOf(w.title))
    joinNear(line, groups, L.sameTitleDays, (w) => (saysNothing(w.title) ? null : plain(w.title)))
    const byRequest = new Map(line.flatMap((w) => (w.request === null ? [] : [[w.request, w] as const])))
    for (const w of line) {
      const before = byRequest.get(Number(FOLLOWS.exec(`${w.title}\n${w.note}`)?.[1] ?? Number.NaN))
      if (before && before !== w) groups.join(before.id, w.id)
    }
  }
  const spoken = new Set(works.flatMap((w) => (told(w) && !saysNothing(w.title) ? [groups.root(w.id)] : [])))
  for (const [repository, own] of ofRepository) if (repository !== null) joinSilent(own.sort((a, b) => a.place - b.place), groups, leftOut, spoken)

  const bundles = Map.groupBy(inOrder.filter(told), (w) => groups.root(w.id))
  return {
    bundles: [...bundles.values()].map((of) => {
      const main = of.reduce((best, w) => (weightOf(w) > weightOf(best) ? w : best))
      return [main.id, ...of.filter((w) => w !== main).map((w) => w.id)]
    }),
    leftOut: new Map([...leftOut].filter(([id]) => byId.has(id))),
  }
}

/** How much a piece of work says of what it belongs to. */
const weightOf = (w: JoinableWork) => (saysNothing(w.title) ? 0 : 100) + (w.request === null ? 0 : 20) + (w.repository === null ? 10 : 0) + Math.min(10, w.files.length) + Math.min(5, w.title.length / 20)

/** Joins all that have the same key. */
function joinEqual(works: readonly JoinableWork[], groups: Groups, keyOf: (w: JoinableWork) => string | null): void {
  const first = new Map<string, JoinableWork>()
  for (const w of works) {
    const key = keyOf(w)
    if (key === null) continue
    const known = first.get(key)
    if (known) groups.join(known.id, w.id)
    else first.set(key, w)
  }
}

/** Joins each with the one before it that has the same key, when it is not older than so many days. */
function joinNear(line: readonly JoinableWork[], groups: Groups, days: number, keyOf: (w: JoinableWork) => string | null): void {
  const last = new Map<string, JoinableWork>()
  for (const w of line) {
    const key = keyOf(w)
    if (key === null) continue
    const before = last.get(key)
    if (before && Math.abs(w.at - before.at) <= days * DAY) groups.join(before.id, w.id)
    last.set(key, w)
  }
}

/** Reverts and what they take back; what is out at the end is not told, with everything that took it out and in. */
function takeBack(repositories: ReadonlyArray<readonly JoinableWork[]>, groups: Groups, leftOut: Map<string, PastWorkLeftOut>): void {
  for (const own of repositories) {
    const line = [...own].sort((a, b) => a.place - b.place)
    const bySha = new Map<string, JoinableWork>()
    const byRequest = new Map<number, JoinableWork>()
    const byTitle = new Map<string, JoinableWork>()
    /** What each revert took back. */
    const took = new Map<string, JoinableWork>()
    /** What is not in the product now, and since when. */
    const out = new Map<string, { work: JoinableWork; since: number }>()
    /** What a piece of work made again. */
    const redid = new Map<string, JoinableWork>()
    const chain = new Groups()
    const set = (w: JoinableWork, isOut: boolean, at: number): void => {
      if (isOut) out.set(w.id, { work: w, since: at })
      else out.delete(w.id)
      // a revert that is taken back brings back what it took
      const before = took.get(w.id)
      if (before) set(before, !isOut, at)
      const same = redid.get(w.id)
      if (same) set(same, isOut, at)
    }
    const outFor = (w: JoinableWork): JoinableWork | null => {
      if (w.tickets.length > 0) for (const { work, since } of out.values()) if (w.at - since <= L.redoneDays * DAY && !took.has(work.id) && work.tickets.some((t) => w.tickets.includes(t))) return work
      return null
    }
    for (const w of line) {
      const text = `${w.title}\n${w.note}`
      const named = REVERTS.map((pattern) => pattern.exec(w.title)).find((m) => m !== null)
      const back = named || TAKES_BACK_COMMIT.test(w.note) || TAKES_BACK_REQUEST.test(w.note)
      const target = back ? targetOf(text, named?.groups?.title ?? '') : null
      if (target) {
        took.set(w.id, target)
        chain.join(target.id, w.id)
        set(target, true, w.at)
      } else {
        const again = byTitle.get(plain(REAPPLIES.exec(w.title)?.groups?.title ?? w.title))
        // made again in the same words, or for the same ticket
        const redone = again && out.has(again.id) ? again : outFor(w)
        if (redone && !saysNothing(w.title)) {
          chain.join(redone.id, w.id)
          redid.set(w.id, redone)
          set(redone, false, w.at)
        }
      }
      if (w.sha !== null) bySha.set(w.sha, w)
      if (w.request !== null) byRequest.set(w.request, w)
      if (!saysNothing(w.title)) byTitle.set(plain(w.title), w)
    }
    const inChain = Map.groupBy(line, (w) => chain.root(w.id))
    for (const w of line) {
      const of = inChain.get(chain.root(w.id))!
      if (of.length < 2 || of[0] !== w) continue
      const last = of.filter((x) => !took.has(x.id))
      const reason = last.every((x) => out.has(x.id)) ? 'taken_back' : last.every((x) => leftOut.has(x.id)) ? leftOut.get(w.id)! : null
      for (const x of of) {
        if (reason) leftOut.set(x.id, reason)
        else groups.join(w.id, x.id)
      }
    }

    function targetOf(text: string, title: string): JoinableWork | null {
      const sha = TAKES_BACK_COMMIT.exec(text)?.[1]?.toLowerCase()
      if (sha) {
        const found = bySha.get(sha) ?? (sha.length < 40 ? [...bySha].find(([id]) => id.startsWith(sha))?.[1] : undefined)
        if (found) return found
      }
      const request = TAKES_BACK_REQUEST.exec(text)?.[1]
      return (request ? byRequest.get(Number(request)) : undefined) ?? (title ? byTitle.get(plain(title)) : undefined) ?? null
    }
  }
}

/** The same ticket, over all repositories. One that very much was done for is a theme, and no piece of work. */
function joinTickets(works: readonly JoinableWork[], groups: Groups, leftOut: Map<string, PastWorkLeftOut>): void {
  const byTicket = new Map<string, JoinableWork[]>()
  const takenBack = new Set<string>()
  for (const w of works) {
    if (leftOut.get(w.id) === 'taken_back') for (const ticket of w.tickets) takenBack.add(ticket)
    if (leftOut.has(w.id)) continue
    // `#12` is another issue in another repository
    for (const ticket of w.tickets) {
      const key = /^[#!]/.test(ticket) ? `${w.repository} ${ticket}` : ticket
      const of = byTicket.get(key)
      if (of) of.push(w)
      else byTicket.set(key, [w])
    }
  }
  for (const [key, of] of byTicket) {
    const done = of.filter((w) => w.repository !== null).sort((a, b) => a.at - b.at)
    const ticket = of.find((w) => w.repository === null)
    const runs: JoinableWork[][] = []
    for (const w of done) {
      const run = runs.at(-1)
      if (run && w.at - run.at(-1)!.at <= L.ticketPauseDays * DAY) run.push(w)
      else runs.push([w])
    }
    const joined = runs.filter((run) => run.length <= L.perTicket)
    for (const run of joined) for (const w of run.slice(1)) groups.join(run[0]!.id, w.id)
    if (!ticket) continue
    if (done.length === 0) {
      if (takenBack.has(key)) leftOut.set(ticket.id, 'taken_back')
      continue
    }
    // the ticket goes with the last work that was done for it until it was closed: work that names it a year later is other work, and
    // together with the ticket it would seem to be as old as that
    const inTime = (run: readonly JoinableWork[]) => run[0]!.at <= ticket.at + L.ticketPauseDays * DAY
    const last = joined.filter(inTime).at(-1)
    if (last) groups.join(last[0]!.id, ticket.id)
    else if (runs.some(inTime)) leftOut.set(ticket.id, 'joins')
  }
}

/** "fix" and "wip" belong to what was done to the same files next to it, before it rather than after it; alone they say nothing. What is joined already with one that speaks (`spoken`) stays there. */
function joinSilent(line: readonly JoinableWork[], groups: Groups, leftOut: Map<string, PastWorkLeftOut>, spoken: ReadonlySet<string>): void {
  const speaks = line.map((w) => !leftOut.has(w.id) && !saysNothing(w.title))
  // "SHP-3 wip" says what it is by its ticket
  const silent = line.flatMap((w, i) => (!leftOut.has(w.id) && !speaks[i] && !spoken.has(groups.root(w.id)) ? [i] : []))
  const near = (i: number, of: ReadonlySet<string>, keyOf: (path: string) => string): JoinableWork | null => {
    for (let step = 1; step <= L.neighbours; step++) {
      for (const k of [i - step, i + step]) {
        const w = line[k]
        if (w && speaks[k] && Math.abs(w.at - line[i]!.at) <= L.neighbourDays * DAY && w.files.some((f) => of.has(keyOf(f)))) return w
      }
    }
    return null
  }
  for (const i of silent) {
    const w = line[i]!
    const found = near(i, new Set(w.files), (f) => f) ?? near(i, new Set(w.files.map(folderOf).filter((f) => f.includes('/'))), folderOf)
    if (found) groups.join(found.id, w.id)
    else leftOut.set(w.id, 'says_nothing')
  }
}
