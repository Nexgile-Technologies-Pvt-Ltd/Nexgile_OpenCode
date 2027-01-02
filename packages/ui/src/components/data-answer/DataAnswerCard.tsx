/**
 * The answer to a question about data (WIS-5, docs/cloud/data-questions.md): the number with its unit, the time it is about, the change, a chart, why, the statement,
 * what it read, and the notes that it went by. It says whether the number was counted in two ways, in words and not by colour alone. The same card stands in a chat
 * and on a page that was kept; what can be done with it is given from outside (`actions`). With the company map it says what of it counted (USE-1), where the answer comes from, and which rows
 * found no partner in another source (ACR-6): the program knows that, and never a model.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { BadgeCheck, ChevronRight, Download, FileSpreadsheet, FileText } from 'lucide-react'
import { separatorOf } from '@nexgile/shared/audit/csv'
import type { AnswerCard, CountedOnCard } from '@nexgile/shared/databases/answer'
import { isBesideNote } from '@nexgile/shared/databases/answer-notes'
import { isBeside } from '@nexgile/shared/databases/missing'
import { cn } from '../../lib/utils'
import { downloadBytes } from '../canvas/canvas-export'
import { fileStem } from '../canvas/canvas-spec'
import { csvFileText } from '../charts/chart-spec'
import { tableToCsv, tableXlsxBytes, type ExportColumn } from '../markdown/table-export'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem } from '../ui/StyledDropdown'
import { WholeAmounts } from '../WholeAmounts'
import { DataAnswerEntryContext } from './actions'
import { AnswerChart, type AnswerMark } from './AnswerChart'
import { changeOf, checkOf, countedOnce, isSafe, notTakenInWords, numberInWords, olderInWords, otherOf, periodInWords, priceInWords, sizeInWords, unitBeside, untilInWords, withNames } from './answer-format'
import { Missing, WhereFrom } from './WhereFrom'

/** The look of the buttons of the card. The first thing to do is `strong`. */
export const ANSWER_BUTTON = 'motion-press inline-flex min-h-8 items-center gap-1.5 rounded-md border border-border bg-raised px-3 text-label font-medium text-foreground hover:bg-fill-hover disabled:pointer-events-none disabled:opacity-60 in-data-compact:min-h-11 [&_svg]:size-3.5'
export const ANSWER_BUTTON_STRONG = 'motion-press inline-flex min-h-8 items-center gap-1.5 rounded-md bg-accent-solid px-3 text-label font-medium text-on-accent hover:brightness-95 disabled:pointer-events-none disabled:opacity-60 in-data-compact:min-h-11 [&_svg]:size-3.5'

export interface DataAnswerCardProps {
  card: AnswerCard
  /** The buttons before "As a file". */
  actions?: React.ReactNode
  /** Beside the pill, such as "kept on 3 January". */
  said?: React.ReactNode
  /** In the chart, each with a sentence below it. */
  marks?: readonly AnswerMark[]
  /** Below the chart, such as what it was asked of and what changed since. */
  beside?: React.ReactNode
  /** A page of its own shows the question as its title. */
  hasTitle?: boolean
  /** The statement is there for whoever opens it. */
  isStatementClosed?: boolean
  className?: string
}

const CHECKS = { same: 'bg-success-tint text-success', differs: 'bg-info-tint text-info', none: 'bg-fill-selected text-secondary' } as const
/** Longer ones are closed at first. */
const OPEN_LINES = 12

export function DataAnswerCard({ card: asKept, actions, said, marks, beside: below, hasTitle = false, isStatementClosed = false, className }: DataAnswerCardProps) {
  const { t, i18n } = useTranslation()
  const language = i18n.resolvedLanguage ?? i18n.language
  const card = React.useMemo(() => withNames(asKept, language), [asKept, language])
  const { kind, value, unit, check, points, why } = card
  const isReadable = React.useContext(DataAnswerEntryContext) !== null
  // what an entry says stands behind its name, where somebody can press on it
  const notes = card.notes.filter(({ entry }) => entry === undefined || !isReadable || !card.counted?.some((one) => `${one.kind}/${one.id}` === entry))
  const row = card.look?.row ?? 'all'
  const change = changeOf(card, language)
  const [checked, other] = [checkOf(check, language), otherOf(card, language)]
  const beside = unitBeside(unit, language)
  // rows without a name are numbers of nobody knows what: an approved one is called what the company calls it
  const approved = card.counted?.find((one) => one.kind === 'number' && one.id === card.checkedNumber)?.title
  const ofRows = approved === undefined ? beside : beside === null || approved.toLowerCase().includes(beside.toLowerCase()) ? approved : `${approved} (${beside})`
  const older = card.older && olderInWords(card.older, language)
  const time = [card.period && periodInWords(card.period, language), card.dataUntil && t('dataAnswer.asOf', { time: untilInWords(card.dataUntil, language) })].filter(Boolean).join(', ')
  const [many, apart] = [card.missing?.filter(isBeside) ?? [], card.says?.filter(isBesideNote) ?? []]
  // the sources say by themselves which tables they were asked about, and when
  const hasSources = (card.from?.length ?? 0) > 0
  const facts = [
    ...(card.tables.length > 0 && !hasSources ? [card.tables.join(', ')] : []),
    ...(card.bytes === null ? [] : [t('dataAnswer.read', { size: sizeInWords(card.bytes, language) })]),
    ...(card.usd === null ? [] : [priceInWords(card.usd, language)]),
    ...(card.askedAt === null || hasSources ? [] : [t('dataAnswer.askedAt', { time: new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(card.askedAt)) })]),
  ]
  return (
    <figure className={cn('m-0 flex min-w-0 flex-col gap-2', className)} aria-label={card.question} data-answer-card={kind} data-checked={check.state}>
      <div className="@container flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-4 text-foreground">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
            {kind === 'number' && value !== null
              ? <div className="text-[1.75rem] leading-tight font-semibold tracking-tight wrap-anywhere" title={value} data-answer-number={value}><WholeAmounts>{numberInWords(value, unit, language)}</WholeAmounts>{beside !== null && ` ${beside}`}</div>
              : <div className="text-title font-semibold wrap-anywhere" data-answer-title="">{kind === 'nothing' ? t('dataAnswer.doesNotSay') : hasTitle ? (ofRows ?? t('dataAnswer.rows')) : card.question}</div>}
            {(time !== '' || change !== null) && <div className="text-label text-secondary wrap-anywhere" data-answer-time="">{[time, change && t(change.key, change.values)].filter(Boolean).join(' · ')}</div>}
          </div>
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            {said}
            {card.checkedNumber !== undefined && <span className="inline-flex items-center gap-1 rounded-full bg-success-tint px-2.5 py-0.5 text-caption font-medium text-success" data-answer-checked-number={card.checkedNumber}><BadgeCheck aria-hidden className="size-3.5" />{t('dataAnswer.checkedNumber')}</span>}
            {kind !== 'nothing' && !card.notOurs && !(card.checkedNumber !== undefined && check.state === 'none') && <span className={cn('rounded-full px-2.5 py-0.5 text-caption font-medium', CHECKS[check.state])} data-answer-check={check.state}>{t(checked.key, checked.values)}</span>}
          </span>
        </div>
        {card.notOurs && <div className="rounded-md bg-info-tint px-3 py-2 text-label wrap-anywhere" data-answer-not-ours="">{t('dataAnswer.notOurs')}</div>}
        {many.length + apart.length > 0 && <Missing missing={many} says={apart} isTinted />}
        {card.outsideMap && <div className="text-label text-secondary wrap-anywhere" data-answer-outside-map="">{t('dataAnswer.outsideMap')}</div>}
        {card.notTaken && <NotTaken notTaken={card.notTaken} />}
        {card.ownRows && <div className="text-label text-secondary wrap-anywhere" data-answer-own-rows="">{t('dataAnswer.ownRows')}</div>}
        {card.differs && card.differs.length > 0 && <ul className="!m-0 flex list-none flex-col gap-1 p-0 text-label text-secondary wrap-anywhere" data-answer-systems="">{card.differs.map((one) => <li key={one}>{one}</li>)}</ul>}
        {points && <AnswerChart points={points} unit={unit} row={row} language={language} title={card.question} marks={marks} />}
        {older && <div className="text-label text-secondary wrap-anywhere" data-answer-older={card.older!.labels.length}>{t(older.key, older.values)}</div>}
        {below}
        {why !== null && <div className="text-body wrap-anywhere" data-answer-why="">{why}</div>}
        {other && <div className="text-label text-secondary wrap-anywhere" data-answer-differs="">{t(other.key, other.values)}{check.because && ` ${check.because}`}</div>}
        {(check.state === 'none' || (check.state === 'differs' && check.value === null)) && check.because && <div className="text-label text-secondary wrap-anywhere" data-answer-because="">{check.because}</div>}
        {card.counted && <Counted counted={card.counted} at={card.mapAt ?? card.askedAt} />}
        <WhereFrom card={card} />
        {card.statement !== null && <Statement statement={card.statement} check={check} isClosed={isStatementClosed || card.counted !== undefined} isOfMap={card.across !== undefined} />}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden" data-print-hide="">
            {actions}
            {kind !== 'nothing' && <AsFile card={card} />}
          </div>
          {facts.length > 0 && <div className="min-w-0 text-label-sm text-secondary wrap-anywhere" data-answer-facts="">{facts.join(', ')}</div>}
        </div>
      </div>
      {notes.length > 0 && (
        <div role="list" className="flex flex-col gap-0.5 text-label-sm text-secondary" data-answer-notes="">
          {notes.map(({ about, note, by, entry }, at) => <div role="listitem" key={at} className="wrap-anywhere">{t(entry !== undefined ? 'dataAnswer.noteOfMap' : by === null ? 'dataAnswer.noteOfNobody' : 'dataAnswer.note', { about, note, name: by ?? '' })}</div>)}
        </div>
      )}
    </figure>
  )
}

const inWords = (titles: readonly string[], language: string): string => new Intl.ListFormat(language, { type: 'conjunction' }).format(titles)

/** The company has approved numbers for this question, and the agent took none of them. */
function NotTaken({ notTaken }: { notTaken: NonNullable<AnswerCard['notTaken']> }) {
  const { t, i18n } = useTranslation()
  return (
    <div className="rounded-md bg-info-tint px-3 py-2 text-label wrap-anywhere" data-answer-not-taken={notTaken.numbers.map(({ id }) => id).join(' ')}>
      {notTakenInWords(notTaken, i18n.resolvedLanguage ?? i18n.language, (key, values) => t(key, values))}
    </div>
  )
}

const PILL = 'inline-flex min-h-7 max-w-full items-center rounded-full bg-accent-tint px-2.5 py-0.5 text-start text-label-sm font-medium text-accent wrap-anywhere pointer-coarse:min-h-11'
/** What of the company map counted. Where the host can read the map, each of them opens what it says and who approved it. */
function Counted({ counted, at }: { counted: readonly CountedOnCard[]; at: string | null }) {
  const { t, i18n } = useTranslation()
  const Entry = React.useContext(DataAnswerEntryContext)
  const id = React.useId()
  const [open, setOpen] = React.useState<string | null>(null)
  const language = i18n.resolvedLanguage ?? i18n.language
  const nameOf = ({ kind, id: entry }: CountedOnCard) => `${kind}/${entry}`
  const labelOf = ({ title, sources = 0 }: CountedOnCard) => (sources > 1 ? t('dataAnswer.countedIn', { title, number: new Intl.NumberFormat(language).format(sources) }) : t('dataAnswer.countedApproved', { title }))
  const shown = counted.find((one) => nameOf(one) === open)
  const isNew = counted.filter((one) => one.isNew)
  return (
    <div className="flex min-w-0 flex-col gap-2" data-answer-counted="">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span id={id} className="text-label-sm text-secondary">{t('dataAnswer.counted')}</span>
        <ul role="list" aria-labelledby={id} className="contents">
          {countedOnce(counted).map((one) => {
            const name = nameOf(one)
            return (
              <li key={name} className="flex min-w-0 !ps-0" data-counted={name}>
                {Entry
                  ? <button type="button" dir="auto" aria-expanded={open === name} aria-controls={open === name ? `${id}-entry` : undefined} onClick={() => setOpen(open === name ? null : name)} className={cn(PILL, 'hover:bg-accent-tint-strong focus-visible:outline-2 focus-visible:outline-focus-ring', open === name && 'ring-1 ring-accent')}>{labelOf(one)}</button>
                  : <span dir="auto" className={PILL}>{labelOf(one)}</span>}
              </li>
            )
          })}
        </ul>
      </div>
      {Entry && shown && <div id={`${id}-entry`} className="min-w-0 rounded-md border border-subtle bg-sunken px-3 py-2" data-counted-open={open!}><Entry key={open} entry={shown} at={at} /></div>}
      {isNew.length > 0 && <div className="text-label-sm text-secondary wrap-anywhere" data-answer-new="">{t('dataAnswer.isNew', { titles: inWords(isNew.map(({ title }) => title), language) })}</div>}
    </div>
  )
}

function Statement({ statement, check, isClosed, isOfMap }: { statement: string; check: AnswerCard['check']; isClosed: boolean; /** It was asked with the names of the company map, so this is the question and not what a database was sent. */ isOfMap: boolean }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = React.useState(!isClosed && statement.split('\n').length <= OPEN_LINES)
  return (
    <details open={isOpen} onToggle={({ currentTarget }) => setOpen(currentTarget.open)} className="group/statement min-w-0" data-answer-statement="" data-print-hide={isOpen ? undefined : ''}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-sm text-label font-medium focus-visible:outline-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-3.5 transition-transform group-open/statement:rotate-90 motion-reduce:transition-none" />{t(isOfMap ? 'dataAnswer.question' : 'dataAnswer.statement')}
      </summary>
      <Sql>{statement}</Sql>
      {check.statement !== null && (
        <>
          <div className="mt-2 text-label-sm text-secondary wrap-anywhere" data-answer-how="">{check.how === null ? t('dataAnswer.secondWay') : t('dataAnswer.secondWayBy', { how: check.how })}</div>
          <Sql>{check.statement}</Sql>
        </>
      )}
    </details>
  )
}
/** Long ones scroll, with the keyboard too. */
const Sql = ({ children }: { children: string }) => <pre dir="ltr" tabIndex={0} className="m-0 mt-1.5 max-h-72 overflow-auto rounded-md border border-subtle bg-sunken px-3 py-2 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere text-foreground focus-visible:outline-2 focus-visible:outline-focus-ring">{children}</pre>

/** What the file has: each row of the chart, or the one number. A number with more digits than a program keeps stays a text. */
export function rowsForFile(card: Pick<AnswerCard, 'points' | 'look' | 'unit' | 'value' | 'period'>): { columns: ExportColumn[]; rows: Array<Record<string, unknown>> } {
  const { points, look, unit, value } = card
  const cell = (text: string | null) => (text === null ? null : isSafe(text) ? Number(text) : text)
  const name = unit ?? look?.valueColumn ?? 'value'
  if (points === null) return { columns: [{ key: 'value', label: name, type: 'number' }], rows: [{ value: cell(value) }] }
  const series = points.series.map((one, at) => ({ key: `v${at}`, label: one.name || name, type: 'number', values: one.values }))
  return { columns: [{ key: 'label', label: look?.labelColumn ?? '', type: 'text' }, ...series.map(({ key, label, type }) => ({ key, label, type }))], rows: points.labels.map((label, at) => ({ label, ...Object.fromEntries(series.map(({ key, values }) => [key, cell(values[at] ?? null)])) })) }
}

function AsFile({ card }: { card: AnswerCard }) {
  const { t } = useTranslation()
  const stem = fileStem(card.question, 'answer')
  const save = (kind: 'xlsx' | 'csv') => {
    const { columns, rows } = rowsForFile(card)
    if (kind === 'xlsx') downloadBytes(tableXlsxBytes(columns, rows), `${stem}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    else downloadBytes(csvFileText(tableToCsv(columns, rows, separatorOf(navigator.language))), `${stem}.csv`, 'text/csv')
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><button type="button" className={ANSWER_BUTTON} data-answer-file=""><Download aria-hidden />{t('dataAnswer.asFile')}</button></DropdownMenuTrigger>
      <StyledDropdownMenuContent sideOffset={6} align="start" style={{ zIndex: 'var(--z-floating-menu, 400)' }}>
        <StyledDropdownMenuItem onSelect={() => save('xlsx')} data-file-kind="xlsx"><FileSpreadsheet />{t('dataAnswer.excel')}</StyledDropdownMenuItem>
        <StyledDropdownMenuItem onSelect={() => save('csv')} data-file-kind="csv"><FileText />{t('dataAnswer.csv')}</StyledDropdownMenuItem>
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
}
