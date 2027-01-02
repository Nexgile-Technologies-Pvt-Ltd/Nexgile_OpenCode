/**
 * What the company map says to a chat of Cowork (USE-1, docs/cloud/data-questions.md), loaded with the texts of the map when it is needed (`cloud/data/from-the-map.ts`): an entry on which the number of a
 * card rests, in plain words, and who approved it, read with the rights of whoever looks and as it counted when the number was worked out; and, beside a chat, all entries of an answer with a small picture of them, and what words mean for whoever looks.
 */
import { useMemo } from 'react'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import type { DataAnswerEntryProps } from '@nexgile/ui/data-answer'
import { useAnswer } from '../../cloud/use-answer'
import { serverNow } from '../../server-clock'
import { statusOf } from '../../shell/errors'
import { MapWords, useMapText } from '../../studio/ontology/map-text'
import { Problem } from '../../studio/ontology/parts'
import { MapSources } from '../sources'
import { COMPANY_WORDS } from '../words'
import { ChosenWords } from './ChosenWords'
import { Counted, type CountedProps } from './Counted'
import { type ChatMapPlace, EntryInChat, useCallsAt } from './Entry'

export type { ChatMapPlace } from './Entry'
export type FromTheMapProps = { place: ChatMapPlace } & (
  | ({ show: 'entry' } & DataAnswerEntryProps)
  | ({ show: 'counted' } & Omit<CountedProps, 'place'>)
  | { show: 'words'; /** Another one when something may have been chosen. */ stamp: string })

export default function FromTheMap({ place, ...props }: FromTheMapProps) {
  return (
    <MapWords.Provider value={COMPANY_WORDS}>
      {props.show === 'words'
        ? <ChosenWords client={place.client} orgId={place.orgId} stamp={props.stamp} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised px-4 py-3" />
        : (
            <MapSources client={place.client} orgId={place.orgId}>
              {props.show === 'counted' ? <Counted place={place} entries={props.entries} at={props.at} /> : <Entry place={place} entry={props.entry} at={props.at} />}
            </MapSources>
          )}
    </MapWords.Provider>
  )
}

function Entry({ place, entry: { kind, id, title }, at }: { place: ChatMapPlace } & DataAnswerEntryProps) {
  const t = useMapText()
  const moment = useMemo(() => at ?? new Date(serverNow()).toISOString(), [at])
  const calls = useCallsAt(place, moment)
  const read = useAnswer(`${place.orgId} ${kind}/${id} ${moment}`, (signal) => calls.get({ kind: kind as CompanyMapEntry['kind'], id }, signal))
  if (read.value) return <EntryInChat entry={read.value} calls={calls} slug={place.slug} title={title} />
  if (read.error === null) return <p role="status" className="text-label-sm text-secondary">{t('companyMap.loading')}</p>
  return statusOf(read.error) === 404 ? <p role="status" className="text-label-sm text-secondary" data-entry-gone="">{t('companyMap.chat.gone')}</p> : <Problem error={read.error} onRetry={read.again} reading={read.reading} />
}
