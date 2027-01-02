/**
 * What a reading of a website comes to: the group in which each address stands in the report, and which documents come and go. Pure, so that each rule can be tried without a site.
 *
 * A text goes only when its page could not be read two times one after the other: a site is down for a night, or somebody has put it away by mistake. An answer that says nothing
 * about the page, such as 500, needs more of them.
 */

/** So many readings in a row a page that is not there, or that nobody may read any more, keeps its text. */
export const GONE_AFTER = 2
/** The same for one of which nobody knows. */
export const LOST_AFTER = 7
/** An address that has never been read and that no page names any more is forgotten after so many. */
const FORGOTTEN_AFTER = 3

/**
 * - `new`, `changed`, `same`: it is a document of the base
 * - `double`: another address has the same text (`sameAs`), and that one is the document
 * - `moved`: it leads to another address of the site
 * - `missing`: it could not be read. Its text of before stays for now
 * - `gone`: it could not be read again and again, and its text is out of the base
 * - `closed`: the site does not want it read
 * - `broken`: it has never been read, because there is no good answer
 * - `unreadable`: there is something, and no text in it
 * - `left_out`: the settings of the source leave it out, or somebody has taken its document out
 */
export type PageGroup = 'new' | 'changed' | 'same' | 'double' | 'moved' | 'missing' | 'gone' | 'closed' | 'broken' | 'unreadable' | 'left_out'
export const PAGE_GROUPS: readonly PageGroup[] = ['new', 'changed', 'same', 'double', 'moved', 'missing', 'gone', 'closed', 'broken', 'unreadable', 'left_out']

/** What came when a page was asked for. `page`: its text is here. `same`: the site says that it is the one of before. */
export type PageSaid = 'page' | 'same' | 'moved' | 'gone' | 'closed' | 'broken' | 'other'

export interface PageNow {
  address: string
  depth: number
  /** In the order in which they were found. */
  place: number
  /** This reading has asked for it. */
  isAsked: boolean
  /** This reading has found a link to it, or it is a first page. */
  isLinked: boolean
  said: PageSaid | null
  why: string | null
  leadsTo: string | null
  canonical: string | null
  /** Of its text. */
  digest: string | null
  /** Of all that goes into the document. */
  mark: string | null
  /** The mark of what the base has of it already, or has looked at. Null: nothing. */
  stands: string | null
  /** Why a text with this mark does not come once more, although it is no document: its owner has refused it, or nobody could read its file (`why`). Null: it is the document. */
  stoppedBy: 'refused' | 'unreadable' | null
  stoppedWhy: string | null
  /** There is a document with its address in the newest version, from this source. */
  hasDocument: boolean
  /** The document with this address belongs to somebody else: a person has brought it, or another source. */
  isOfOthers: boolean
  /** A person has taken its document out. */
  isLeftOut: boolean
  /** The settings of the source take it. False for a first page that is only there for its links, and for one that they took before. */
  isTaken: boolean
  /** So many readings in a row before this one could not read it. */
  missed: number
}

export interface PageEnd {
  address: string
  group: PageGroup
  why: string | null
  sameAs: string | null
  missed: number
  /** `put`: its new text comes into the base. `remove`: its document goes. */
  does: 'put' | 'remove' | null
}

export interface Settled {
  ends: PageEnd[]
  /** Nobody has to know these addresses any more. */
  forgotten: string[]
}

/** `isWhole` false: the site has ended the reading in the middle. What was read comes in, and nothing goes. */
export function settle(pages: readonly PageNow[], { isWhole, goneAfter = GONE_AFTER }: { isWhole: boolean; /** So many readings in a row for one that is not there. A document system knows what it has. */ goneAfter?: number }): Settled {
  const byAddress = new Map(pages.map((page) => [page.address, page]))
  const keepers = keepersOf(pages)
  const ends: PageEnd[] = []
  const forgotten: string[] = []

  for (const page of pages) {
    const end = (group: PageGroup, more: Partial<Omit<PageEnd, 'address' | 'group'>> = {}): void => void ends.push({ address: page.address, group, why: null, sameAs: null, missed: 0, does: null, ...more })
    // the owner has refused that it goes, and nothing about the page or the settings is different since
    const isRefused = page.stoppedBy === 'refused'
    const remove = page.hasDocument && isWhole && !isRefused ? 'remove' : null
    const outcome = page.isAsked ? outcomeOf(page, byAddress) : null
    if (outcome === null && isWhole && !page.hasDocument && !page.isLeftOut) {
      // it was left out before already, or it is out of the base since the last time
      forgotten.push(page.address)
      continue
    }
    if (!page.isTaken && (page.hasDocument || outcome?.kind !== 'lost')) end('left_out', { why: 'settings', does: remove })
    else if (page.isLeftOut) end('left_out', { why: 'person', does: remove })
    else if (outcome === null) {
      // the reading has ended before it, or it took as many as it may
      if (isWhole) end('left_out', { why: 'most', does: remove })
    } else {
      if (outcome.kind === 'read') {
        const keeper = keepers.get(outcome.page.address)!
        if (outcome.page !== page) end('moved', { sameAs: outcome.page.address, does: remove })
        else if (keeper.isLeftOut) end('left_out', { why: 'person', does: remove })
        else if (keeper !== page) end('double', { sameAs: keeper.address, does: remove })
        else if (page.isOfOthers) end('double', { why: 'of_others' })
        else if (page.stands !== page.mark) end(page.hasDocument ? 'changed' : 'new', { does: 'put' })
        else if (page.stoppedBy === 'unreadable' && !page.hasDocument) end('unreadable', { why: page.stoppedWhy })
        else if (page.stoppedBy === 'refused' && !page.hasDocument) end('left_out', { why: 'refused' })
        else end('same', { why: page.stoppedBy })
      } else {
        const missed = page.missed + (isWhole ? 1 : 0)
        const { why, isPassing, isGone, group } = outcome
        const patience = isPassing ? LOST_AFTER : isGone ? goneAfter : GONE_AFTER
        if (!page.hasDocument) {
          if (isWhole && !page.isLinked && missed >= FORGOTTEN_AFTER) forgotten.push(page.address)
          else end(group, { why, missed })
        } else if (missed < patience || !isWhole || isRefused) end('missing', { why: isRefused ? 'refused' : why, missed })
        else end('gone', { why, missed, does: 'remove' })
      }
    }
  }
  return { ends, forgotten }
}

type Outcome = { kind: 'read'; page: PageNow } | { kind: 'lost'; why: string | null; isPassing: boolean; isGone?: boolean; group: 'closed' | 'broken' | 'unreadable' }
const PASSING = new Set([
  'status', 'timeout', 'no_host', 'connection', 'proxy', 'host_refused', 'certificate', 'robots_away', 'busy',
  // of a page that is opened in a browser: a website that is built in another way since last night would lose all of its documents
  'no_browser', 'page_broke', 'heavy', 'missing',
])

/** What stands at the end of the way from one address to the next. */
function outcomeOf(page: PageNow, byAddress: ReadonlyMap<string, PageNow>): Outcome {
  const seen = new Set<string>()
  for (let at: PageNow | undefined = page; ; at = at.leadsTo === null ? undefined : byAddress.get(at.leadsTo)) {
    // it leads to a page that the source does not take, or that was one too many
    if (!at?.isAsked) return { kind: 'lost', why: 'leads_out', isPassing: false, group: 'broken' }
    if (seen.has(at.address)) return { kind: 'lost', why: 'loop', isPassing: false, group: 'broken' }
    seen.add(at.address)
    switch (at.said) {
      case 'page':
      case 'same': return { kind: 'read', page: at }
      case 'moved': continue
      case 'gone': return { kind: 'lost', why: at.why, isPassing: false, isGone: true, group: 'broken' }
      case 'closed': return { kind: 'lost', why: at.why, isPassing: false, group: 'closed' }
      case 'other': return { kind: 'lost', why: at.why, isPassing: false, group: 'unreadable' }
      default: return { kind: 'lost', why: at.why, isPassing: PASSING.has(at.why ?? 'status'), group: 'broken' }
    }
  }
}

/**
 * Which one of the addresses with the same text is the document. One that is a document already stays it, so that a base does not change when a site begins to name its pages in
 * another way beside the old one. Then the one that the pages themselves name as theirs (`rel="canonical"`), and then the shortest one: `/guides/4/` before `/guides/4/index.html`
 * and `/guides/4/?print=1`.
 */
function keepersOf(pages: readonly PageNow[]): Map<string, PageNow> {
  const keepers = new Map<string, PageNow>()
  const read = pages.filter(({ isAsked, said, digest, isTaken }) => isAsked && isTaken && digest !== null && (said === 'page' || said === 'same'))
  for (const same of Map.groupBy(read, ({ digest }) => digest).values()) {
    const named = new Set(same.map(({ canonical }) => canonical))
    const rank = (page: PageNow): number[] => [Number(!page.isLeftOut), Number(!page.hasDocument), Number(!named.has(page.address)), Number(page.address.includes('?')), page.address.length, page.depth, page.place]
    const keeper = same.toSorted((a, b) => first(rank(a), rank(b)))[0]!
    for (const { address } of same) keepers.set(address, keeper)
  }
  // a page without a text of its own to compare is itself
  for (const page of pages) if (!keepers.has(page.address)) keepers.set(page.address, page)
  return keepers
}
const first = (a: readonly number[], b: readonly number[]): number => a.map((one, at) => one - b[at]!).find((one) => one !== 0) ?? 0
