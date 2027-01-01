/** On the page of a number that waits for a yes: what it is now, and what it will be (CMP-7). */
import { useEffect, useState } from 'react'
import { altersAnswers } from '@nexgile/agent-ontology/entry'
import type { MapEntry } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { waits } from '../../studio/ontology/map-store'
import { Section } from '../../studio/ontology/parts'
import { useRested, type VersionsClient } from './use-versions'
import { Values, type ValuesSeen } from './Values'

/** What counts now has no end, so any later moment names it, whatever the clock of this computer says. */
const LATER = '9999-12-31T00:00:00.000Z'

/** A change of a number that counts, and not only of its words. */
export const isChangeOfNumber = ({ kind, state, counts, approved }: Pick<MapEntry, 'kind' | 'state' | 'counts' | 'approved'>): boolean =>
  kind === 'number' && counts === true && waits({ state }) && state !== 'outdated' && (approved?.changes ?? []).some((change) => altersAnswers('number', change))

export interface WhatItChangesProps {
  entry: MapEntry
  client: VersionsClient
  orgId: string
  /** It is the one that somebody looks at, so nobody has to press anything. */
  isOpen: boolean
  /** Null: nothing is asked. */
  onSeen?(seen: ValuesSeen | null): void
}

export function WhatItChanges({ entry, client, orgId, isOpen, onSeen }: WhatItChangesProps) {
  const t = useMapText()
  const { id, revision, counts } = entry
  const isChange = isChangeOfNumber(entry)
  const [wants, setWants] = useState(false)
  const rested = useRested(`${id} ${revision}`)
  const isWanted = wants || (isOpen && isChange && rested)
  useEffect(() => { onSeen?.(isOpen && isChange ? 'asking' : null) }, [isOpen, isChange]) // eslint-disable-line react-hooks/exhaustive-deps -- once for each entry, which has its own key
  if (!isChange && (counts === true || !waits(entry) || entry.problems.length > 0)) return null
  return (
    <Section title={t('companyMap.values.title')} name="values">
      <Values
        client={client} orgId={orgId} id={id} before={{ at: LATER }} after={{ revision }} second="change" isWanted={isWanted} isSoon={isOpen && isChange} onWant={() => setWants(true)}
        {...(!isChange && { askWords: t('companyMap.values.askOne') })} onSeen={(seen) => { if (isChange) onSeen?.(seen) }}
      />
    </Section>
  )
}
