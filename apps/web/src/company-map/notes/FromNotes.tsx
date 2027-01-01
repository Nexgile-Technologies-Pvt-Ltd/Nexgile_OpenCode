/**
 * "Where it comes from" on the page of an entry (CMP-6): each note and each term about the same word, what became of it, and the places that the entry names itself. What says something else
 * stands first, because somebody has to decide about it.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText } from 'lucide-react'
import type { CompanyNote, CompanyNotes } from '@nexgile/platform-client'
import { NotRead } from '../../cloud/data/parts'
import { LINK } from '../../cloud/looks'
import { useAnswer, type Read } from '../../cloud/use-answer'
import { formatNumber } from '../../format'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { Origin } from '../../studio/ontology/EntryView'
import type { MapEntry } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { CHIP } from '../Chips'
import { pageWords, usePaperHref } from '../paper'
import { NoteActions, NoteState } from './NoteRow'
import { noteProblem, whereWords, type NotesClient } from './words'

/** More than these are a list of their own. */
const SHOWN = 10
const REREAD_MS = 15_000

/** `name`: `word/active-customer`. Null: nothing is asked. */
export function useNotesOf(client: NotesClient | null, orgId: string, name: string | null): Read<CompanyNotes> {
  const read = useAnswer(client === null || name === null ? null : `${orgId} ${name}`, (signal) => client!.call('companyMapNotes.list', { params: { orgId }, query: { entry: name!, limit: SHOWN } }, { signal }))
  usePeriodicRefresh(() => { if (client !== null && name !== null && !read.reading) read.again() }, REREAD_MS)
  return read
}

const keyOf = ({ from, of }: CompanyNote): string => `${from} ${of}`
const folded = (text: string): string => text.normalize('NFC').replace(/\s+/gu, ' ').trim()
/** The places that the entry names beside the notes: a note that became the entry is not said twice, and the database alone stands in the facts of the entry. */
export function otherOrigins<O extends Pick<MapEntry['origins'][number], 'kind' | 'quote' | 'place' | 'foundBy' | 'access'>>(origins: readonly O[], notes: readonly Pick<CompanyNote, 'text'>[]): O[] {
  if (notes.length === 0) return [...origins]
  const said = new Set(notes.map(({ text }) => folded(text)))
  return origins.filter(({ kind, quote, place, foundBy, access }) => (kind === 'person' && quote ? !said.has(folded(quote)) : access === 'closed' || Boolean(quote || place || foundBy)))
}

export interface FromNotesProps {
  entry: MapEntry
  read: Read<CompanyNotes>
  client: NotesClient
  orgId: string
  /** All of them, in the list of the notes and terms. */
  allHref: string
  /** The entry says something else now. */
  onChanged(): void
}

export function FromNotes({ entry, read, client, orgId, allHref, onChanged }: FromNotesProps) {
  const { t } = useTranslation()
  const mapText = useMapText()
  const id = useId()
  const hrefOf = usePaperHref(orgId)
  const [said, setSaid] = useState('')
  const { value, error, reading, again, put, isOther } = read
  const page = isOther ? null : value
  const items = page?.items ?? []
  const origins = otherOrigins(entry.origins, items)
  const open = page?.counts.differs ?? 0
  const total = page ? Object.values(page.counts).reduce((sum, one) => sum + one, 0) : 0
  const changed = (next: CompanyNote | null, words: string | null) => {
    if (words !== null) setSaid(words)
    if (next && page) put({ ...page, items: page.items.map((one) => (keyOf(one) === keyOf(next) ? next : one)) })
    again()
    onChanged()
  }
  return (
    <section aria-labelledby={id} className="@container flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-entry-part="source" data-notes-of={page ? total : undefined}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-border pb-2.5">
        <h3 id={id} className="text-label font-semibold">{mapText('studio.map.part.source')}</h3>
        {open > 0 && <span className={`${CHIP} bg-destructive-tint text-destructive`} data-contradictions={open}>{t('companyMap.notes.contradictions', { count: open, number: formatNumber(open) })}</span>}
      </div>
      <p role="status" data-press-result="" className="text-label-sm text-secondary empty:sr-only" data-note-said="">{said}</p>
      {error !== null && <NotRead error={error} reading={reading} onRetry={again} describe={noteProblem} />}
      {!page && error === null && <LoadingRows label={t('companyMap.notes.loading')} />}
      {items.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
          {items.map((note) => (
            <li key={keyOf(note)} className="flex min-w-0 items-start gap-2.5 py-3 first:pt-0 last:pb-0" data-note={note.of} data-note-from={note.from}>
              <FileText aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
              <div className="flex min-w-0 flex-1 flex-col gap-2 @[40rem]:flex-row @[40rem]:items-start @[40rem]:justify-between @[40rem]:gap-4">
                <p className="min-w-0 flex-1 text-label wrap-anywhere"><span className="text-secondary">{whereWords(t, note)}:</span> <q dir="auto">{note.text}</q></p>
                <div className="flex min-w-0 flex-col items-start gap-2 @[40rem]:max-w-[45%] @[40rem]:items-end">
                  <NoteState note={note} />
                  <NoteActions note={note} client={client} orgId={orgId} onChanged={changed} className="@[40rem]:items-end" />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {total > items.length && <p><ShellLink href={allHref} className={`${LINK} inline-flex min-h-7 items-center text-label-sm pointer-coarse:min-h-11`} data-all-of-entry="">{t('companyMap.notes.all', { count: total, number: formatNumber(total) })}</ShellLink></p>}
      {origins.length > 0 && <ul role="list" className={`flex min-w-0 flex-col gap-4 ${items.length > 0 ? 'border-t border-border pt-3' : ''}`}>{origins.map((source, index) => <Origin key={index} source={source} papers={{ hrefOf, page: (place) => pageWords(t, place), closed: t('companyMap.paper.closedSource') }} />)}</ul>}
      {page && items.length === 0 && entry.origins.length === 0 && <p>{mapText('studio.map.refused.no_source')}</p>}
    </section>
  )
}
