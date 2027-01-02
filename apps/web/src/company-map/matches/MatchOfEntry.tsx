/** The page of a match (ONE-3): the card of its entry with what came out in it, below it the pairs at which somebody should look (ONE-4), and beside it what is kept. */
import type { ReactNode } from 'react'
import type { MapEntry } from '../../studio/ontology/map-entry'
import { useNamed } from '../EntryCard'
import type { Named } from '../plain'
import { ClosedFields, type ClosedFieldsProps } from './ClosedFields'
import { LookAtPairs } from './LookAtPairs'
import { MatchAside, MatchChip, MatchNumbers, type ListNames } from './MatchParts'
import { useMatch, type MatchClient, type MatchState } from './use-match'

const objectOf = (side: unknown): string => String((side as { object?: unknown } | undefined)?.object ?? '')
export const namesOf = ({ content }: Pick<MapEntry, 'content'>, named: Named): ListNames => ({ from: named.titleOf({ kind: 'object', id: objectOf(content.from) }), to: named.titleOf({ kind: 'object', id: objectOf(content.to) }) })

export interface MatchOfEntryProps {
  entry: MapEntry
  client: MatchClient
  orgId: string
  calls: ClosedFieldsProps['calls']
  hrefOf: ClosedFieldsProps['hrefOf']
  mayWrite: boolean
  /** Another entry that this one names was changed here: what stands of this one is read again. */
  onChanged(): void
  /** The card of the entry, with a sign beside its name and more below what it means. */
  card(chip: ReactNode, below: ReactNode): ReactNode
}
export function MatchOfEntry({ entry, client, orgId, calls, hrefOf, mayWrite, onChanged, card }: MatchOfEntryProps) {
  const state = useMatch(client, orgId, entry.id, entry.revision)
  const closed = (said: ReactNode) => (
    <ClosedFields key={entry.digest} content={entry.content} isClosed={state.match?.why?.reason === 'closed_field'} calls={calls} hrefOf={hrefOf} mayWrite={mayWrite} onOpened={() => { void state.read(); onChanged() }}>{said}</ClosedFields>
  )
  return <MatchPage entry={entry} state={state} named={useNamed(entry, calls)} card={card} closed={closed} />
}
export function MatchPage({ entry, state, named, card, closed }: Pick<MatchOfEntryProps, 'entry' | 'card'> & { state: MatchState; named: Named; closed?: (said: ReactNode) => ReactNode }) {
  const names = namesOf(entry, named)
  return (
    <div className="grid min-w-0 items-start gap-4 @[52rem]:grid-cols-[minmax(0,1fr)_18rem]" data-match-page={entry.id}>
      <div className="flex min-w-0 flex-col gap-4">
        {card(<MatchChip match={state.match} />, <MatchNumbers entry={entry} state={state} names={names} closed={closed} />)}
        <LookAtPairs state={state} names={names} />
      </div>
      <MatchAside state={state} names={names} />
    </div>
  )
}
