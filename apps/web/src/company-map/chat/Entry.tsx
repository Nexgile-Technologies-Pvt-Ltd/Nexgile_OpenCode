/** One entry of the company map in the words of a chat (USE-1): what it means, its formula, who approved it, and the way to it. */
import { useMemo } from 'react'
import type { COMPANY_MAP_VERSION_ROUTES, CompanyMapEntry, PlatformClient } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDate, formatList } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { kindWord } from '../../studio/ontology/entry-words'
import type { MapCalls } from '../../studio/ontology/map-calls'
import { useMapText } from '../../studio/ontology/map-text'
import { LINK } from '../../studio/ontology/parts'
import { keyText } from '../../studio/ontology/place'
import { CHIP } from '../Chips'
import { PlainWords } from '../EntryCard'
import { entryPath } from '../paths'

export interface ChatMapPlace {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  slug: string
}
export type CallsThen = Pick<MapCalls<never, CompanyMapEntry>, 'get'>
/** The names in the sentences of an entry are those of the same moment. */
export const useCallsAt = ({ client, orgId }: ChatMapPlace, at: string): CallsThen => useMemo(() => {
  const versions: Pick<PlatformClient<typeof COMPANY_MAP_VERSION_ROUTES>, 'call'> = client
  return { get: (key, signal) => versions.call('companyMapVersions.entry', { params: { orgId }, query: { entry: keyText(key), at } }, signal && { signal }) }
}, [client, orgId, at])

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

export function KindChip({ kind }: Pick<CompanyMapEntry, 'kind'>) {
  return <span className={`${CHIP} bg-fill-selected text-secondary`}>{kindWord(useMapText(), kind)}</span>
}

/** `title`: as the answer called it. Left out where its name stands above already. */
export function EntryInChat({ entry, calls, slug, title }: { entry: CompanyMapEntry; calls: CallsThen; slug: string; title?: string }) {
  const t = useMapText()
  const { kind, id, content } = entry
  const description = textOf(content.description)
  const formula = kind === 'number' ? textOf(content.formula) : null
  const where = textOf(content.where)
  const { by, others = [], at: approvedAt } = entry.approved ?? { by: null, at: null }
  const names = [by, ...others].flatMap((person) => person?.name ?? [])
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-entry-of-chat={`${kind}/${id}`}>
      {title !== undefined && <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label font-medium"><span dir="auto" className="min-w-0 wrap-anywhere">{written(title)}</span><KindChip kind={kind} /></p>}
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
