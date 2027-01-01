/** A comparison in sentences (STU-7): what is riskier first, then what else changed, what is safer, and "only the form changed" folded in. */
import { memo, useDeferredValue, useId, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { CircleHelp, ShieldCheck, TriangleAlert } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioChange, StudioComparison, StudioQuote, StudioTouched, StudioVersion } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { useFindInAddress } from '../find-in-address'
import { countOf, filterSections, sectionsOf, type Entry, type Group, type Place, type Section, type SectionName, type TitlesOf } from './comparison'
import { FOCUS, LINK, makerLine, makerWords } from './parts'
import { NoteLines } from './NoteLines'
import type { Sentence, SentencePiece } from './sentences'

export interface Talk {
  versions: ReadonlyMap<number, StudioVersion>
  touched: readonly StudioTouched[]
  /** The address of a file at the line of a change, and of a step in the picture. Null: what changes is in no version yet, so no page shows it. */
  pathOf: ((place: Partial<Omit<Place, 'from' | 'to'>>) => string) | null
}

/** A link where there is a page for the place, and its words alone where there is none. */
function To({ talk: { pathOf }, place, className, children, ...data }: { talk: Pick<Talk, 'pathOf'>; place: Parameters<NonNullable<Talk['pathOf']>>[0]; className: string; children: ReactNode; [data: `data-${string}`]: string }) {
  return pathOf ? <ShellLink href={pathOf(place)} className={className} {...data}>{children}</ShellLink> : <span className="py-1 wrap-anywhere">{children}</span>
}

export const talkOf = ({ versions, touched }: Pick<StudioComparison, 'versions' | 'touched'>, pathOf: Talk['pathOf']): Talk => ({ versions: new Map(versions.map((version) => [version.version, version])), touched, pathOf })

/** The words that came and went are marked with a line and for a screen reader, and not only with a colour. */
function Came({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  return <ins className="rounded-sm bg-success/15 px-0.5 underline decoration-1 underline-offset-2"><span className="sr-only">{t('studio.changes.text.came')} </span>{children}<span className="sr-only"> {t('studio.changes.text.end')}</span></ins>
}
function Went({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  return <del className="rounded-sm bg-destructive/10 px-0.5 line-through decoration-1"><span className="sr-only">{t('studio.changes.text.went')} </span>{children}<span className="sr-only"> {t('studio.changes.text.end')}</span></del>
}

function Piece({ piece: { text, value } }: { piece: SentencePiece }) {
  if (value === undefined) return <>{text}</>
  return <bdi className="font-semibold">{text}</bdi>
}

function Below({ below }: { below: NonNullable<Sentence['below']> }) {
  const { t } = useTranslation()
  const { form, words, before, after } = below
  const look = `max-h-72 min-w-0 overflow-auto rounded-md border border-border bg-sunken px-3 py-2 text-label-sm whitespace-pre-wrap wrap-anywhere ${form === 'data' ? 'font-mono' : ''} ${FOCUS}`
  if (words) {
    return (
      <p dir="auto" tabIndex={0} role="group" aria-label={t('studio.changes.text.words')} className={look} data-below="words">
        {words.map((piece, index) => piece.kind === 'added' ? <Came key={index}>{piece.text}</Came> : piece.kind === 'removed' ? <Went key={index}>{piece.text}</Went> : <span key={index}>{piece.kind === 'gap' ? ' … ' : piece.text}</span>)}
      </p>
    )
  }
  return (
    <div className="grid min-w-0 gap-2 sm:grid-cols-2" data-below={form}>
      {([['before', before], ['after', after]] as const).map(([side, text]) => text !== undefined && (
        <div key={side} className="flex min-w-0 flex-col gap-0.5">
          <p className="text-label-sm text-secondary">{side === 'before' ? t('studio.changes.text.before') : t('studio.changes.text.after')}</p>
          <p dir="auto" tabIndex={0} role="group" aria-label={side === 'before' ? t('studio.changes.text.before') : t('studio.changes.text.after')} className={look}>{text}</p>
        </div>
      ))}
    </div>
  )
}

function Quotes({ quotes }: { quotes: NonNullable<StudioChange['quotes']> }) {
  const { t } = useTranslation()
  const quote = ({ ref, place, text }: StudioQuote, index: number) => (
    <li key={index} className="min-w-0 border-s-2 border-border ps-3 text-label-sm" data-quote={text === null ? 'closed' : 'open'}>
      <p dir="auto" className="text-secondary wrap-anywhere">{written(place ? t('studio.changes.quote.at', { source: ref, place }) : ref)}</p>
      {text === null ? <p>{t('studio.changes.quote.closed')}</p> : <blockquote dir="auto" className="whitespace-pre-line wrap-anywhere">{written(text)}</blockquote>}
    </li>
  )
  return (
    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
      {(['before', 'after'] as const).map((side) => quotes[side].length > 0 && (
        <div key={side} className="flex min-w-0 flex-col gap-1">
          <p className="text-label-sm text-secondary">{side === 'before' ? t('studio.changes.quote.before') : t('studio.changes.quote.after')}</p>
          <ul role="list" className="flex min-w-0 flex-col gap-2">{quotes[side].map(quote)}</ul>
        </div>
      ))}
    </div>
  )
}

/** Which agents, workflows and tests use what changed, a sentence for each kind. That an agent uses itself says nothing. */
export function touchedWords(t: TFunction, touched: StudioTouched | undefined, own: Pick<StudioChange, 'part' | 'id'>): string[] {
  if (!touched) return []
  return ([['agents', 'studio.changes.touched.agents'], ['workflows', 'studio.changes.touched.workflows'], ['tests', 'studio.changes.touched.tests']] as const).flatMap(([part, key]) => {
    const first = touched[part].first.filter(({ id }) => own.part !== part || own.id !== id)
    const total = touched[part].total - (touched[part].first.length - first.length)
    if (total === 0) return []
    const names = first.map(({ id, title }) => t('studio.changes.touched.name', { name: written(title || id) }))
    if (total > first.length) names.push(t('studio.changes.touched.more', { count: total - first.length, number: formatNumber(total - first.length) }))
    return [t(key, { count: total, names: formatList(names) })]
  })
}

function Makers({ change: { by, sure }, versions }: { change: StudioChange; versions: Talk['versions'] }) {
  const { t } = useTranslation()
  const [first, ...others] = by.flatMap((number) => versions.get(number) ?? [])
  if (!first) return null
  if (others.length === 0) return <p dir="auto" className="wrap-anywhere">{makerLine(t, first)}</p>
  const list = (some: readonly StudioVersion[]) => <ul role="list" className="ms-4 flex flex-col">{some.map((version) => <li key={version.version} dir="auto" className="wrap-anywhere">{makerLine(t, version)}</li>)}</ul>
  if (!sure) return <details><summary className={`w-fit cursor-pointer rounded-sm py-1 ${FOCUS}`}>{t('studio.changes.maker.oneOf', { count: by.length })}</summary>{list([first, ...others])}</details>
  return (
    <>
      <p dir="auto" className="wrap-anywhere">{makerLine(t, first)}</p>
      <details><summary className={`w-fit cursor-pointer rounded-sm py-1 ${FOCUS}`}>{t('studio.changes.maker.before', { count: others.length })}</summary>{list(others)}</details>
    </>
  )
}

const RISKS = {
  riskier: { icon: TriangleAlert, word: 'studio.changes.risk.riskier', look: 'border-destructive/40 text-destructive' },
  unclear: { icon: CircleHelp, word: 'studio.changes.risk.unclear', look: 'border-[color:var(--info-solid)] text-foreground' },
  safer: { icon: ShieldCheck, word: 'studio.changes.risk.safer', look: 'border-success/40 text-[color:var(--success-text)]' },
} as const

export const ChangeItem = memo(function ChangeItem({ entry: { change, sentence, inside }, talk }: { entry: Entry; talk: Talk }) {
  const { t } = useTranslation()
  const id = useId()
  const { key, kind, risk, file, line, cut, quotes, touches } = change
  const mark = risk === 'neutral' ? null : RISKS[risk]
  const touched = touchedWords(t, talk.touched[touches], change)
  const at = line.after ?? line.before
  const step = change.part === 'workflows' ? inside.length > 0 && change.inside.findLast(({ what }) => what === 'step')?.id : undefined
  return (
    <li className="flex min-w-0 flex-col gap-1.5 border-t border-border py-3 text-label first:border-t-0" data-change={`${key}.${kind}`} data-risk={risk}>
      {inside.length > 0 && <p className="text-label-sm text-secondary wrap-anywhere" data-inside=""><bdi>{inside.join(' › ')}</bdi></p>}
      <p id={id} className="min-w-0 wrap-anywhere" data-sentence="">
        {mark && <span className={`me-2 inline-flex items-center gap-1 rounded border px-1.5 align-baseline text-label-sm font-medium ${mark.look}`}><mark.icon aria-hidden="true" className="size-3.5 shrink-0" />{t(mark.word)}</span>}
        {sentence.pieces.map((piece, index) => <Piece key={index} piece={piece} />)}
      </p>
      {sentence.below && <Below below={sentence.below} />}
      {quotes && <Quotes quotes={quotes} />}
      {cut && <p className="text-label-sm">{t('studio.changes.text.cut')}</p>}
      <div className="flex min-w-0 flex-col gap-0.5 text-label-sm text-secondary">
        <Makers change={change} versions={talk.versions} />
        {touched.map((words) => <p key={words} dir="auto" className="wrap-anywhere" data-touches="">{words}</p>)}
        <p className="flex min-w-0 flex-wrap gap-x-4">
          <To talk={talk} place={{ form: 'files', file, line: at === undefined ? null : String(at), side: line.after === undefined && line.before !== undefined ? 'before' : null }} className={`${LINK} inline-block max-w-full py-1 wrap-anywhere`} data-open-file="">
            {at === undefined ? file : t('studio.canvas.place', { file, line: at })}
          </To>
          {step && talk.pathOf && <ShellLink href={talk.pathOf({ form: 'picture', workflow: change.id ?? null, step, side: key === 'step' && kind === 'removed' ? 'before' : null })} aria-describedby={id} className={`${LINK} inline-block py-1`} data-open-step="">{t('studio.changes.showStep')}</ShellLink>}
        </p>
      </div>
    </li>
  )
})

/** `of`: the id of the heading it stands below. The same thing can have changes of more and of less freedom, each below its own. */
const GroupOf = memo(function GroupOf({ group: { file, title, entries }, of, talk }: { group: Group; of: string; talk: Talk }) {
  const id = useId()
  return (
    // Drawn when it comes near the window: a comparison can have 2,000 changes
    <section aria-labelledby={`${id} ${of}`} className="min-w-0 rounded-lg border border-border bg-raised px-3 pt-3 [contain-intrinsic-size:auto_12rem] [content-visibility:auto] sm:px-4" data-changed-thing={file}>
      <h4 id={id} dir="auto" className="text-label font-semibold wrap-anywhere">{title}</h4>
      <ul role="list" className="min-w-0">{entries.map((entry, index) => <ChangeItem key={index} entry={entry} talk={talk} />)}</ul>
    </section>
  )
})

const HEADS: Readonly<Record<SectionName, { title: string; about: string | null }>> = {
  riskier: { title: 'studio.changes.section.riskier', about: 'studio.changes.section.riskierAbout' },
  neutral: { title: 'studio.changes.section.neutral', about: null },
  safer: { title: 'studio.changes.section.safer', about: 'studio.changes.section.saferAbout' },
}

function SectionOf({ section: { name, total, groups }, talk }: { section: Section; talk: Talk }) {
  const { t } = useTranslation()
  const id = useId()
  const { title, about } = HEADS[name]
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3" data-section={name}>
      <div>
        <h3 id={id} className="text-label-lg font-semibold">{t(title, { number: formatNumber(total) })}</h3>
        {about && <p className="text-label-sm text-secondary">{t(about)}</p>}
      </div>
      {groups.map((group) => <GroupOf key={group.file} group={group} of={id} talk={talk} />)}
    </section>
  )
}

/** Everything that a person has to know before the first sentence. */
function Notes({ comparison: { from, to, of, changes, total, unreadable, format }, talk }: { comparison: StudioComparison; talk: Talk }) {
  const { t } = useTranslation()
  const all = total.riskier + total.unclear + total.neutral + total.safer
  const sides = [['before', from, format.before], ['after', to, format.after]] as const
  return (
    <>
      {unreadable.length > 0 && (
        <Notice>
          <p>{t('studio.changes.note.unreadable', { count: unreadable.length })}</p>
          <ul role="list" className="ms-4 list-disc" data-unreadable={unreadable.length}>
            {unreadable.map(({ file, before, after }) => (
              <li key={file}>
                <To talk={talk} place={{ form: 'files', file }} className="underline underline-offset-2 wrap-anywhere">{file}</To>{' '}
                {t('studio.changes.note.mistakeIn', { versions: formatList([...(before ? [t('studio.changes.version', { version: from })] : []), ...(after ? [t('studio.changes.version', { version: to })] : [])]) })}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {sides.map(([side, version, how]) => how === 'raised' ? <Notice key={side} tone="info">{t('studio.changes.note.raised', { version })}</Notice> : how === 'unknown' ? <Notice key={side}>{t('studio.changes.note.unknown', { version })}</Notice> : null)}
      {from !== null && !of && from > to && <Notice tone="info">{t('studio.changes.note.back', { from, to })}</Notice>}
      {changes.length < all && <Notice tone="info">{t('studio.changes.note.first', { shown: formatNumber(changes.length), all: formatNumber(all) })}</Notice>}
    </>
  )
}

/** The sentences, which can be searched, and below them the files in which only the form changed. */
export function Sentences({ of, talk, titles }: { of: Pick<StudioComparison, 'changes' | 'total' | 'form' | 'notes'>; talk: Talk; titles: TitlesOf }) {
  const { t } = useTranslation()
  const searchId = useId()
  const [query, setQuery] = useFindInAddress('find')
  const wanted = useDeferredValue(query)
  const { changes, form, notes } = of
  const sections = useMemo(() => sectionsOf(of, t, titles), [of, t, titles])
  const shown = useMemo(() => {
    const makers = (change: StudioChange) => change.by.map((number) => (talk.versions.has(number) ? makerWords(t, talk.versions.get(number)!) : '')).join(' ')
    return filterSections(sections, wanted, makers)
  }, [sections, wanted, talk, t])
  const isSearching = wanted.trim() !== ''
  return (
    <>
      {changes.length > 5 && (
        <div role="search" className="flex min-w-0 flex-wrap items-center gap-2">
          <label htmlFor={searchId} className="text-label-sm font-medium">{t('studio.changes.find')}</label>
          <input id={searchId} type="search" value={query} onChange={(event) => setQuery(event.target.value)} className={`h-9 min-w-0 flex-1 basis-48 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm sm:max-w-80 ${FOCUS}`} />
          <p role="status" className="text-label-sm text-secondary" data-found="">{isSearching ? t('studio.changes.found', { count: countOf(shown), number: formatNumber(countOf(shown)) }) : ''}</p>
        </div>
      )}
      {shown.map((section) => section.groups.length > 0 && <SectionOf key={section.name} section={section} talk={talk} />)}
      {form.length > 0 && !isSearching && (
        <details className="min-w-0 text-label" data-section="form">
          <summary className={`w-fit cursor-pointer rounded-sm text-label-lg font-semibold ${FOCUS}`}>{t('studio.changes.section.form', { number: formatNumber(form.length) })}</summary>
          <p className="mt-1 text-label-sm text-secondary">{t('studio.changes.section.formAbout')}</p>
          <ul role="list" className="mt-2 flex min-w-0 flex-col gap-1">{form.map((file) => <li key={file} className="min-w-0"><To talk={talk} place={{ form: 'files', file }} className={`${LINK} wrap-anywhere`}>{file}</To></li>)}</ul>
        </details>
      )}
      {notes && !isSearching && <NoteLines notes={notes} titles={titles} open={changes.length + form.length === 0} />}
    </>
  )
}

export function InWords({ comparison, talk, titles }: { comparison: StudioComparison; talk: Talk; titles: TitlesOf }) {
  const { t } = useTranslation()
  const { from, form, changes, unreadable, notes } = comparison
  const isEqual = changes.length === 0 && form.length === 0 && unreadable.length === 0 && !notes
  return (
    <div className="flex w-full max-w-full min-w-0 flex-col gap-5" data-in-words={changes.length}>
      <Notes comparison={comparison} talk={talk} />
      {from === null && !isEqual && <p className="text-label">{t('studio.changes.note.allNew')}</p>}
      {isEqual && <p className="text-label" data-equal="">{from === comparison.to ? t('studio.changes.note.sameVersion') : from === null ? t('studio.changes.note.empty') : t('studio.changes.note.equal')}</p>}
      {changes.length === 0 && form.length > 0 && <p className="text-label" data-same-meaning="">{t('studio.changes.note.sameMeaning')}</p>}
      {notes && changes.length + form.length + unreadable.length === 0 && <p className="text-label" data-only-notes="">{t('studio.changes.note.onlyNotes')}</p>}
      <Sentences of={comparison} talk={talk} titles={titles} />
    </div>
  )
}
