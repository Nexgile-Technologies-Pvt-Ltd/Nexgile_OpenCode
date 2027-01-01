/** The page of a match (ONE-3): the card of its entry with what came out in it, and beside it what is kept. */
import type { ReactNode } from 'react'
import type { MapCalls } from '../../studio/ontology/map-calls'
import type { MapEntry } from '../../studio/ontology/map-entry'
import { useNamed } from '../EntryCard'
import type { Named } from '../plain'
import { MatchAside, MatchChip, MatchNumbers, type ListNames } from './MatchParts'
import { useMatch, type MatchClient, type MatchState } from './use-match'

const objectOf = (side: unknown): string => String((side as { object?: unknown } | undefined)?.object ?? '')
export const namesOf = ({ content }: Pick<MapEntry, 'content'>, named: Named): ListNames => ({ from: named.titleOf({ kind: 'object', id: objectOf(content.from) }), to: named.titleOf({ kind: 'object', id: objectOf(content.to) }) })

export interface MatchOfEntryProps {
  entry: MapEntry
  client: MatchClient
  orgId: string
  calls: Pick<MapCalls, 'get'>
  /** The card of the entry, with a sign beside its name and more below what it means. */
  card(chip: ReactNode, below: ReactNode): ReactNode
}
export function MatchOfEntry({ entry, client, orgId, calls, card }: MatchOfEntryProps) {
  return <MatchPage entry={entry} state={useMatch(client, orgId, entry.id, entry.revision)} named={useNamed(entry, calls)} card={card} />
}
export function MatchPage({ entry, state, named, card }: Pick<MatchOfEntryProps, 'entry' | 'card'> & { state: MatchState; named: Named }) {
  const names = namesOf(entry, named)
  return (
    <div className="grid min-w-0 items-start gap-4 @[52rem]:grid-cols-[minmax(0,1fr)_18rem]" data-match-page={entry.id}>
      {card(<MatchChip match={state.match} />, <MatchNumbers entry={entry} state={state} names={names} />)}
      <MatchAside state={state} names={names} />
    </div>
  )
}
