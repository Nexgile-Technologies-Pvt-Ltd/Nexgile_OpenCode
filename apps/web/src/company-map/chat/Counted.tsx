/**
 * What of the company map counted in an answer, beside its chat (USE-1, docs/cloud/data-questions.md, "With the company map"): the number with its formula, the things that it rests on, and a small picture of
 * them. Each as it counted when the answer was worked out, and read with the rights of whoever looks.
 */
import { lazy, Suspense, useId, useMemo, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { COMPANY_MAP_VERSION_ROUTES, CompanyMapEntry, DataAcrossUse, PlatformClient } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { FOCUS } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { useMapText } from '../../studio/ontology/map-text'
import { Problem } from '../../studio/ontology/parts'
import { type CallsThen, type ChatMapPlace, EntryInChat, KindChip, useCallsAt } from './Entry'

const keyOf = ({ kind, id }: Pick<DataAcrossUse, 'kind' | 'id'>): string => `${kind}/${id}`
const CountedPicture = lazy(() => import('./CountedPicture'))

export interface CountedProps {
  place: ChatMapPlace
  /** The one that was asked for first. A table that is there only as a part of a thing is in the words of the thing. */
  entries: ReadonlyArray<Pick<DataAcrossUse, 'kind' | 'id' | 'isPart'> & { /** A sentence of this answer about it, in the language of whoever looks. */ note: string | null }>
  /** When the version of the map was approved with which it was worked out. */
  at: string
}

export function Counted({ place, entries: uses, at }: CountedProps) {
  const t = useMapText()
  const id = useId()
  const { client, orgId, slug } = place
  const versions: Pick<PlatformClient<typeof COMPANY_MAP_VERSION_ROUTES>, 'call'> = client
  const wanted = uses.map(keyOf).join(',')
  const read = useAnswer(wanted === '' ? null : `${orgId} ${at} ${wanted}`, async (signal) => (await versions.call('companyMapVersions.entries', { params: { orgId }, query: { entries: wanted, at } }, { signal })).entries)
  const calls = useCallsAt(place, at)
  /** Null: nobody has pressed anything, and the first number is open. */
  const [opened, setOpened] = useState<ReadonlySet<string> | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const all = useMemo(() => read.value ?? [], [read.value])
  // a link is a line of the picture, and what it is called says nothing without its two ends
  const inThings = new Set(uses.filter(({ isPart }) => isPart).map(keyOf))
  const shown = all.filter((entry) => entry.kind !== 'link' && !inThings.has(keyOf(entry)))
  if (wanted === '') return null
  const first = shown.find(({ kind }) => kind === 'number') ?? shown[0]
  const open = opened ?? new Set(first ? [keyOf(first)] : [])
  const turn = (key: string, isOpen: boolean): void => {
    setOpened(new Set(isOpen ? [...open, key] : [...open].filter((one) => one !== key)))
    setChosen(isOpen ? key : null)
  }
  /** Out of the picture to its words. */
  const choose = (key: string): void => {
    if (!shown.some((one) => keyOf(one) === key)) return
    turn(key, true)
    const button = list.current?.querySelector<HTMLElement>(`[data-counted-entry="${CSS.escape(key)}"] button`)
    button?.scrollIntoView({ block: 'nearest' })
    button?.focus({ preventScroll: true })
  }
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised px-4 py-3" data-counted-here={shown.length}>
      <h3 id={id} className="text-label font-semibold">{t('companyMap.chat.counted.title')}</h3>
      {read.value === null && (read.error === null ? <p role="status" className="text-label-sm text-secondary">{t('companyMap.loading')}</p> : <Problem error={read.error} onRetry={read.again} reading={read.reading} />)}
      {read.value !== null && shown.length === 0 && <p className="text-label-sm text-secondary" data-counted-gone="">{t('companyMap.chat.counted.gone')}</p>}
      {shown.length > 1 && <Suspense fallback={<div className="h-56 rounded-md border border-border bg-sunken" />}><CountedPicture entries={all} chosen={chosen} onChoose={choose} /></Suspense>}
      {shown.length > 0 && (
        <ul ref={list} role="list" className="flex min-w-0 flex-col divide-y divide-border">
          {shown.map((entry) => <Row key={keyOf(entry)} entry={entry} note={uses.find((one) => keyOf(one) === keyOf(entry))?.note ?? null} calls={calls} slug={slug} isOpen={open.has(keyOf(entry))} onTurn={turn} />)}
        </ul>
      )}
    </section>
  )
}

function Row({ entry, note, calls, slug, isOpen, onTurn }: { entry: CompanyMapEntry; note: string | null; calls: CallsThen; slug: string; isOpen: boolean; onTurn(key: string, isOpen: boolean): void }) {
  const id = useId()
  const key = keyOf(entry)
  return (
    <li className="flex min-w-0 flex-col py-1" data-counted-entry={key}>
      <button type="button" aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} onClick={() => onTurn(key, !isOpen)} className={`flex min-h-8 min-w-0 items-center gap-1.5 rounded-sm text-start text-label font-medium hover:bg-fill-hover pointer-coarse:min-h-11 ${FOCUS}`}>
        <ChevronRight aria-hidden="true" className={`size-4 shrink-0 text-secondary rtl:rotate-180 ${isOpen ? 'rotate-90 rtl:rotate-90' : ''}`} />
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5"><span dir="auto" className="min-w-0 wrap-anywhere">{written(entry.title)}</span><KindChip kind={entry.kind} /></span>
      </button>
      {isOpen && (
        <div id={id} className="flex min-w-0 flex-col gap-1.5 ps-5.5 pt-1 pb-1.5">
          <EntryInChat entry={entry} calls={calls} slug={slug} />
          {note !== null && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-counted-note="">{note}</p>}
        </div>
      )}
    </li>
  )
}
