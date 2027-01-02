/**
 * Keys that find their partner in another source (CMP-8, docs/cloud/company-map-changes.md): of each part of a thing in the part that leads, of a link in the thing that it leads to, and of one list
 * of a match in the other. When a source begins to write its keys in another way, no column is gone and no type is another one, and still a number over both sources leaves out every customer whose
 * key finds nobody. So the share is counted again each night (count.ts), and one that fell is a change of the source like any other.
 *
 * Without a database: what was counted now, and the best share since the entry was right, go in.
 */
import type { PartnerShare, SourceChange } from '@nexgile/agent-ontology/evidence'
import type { TableName } from '@nexgile/agent-ontology/from-sql'
import type { WordWas } from './words.ts'

/** What was counted at one place of an entry. */
export interface PairCount {
  /** Names it in its entry. */
  place: string
  /** As the map calls the source in which these keys are, and its table. */
  source: string
  connectionId: string
  table: TableName
  /** The column of the key. Null: it has several. */
  column: string | null
  /** Where their partners are. */
  to: PartnerShare['to']
  /** Keys that were looked at, and the share of them that has a partner, from 0 to 1. */
  keys: number
  share: number
}
/** The best share of each place since an entry was right last. `digest`: of its text then. */
export interface Shares {
  digest: string
  of: Record<string, number>
  /** How it was with the words by which it chooses its rows (words.ts). */
  words?: Record<string, WordWas>
}

/** So much less, and somebody is asked. A few new customers that the other system does not have yet are no change. */
const ASKS_FROM = 500
/** One that fell is as it was again only when it is nearly back, so that a share at the border does not ask somebody anew each morning. */
const BACK_FROM = 250
/** So much less, and the entry gives no answer until somebody has looked: each number over both sources is wrong by then. */
const STOPS_FROM = 2_000
/** Of a list with ten keys a single one is a tenth. */
const FEWEST_KEYS = 5
/** Shares are compared in hundredths of a percent. */
const inParts = (share: number): number => Math.round(share * 10_000)
export const rounded = (share: number): number => inParts(share) / 10_000

export const PARTNERS_GONE = 'Many of its keys find no partner in another source any more.'
const PLACE = 'partners of '
export const placeOfPart = (part: string | null): string => `${PLACE}${part ?? 'its key'}`
export const isOfPartners = ({ place }: { place: string }): boolean => place.startsWith(PLACE)

/** A share that fell, as a change of its source. `earlier`: the same change, when it is known already. */
function fallOf(was: number, { place, table, column, to, keys, share, connectionId }: PairCount, earlier: Pick<SourceChange, 'effect'> | undefined): SourceChange | null {
  const fall = inParts(was) - inParts(share)
  if (fall < (earlier ? BACK_FROM : ASKS_FROM)) return null
  if (!earlier && (fall * keys) / 10_000 < FEWEST_KEYS && share > was / 2) return null
  return {
    // what stopped an entry does not become a question by a better night
    effect: fall >= STOPS_FROM || earlier?.effect === 'broken' ? 'broken' : 'maybe', code: 'partners', place, text: PARTNERS_GONE, fact: PARTNERS_GONE, table, column, was: null, is: null, fits: [], isLikely: false,
    partners: { was: rounded(was), is: share, keys, from: { connectionId }, to },
  }
}

/**
 * What fell in one source of an entry, and the shares that count from now on. `before` null: there is nothing to compare with, and this is how it is when the entry is right. `isRight`: somebody said
 * that it is right as it is.
 */
export function partnersFell(pairs: readonly PairCount[], before: Shares | null, { digest, earlier, isRight }: { digest: string; earlier: readonly SourceChange[]; isRight: (place: string) => boolean }): { changes: SourceChange[]; shares: Shares | null } {
  if (pairs.length === 0) return { changes: [], shares: before }
  const old = before?.digest === digest ? before.of : {}
  const changes: SourceChange[] = []
  // a place of which nobody knows anything today stays as it was
  const of: Record<string, number> = { ...old }
  for (const pair of pairs) {
    const was = Object.hasOwn(old, pair.place) ? old[pair.place]! : null
    const change = was === null || isRight(pair.place) ? null : fallOf(was, pair, earlier.find(({ code, place }) => code === 'partners' && place === pair.place))
    if (change) changes.push(change)
    else of[pair.place] = was === null || isRight(pair.place) ? pair.share : Math.max(was, pair.share)
  }
  return { changes, shares: { ...(before?.digest === digest && before), digest, of } }
}

/**
 * Whether a look would find something else than the last one did, so that a source is not looked at each night because one customer more or less has a partner. `isSaid`: a fall is still said of the
 * entry. Then each count is looked at, because the share can be again what it was before the fall.
 */
export const isWorthALook = (pairs: readonly PairCount[], before: Shares | null, digest: string, isSaid: boolean): boolean =>
  isSaid || pairs.some(({ place, share }) => before?.digest !== digest || !Object.hasOwn(before.of, place) || Math.abs(inParts(before.of[place]!) - inParts(share)) >= 100)
