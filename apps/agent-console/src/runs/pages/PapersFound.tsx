/**
 * The documents that a run has found in knowledge bases, with the customers, orders and products of the company map that they name (USE-11): whose documents were asked for, where in each of them
 * something was found, and which names fit more than one record. Its pages in the record of the run have the whole answer.
 */
import { useId, useMemo, useState } from 'react'
import { onWeb, pageOfDocument } from '../../chat/source-place.ts'
import { placeText } from '../../knowledge/place-text.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { Icon } from '../../ui/Icon.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { type NamedRecord, type PaperFound, papersOf, type PapersSearch } from '../papers.ts'
import type { Times } from '../times.ts'
import { nameIn, type RunEventView } from '../types.ts'
import { runLinePath } from '../ways.ts'
import type { Words } from '../words.ts'

/** An agent can search all day long, and a paper can name a page of customers. */
const [FIRST, MOST_PAPERS, MOST_NAMES] = [3, 8, 4]
const LINK = 'underline underline-offset-2'

export interface PapersFoundProps {
  area: string
  run: string
  events: readonly RunEventView[]
  words: Words
  times: Times
  /** All of them, for paper. */
  isPrint: boolean
}

export function PapersFound({ events, isPrint, ...rest }: PapersFoundProps) {
  const { t } = useTexts()
  const [isWhole, setWhole] = useState(false)
  const all = useMemo(() => papersOf(events), [events])
  if (all.length === 0) return null
  const shown = isWhole || isPrint ? all : all.slice(0, FIRST)
  return (
    <div className="mb-6 space-y-3">
      {shown.map((one) => <OneSearch key={one.event} {...rest} isPrint={isPrint} search={one} />)}
      {shown.length < all.length && <Button onClick={() => setWhole(true)}>{t('runs.papers.showAll', { count: all.length })}</Button>}
    </div>
  )
}

function OneSearch({ area, run, words, times, isPrint, search: { event, at, read, bases, askedFor, papers } }: Omit<PapersFoundProps, 'events'> & { search: PapersSearch }) {
  const { t } = useTexts()
  const id = useId()
  const [isWhole, setWhole] = useState(false)
  const names = bases.map((base) => words.quoted(nameIn(words.names.bases ?? {}, base) ?? base))
  const shown = isWhole || isPrint ? papers : papers.slice(0, MOST_PAPERS)
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-3`} data-papers={event}>
      <h2 id={id} className="min-w-0 font-semibold wrap-anywhere">{names.length === 0 ? t('runs.papers') : t('runs.papers.in', { count: names.length, names: words.list(names) })}</h2>
      <p className="text-label text-secondary wrap-anywhere">
        {words.tool({ kind: 'read', id: read })} · {times.moment(at)} · <Link to={runLinePath(area, run, event, 'events')} className={`${LINK} print:hidden`}>{t('runs.papers.inRecord')}</Link>
      </p>
      {askedFor.length > 0 && <p className="text-label wrap-anywhere">{askedFor.map((one) => <AskedFor key={`${one.title} ${one.key} ${one.name}`} one={one} />)}</p>}
      <ul className="divide-y divide-subtle text-label">{shown.map((paper, place) => <Paper key={place} paper={paper} words={words} />)}</ul>
      {shown.length < papers.length && <Button onClick={() => setWhole(true)}>{t('runs.papers.showAllPapers', { count: papers.length })}</Button>}
      <p className="text-label text-secondary">{t('runs.papers.about')}</p>
    </section>
  )
}

/** Searched for **Nordwerk Handels GmbH**, Customer 4711 of the company map. */
function AskedFor({ one: { title, key, name } }: { one: NamedRecord }) {
  const { t } = useTexts()
  const [before, behind] = t(key === null || name === null ? 'runs.papers.for.short' : 'runs.papers.for', { name: MARK, title: visible(title), key: visible(key ?? '') }).split(MARK)
  return <span className="block">{before}<strong className="font-semibold"><bdi>{visible(name ?? key ?? '')}</bdi></strong>{behind}</span>
}
const MARK = '\u0000'

function Paper({ paper: { title, address, places, names, open }, words }: { paper: PaperFound; words: Words }) {
  const { t } = useTexts()
  const [page, url] = [pageOfDocument(address), onWeb(address)]
  const name = <bdi>{visible(title)}</bdi>
  const [first, ...more] = places
  const left = names.length - MOST_NAMES
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5 py-2 first:pt-0 last:pb-0" data-paper="">
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-2">
        <Icon name="file" className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 wrap-anywhere">
          <p>
            {page !== null ? <Link to={page} className={LINK}>{name}</Link> : url ? <a href={url.href} target="_blank" rel="noopener noreferrer" className={LINK}>{name}</a> : name}
            {first && first.place !== '' && `, ${placeText({ t }, first.place)}`}
            {first && first.quote !== '' && <>: {words.quoted(first.quote)}</>}
          </p>
          {more.length > 0 && <p className="text-secondary">{t('runs.papers.more', { count: more.length, places: words.list(more.filter(({ place }) => place !== '').slice(0, 3).map(({ place }) => placeText({ t }, place))) })}</p>}
        </div>
      </div>
      <div className="flex max-w-full flex-wrap gap-1.5">
        {names.slice(0, MOST_NAMES).map((one) => <span key={`${one.title} ${one.key} ${one.name}`} className="inline-block max-w-full rounded-2xl bg-accent-tint px-2.5 py-0.5 font-medium text-accent wrap-anywhere">{visible(`${one.title} ${one.key ?? one.name ?? ''}`.trim())}</span>)}
        {left > 0 && <Pill>{t('runs.papers.moreNames', { count: left })}</Pill>}
        {open.map((what) => <Pill key={what} tone="bad" hasName>{t('runs.papers.open', { title: visible(what) })}</Pill>)}
      </div>
    </li>
  )
}
