/**
 * What the company map says to a chat of Cowork (USE-1, docs/cloud/data-questions.md): an entry on which the number of a card rests, in plain words, and who approved it. `cloud/data/host-databases.tsx`
 * loads it, with the texts of the map, when somebody presses on one. It is read with the rights of whoever looks, and as it counted when the number was worked out.
 */
import { useMemo } from 'react'
import type { CompanyMapEntry, COMPANY_MAP_VERSION_ROUTES, PlatformClient } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import type { DataAnswerEntryProps } from '@nexgile/ui/data-answer'
import { useAnswer } from '../../cloud/use-answer'
import { formatDate, formatList } from '../../format'
import { serverNow } from '../../server-clock'
import { statusOf } from '../../shell/errors'
import { ShellLink } from '../../shell/ShellLink'
import { kindWord } from '../../studio/ontology/entry-words'
import type { MapCalls } from '../../studio/ontology/map-calls'
import { MapWords, useMapText } from '../../studio/ontology/map-text'
import { LINK, Problem } from '../../studio/ontology/parts'
import { keyText } from '../../studio/ontology/place'
import { CHIP } from '../Chips'
import { PlainWords } from '../EntryCard'
import { entryPath } from '../paths'
import { MapSources } from '../sources'
import { COMPANY_WORDS } from '../words'

export interface ChatMapPlace {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  slug: string
}
export type FromTheMapProps = { show: 'entry'; place: ChatMapPlace } & DataAnswerEntryProps

export default function FromTheMap({ place, entry, at }: FromTheMapProps) {
  return <MapWords.Provider value={COMPANY_WORDS}><MapSources client={place.client} orgId={place.orgId}><Entry place={place} entry={entry} at={at} /></MapSources></MapWords.Provider>
}

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
/** The names in its sentences are those of the same moment. */
const callsAt = (client: Pick<PlatformClient<typeof COMPANY_MAP_VERSION_ROUTES>, 'call'>, orgId: string, at: string): Pick<MapCalls<never, CompanyMapEntry>, 'get'> => ({
  get: (key, signal) => client.call('companyMapVersions.entry', { params: { orgId }, query: { entry: keyText(key), at } }, signal && { signal }),
})

function Entry({ place: { client, orgId, slug }, entry: { kind, id, title }, at }: { place: ChatMapPlace } & DataAnswerEntryProps) {
  const t = useMapText()
  const moment = useMemo(() => at ?? new Date(serverNow()).toISOString(), [at])
  const calls = useMemo(() => callsAt(client, orgId, moment), [client, orgId, moment])
  const read = useAnswer(`${orgId} ${kind}/${id} ${moment}`, (signal) => calls.get({ kind: kind as CompanyMapEntry['kind'], id }, signal))
  const entry = read.value
  if (entry === null) {
    if (read.error === null) return <p role="status" className="text-label-sm text-secondary">{t('companyMap.loading')}</p>
    return statusOf(read.error) === 404 ? <p role="status" className="text-label-sm text-secondary" data-entry-gone="">{t('companyMap.chat.gone')}</p> : <Problem error={read.error} onRetry={read.again} reading={read.reading} />
  }
  const description = textOf(entry.content.description)
  const formula = kind === 'number' ? textOf(entry.content.formula) : null
  const where = textOf(entry.content.where)
  const { by, others = [], at: approvedAt } = entry.approved ?? { by: null, at: null }
  const names = [by, ...others].flatMap((person) => person?.name ?? [])
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-entry-of-chat={`${kind}/${id}`}>
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label font-medium"><span dir="auto" className="min-w-0 wrap-anywhere">{written(title)}</span><span className={`${CHIP} bg-fill-selected text-secondary`}>{kindWord(t, entry.kind)}</span></p>
      {description !== null && <p dir="auto" className="whitespace-pre-line text-label wrap-anywhere" data-entry-description="">{written(description)}</p>}
      <PlainWords entry={entry} calls={calls} />
      {formula !== null && <pre dir="ltr" className="min-w-0 rounded-md border border-border bg-raised px-2.5 py-1.5 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere" data-entry-formula="">{[written(formula), where !== null && `where ${written(where)}`].filter(Boolean).join('\n')}</pre>}
      <p className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-label-sm text-secondary">
        {approvedAt !== null && <span className="wrap-anywhere" data-entry-approved-by="">{names.length > 0 ? t('companyMap.chat.approvedBy', { names: formatList(names), day: formatDate(approvedAt) }) : t('companyMap.chat.approved', { day: formatDate(approvedAt) })}</span>}
        <ShellLink href={entryPath(slug, { kind, id })} className={`${LINK} inline-flex min-h-7 items-center pointer-coarse:min-h-11`} data-entry-open="">{t('companyMap.chat.open')}</ShellLink>
      </p>
    </div>
  )
}
