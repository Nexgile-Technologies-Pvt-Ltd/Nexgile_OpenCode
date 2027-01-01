/** All notes of a project (FLW-8), also those whose step or whole workflow is gone: the open ones first, and the closed ones folded in. */
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MessageSquare, StickyNote, TriangleAlert } from 'lucide-react'
import type { PackageNote } from '@nexgile/agent-spec/schema'
import { formatDay, formatNumber } from '../../format'
import { holdsWords } from '../../shell/find-words'
import { FOCUS } from '../changes/parts'
import { Panel, type PanelProps } from '../edit/panel'
import { SUMMARY } from '../layout'
import { FIELD } from '../ontology/parts'
import { colourOf, forTheList, plainOf } from './model'
import { PAPER, paperOf } from './NoteCards'

/** Fewer than this are seen at once: they need no search. */
const FEW = 6

/** Where a note stands, in words. */
export interface PlaceWords {
  words: string
  isGone: boolean
}

export function NoteRow({ note, place, onOpen }: { note: PackageNote; place: PlaceWords | null; onOpen(note: PackageNote): void }) {
  const { t } = useTranslation()
  const answers = note.answers?.length ?? 0
  return (
    <button type="button" onClick={() => onOpen(note)} className={`flex w-full min-w-0 flex-col gap-1 rounded-lg border px-3 py-2 text-start hover:border-accent ${PAPER} ${FOCUS}`} style={paperOf(colourOf(note))} data-note-row={note.id} data-note-row-closed={note.closed ? '' : undefined}>
      <span className="flex w-full min-w-0 items-baseline gap-2 text-label-sm"><span className="sr-only">{t('studio.notes.one')} </span><span dir="auto" className="min-w-0 truncate font-semibold">{note.by}</span><span className="ms-auto shrink-0 text-secondary">{formatDay(note.on)}</span></span>
      <span dir="auto" className="line-clamp-3 w-full min-w-0 text-label whitespace-pre-line wrap-anywhere">{plainOf(note.text)}</span>
      {(place || answers > 0) && (
        <span className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-label-sm text-secondary">
          {place && <span dir="auto" className="inline-flex min-w-0 items-center gap-1 wrap-anywhere">{place.isGone && <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />}{place.words}</span>}
          {answers > 0 && <span className="inline-flex items-center gap-1"><MessageSquare aria-hidden="true" className="size-3.5" />{t('studio.notes.answers', { count: answers, number: formatNumber(answers) })}</span>}
        </span>
      )}
    </button>
  )
}

export function NotesList({ notes, placeOf, mayWrite, onOpen, onClose }: { notes: readonly PackageNote[]; placeOf(note: PackageNote): PlaceWords; mayWrite: boolean; onOpen(note: PackageNote): void } & Pick<PanelProps, 'onClose'>) {
  const { t } = useTranslation()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const [words, setWords] = useState('')
  const wanted = useDeferredValue(words)
  const all = useMemo(() => forTheList(notes), [notes])
  const found = useMemo(() => all.filter((note) => holdsWords(wanted, plainOf(note.text), note.by, placeOf(note).words, ...(note.answers ?? []).flatMap(({ text, by }) => [plainOf(text), by]))), [all, wanted, placeOf])
  const isSearching = wanted.trim() !== ''
  const [open, closed] = [found.filter((note) => !note.closed), found.filter((note) => note.closed)]
  const rows = (of: readonly PackageNote[]) => (
    <ul role="list" className="flex min-w-0 flex-col gap-2">
      {of.map((note) => <li key={note.id} className="min-w-0"><NoteRow note={note} place={placeOf(note)} onOpen={onOpen} /></li>)}
    </ul>
  )
  return (
    <Panel ref={heading} stickyHeader kind={<><StickyNote aria-hidden="true" className="size-4" />{t('studio.notes.all')}</>} title={t('studio.notes.open', { count: all.filter((note) => !note.closed).length, number: formatNumber(all.filter((note) => !note.closed).length) })} onClose={onClose} data-notes-list={all.length}>
      <p className="text-label-sm text-secondary">{t('studio.notes.about')}</p>
      {all.length === 0 && <p className="text-label" data-notes-none="">{t(mayWrite ? 'studio.notes.none' : 'studio.notes.noneToRead')}</p>}
      {all.length >= FEW && (
        <div role="search" className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={id} className="text-label-sm font-medium">{t('studio.notes.find')}</label>
          <input id={id} type="search" dir="auto" maxLength={200} value={words} onChange={(event) => setWords(event.target.value)} className={`${FIELD} h-9 min-w-0 text-label-sm`} data-find-note="" />
          <p role="status" className="text-label-sm text-secondary" data-notes-found={isSearching ? found.length : undefined}>{isSearching ? t('studio.notes.found', { count: found.length, number: formatNumber(found.length), all: formatNumber(all.length) }) : ''}</p>
        </div>
      )}
      {open.length > 0 && rows(open)}
      {closed.length > 0 && (
        // What a search finds among the closed ones is seen without another press
        <details key={String(isSearching)} open={isSearching || open.length === 0} className="min-w-0" data-notes-closed={closed.length}>
          <summary className={SUMMARY}>{t('studio.notes.closed', { count: closed.length, number: formatNumber(closed.length) })}</summary>
          <div className="mt-2">{rows(closed)}</div>
        </details>
      )}
    </Panel>
  )
}
