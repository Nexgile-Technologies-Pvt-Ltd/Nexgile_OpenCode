/** What is said about a decision table beside it (STU-9): cells that are not right, cases without a row, rows that overlap or never decide. */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { CircleCheck } from 'lucide-react'
import type { Json } from '@nexgile/agent-spec/expr'
import { givesList, takesAll, type Fits } from '@nexgile/agent-spec/schema'
import type { BothChanged, CellMistake, Cases, TableColumn, TableDraft, Writing } from '@nexgile/agent-spec/tables'
import { useMoreLines } from '@nexgile/ui/page-search'
import { SecondaryButton } from '../../pages/page-parts'
import { FOCUS } from '../changes/parts'
import { useFirstNew } from '../first-new'
import { numberWords } from '../words'
import type { TableFindings } from './checking'
import { otherwiseRowOf, textAt } from './edits'
import type { Place } from './keys'
import { casesWords, exampleWords, neverWords, numbersOf, rowWords, spellingWords } from './table-words'
import { ownerWords } from '../ontology/entry-words'
import { acrossVariants, variantIn } from './variants/edits'
import { partWords } from './variants/words'

/** Why two rows that fit the same case are named. */
const OVERLAPS = { one: 'studio.tables.findings.overlaps', any: 'studio.tables.findings.overlapsDiffer', priority: 'studio.tables.findings.overlapsEqual' } as Partial<Record<Fits, 'studio.tables.findings.overlaps' | 'studio.tables.findings.overlapsDiffer' | 'studio.tables.findings.overlapsEqual'>>

/** Nobody reads more of them at once. */
const MOST_SHOWN = 20

const LINK = `rounded-sm text-start font-medium text-accent underline-offset-2 hover:underline ${FOCUS}`
const ITEM = 'flex min-w-0 flex-col items-start gap-1 wrap-anywhere'

export interface FindingsProps {
  columns: readonly TableColumn[]
  /** The table that the findings are about. */
  draft: TableDraft
  findings: TableFindings
  mayEdit: boolean
  onGo(place: Place): void
  onAddRow(gap: Cases): void
  /** Every empty condition is "any". */
  onAny(): void
  onWriting(writing: Partial<Writing>): void
}

export function Findings({ columns, draft, findings, mayEdit, onGo, onAddRow, onAny, onWriting }: FindingsProps) {
  const { t } = useTranslation()
  const { mistakes, problem, check } = findings
  const numbers = numbersOf(draft.rows)
  const goTo = (id: string, field?: string) => onGo({ row: id === 'otherwise' ? otherwiseRowOf(draft) : (numbers.get(id) ?? 1) - 1, column: Math.max(0, columns.findIndex(({ kind, name }) => kind === 'input' && name === field)) })
  const empty = mistakes.filter(({ code, column }) => code === 'empty' && typeof column === 'number' && columns[column]?.kind === 'input')
  const unclear = mistakes.filter(({ code }) => code === 'unclear')
  const typesOf = new Set(unclear.map(({ column }) => (typeof column === 'number' && isDay(columns[column]!) ? 'days' : 'decimal')))
  const hasAll = takesAll(draft.fits)
  const isRight = mistakes.length === 0 && problem === null && check.overlaps.length === 0 && (check.gaps.length === 0 || check.emptyGives !== null) && check.never.length === 0 && check.spellings.length === 0
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {isRight && <p className="flex items-start gap-2 rounded-lg bg-sunken px-3 py-2 text-secondary [&>svg]:mt-0.5 [&>svg]:text-[color:var(--success-text)]" data-table-right=""><CircleCheck aria-hidden="true" className="size-4 shrink-0" />{t(check.unknown.length > 0 || !check.isFinished ? 'studio.tables.findings.noneFound' : draft.fits === 'one' && !draft.otherwise ? 'studio.tables.findings.none' : check.gaps.length > 0 ? 'studio.tables.findings.noneFound' : 'studio.tables.findings.noneFirst')}</p>}
      {hasAll && problem === null && draft.fits !== 'any' && <p data-table-together="">{t('studio.tables.findings.mayOverlap')}</p>}
      {problem !== null && <p className="font-medium text-destructive" data-table-problem={problem}>{t(`studio.tables.problem.${problem}`)}</p>}
      {mistakes.length > 0 && (
        <Group title={t('studio.tables.findings.mistakes', { count: mistakes.filter(({ severity }) => severity === 'error').length || mistakes.length })} name="mistakes">
          {mayEdit && empty.length > 0 && (
            <div className={ITEM} data-empty-conditions={empty.length}>
              <p>{t('studio.tables.findings.empty', { count: empty.length })}</p>
              <SecondaryButton onClick={onAny} data-any-everywhere="">{t('studio.tables.findings.any')}</SecondaryButton>
            </div>
          )}
          {mayEdit && (['decimal', 'days'] as const).filter((kind) => typesOf.has(kind)).map((kind) => <WrittenHow key={kind} kind={kind} onWriting={onWriting} />)}
          <List items={mistakes.filter((one) => !empty.includes(one))}>{(one, index) => <Mistake key={index} one={one} columns={columns} draft={draft} onGo={onGo} />}</List>
        </Group>
      )}
      {/* Without rows, every case is a hole: that is said above */}
      {problem === null && check.gaps.length > 0 && (
        <Group title={t('studio.tables.findings.gaps')} name="gaps">
          {check.emptyGives && <p dir="auto" data-empty-gives="">{emptyWords(t, draft, check.emptyGives)}</p>}
          <List items={check.gaps}>
            {(gap, index) => (
              <li key={index} className={ITEM} data-gap={index}>
                <p dir="auto">{t('studio.tables.findings.gap', { cases: casesWords(t, columns, gap), example: exampleWords(columns, gap) })}</p>
                {mayEdit && <button type="button" onClick={() => onAddRow(gap)} className={LINK} data-add-row-for={index}>{t('studio.tables.findings.addRow')}</button>}
              </li>
            )}
          </List>
          {check.isMore.gaps && <p className="text-secondary">{t('studio.tables.findings.moreGaps')}</p>}
        </Group>
      )}
      {check.overlaps.length > 0 && (
        <Group title={t(OVERLAPS[draft.fits] ?? 'studio.tables.findings.overlapsCurrency')} name="overlaps">
          <List items={check.overlaps}>
            {(overlap, index) => (
              <li key={index} className={ITEM} data-overlap={overlap.rows.join(' ')}>
                <p dir="auto">
                  {t('studio.tables.findings.overlap', { one: rowWords(t, numbers, overlap.rows[0]), other: rowWords(t, numbers, overlap.rows[1]), cases: casesWords(t, columns, overlap), example: exampleWords(columns, overlap) })}
                  {overlap.isSame && draft.fits === 'one' && ` ${t('studio.tables.findings.sameResult')}`}
                </p>
                <span className="flex flex-wrap gap-x-4">{overlap.rows.map((id) => <button key={id} type="button" onClick={() => goTo(id)} className={LINK}>{t('studio.tables.findings.goTo', { row: rowWords(t, numbers, id) })}</button>)}</span>
              </li>
            )}
          </List>
          {check.isMore.overlaps > 0 && <p className="text-secondary">{t('studio.tables.findings.moreOverlaps', { count: check.isMore.overlaps })}</p>}
        </Group>
      )}
      {check.never.length > 0 && (
        <Group title={t('studio.tables.findings.never')} name="never">
          <List items={check.never}>
            {(one) => (
              <li key={one.row} className={ITEM} data-never={one.row}>
                <p dir="auto">{neverWords(t, columns, numbers, one, draft.fits)}</p>
                <button type="button" onClick={() => goTo(one.row, one.why.kind === 'impossible' ? one.why.field : undefined)} className={LINK}>{t('studio.tables.findings.goTo', { row: rowWords(t, numbers, one.row) })}</button>
              </li>
            )}
          </List>
        </Group>
      )}
      {check.spellings.length > 0 && (
        <Group title={t('studio.tables.findings.spellings')} name="spellings">
          <List items={check.spellings}>{(one, index) => <li key={index} dir="auto" className="wrap-anywhere" data-spelling={one.field}>{spellingWords(t, columns, one)}</li>}</List>
        </Group>
      )}
      {check.unknown.length > 0 && <p className="text-secondary" data-table-unknown={check.unknown.length}>{t('studio.tables.findings.unknown', { count: check.unknown.length })}</p>}
      {!check.isFinished && <p className="text-secondary" data-table-unfinished="">{t('studio.tables.findings.unfinished')}</p>}
    </div>
  )
}

/** What the table gives when no row fits: "The result is then 0." */
function emptyWords(t: TFunction, { fits }: TableDraft, gives: Readonly<Record<string, Json>>): string {
  const [[, value] = []] = Object.entries(gives)
  if (value === undefined) return t('studio.tables.findings.thenNothing')
  if (givesList(fits)) return t('studio.tables.findings.thenEmpty')
  return t('studio.tables.findings.thenNumber', { value: numberWords(value as string | number) })
}

const isDay = ({ schema }: TableColumn): boolean => schema.type === 'string' && (schema.format === 'date' || schema.format === 'date-time')

function Group({ title, name, children }: { title: string; name: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2" data-findings-of={name}>
      <h4 className="font-semibold">{title}</h4>
      {children}
    </section>
  )
}

function List<Item>({ items, children }: { items: readonly Item[]; children(item: Item, index: number): ReactNode }) {
  const { t } = useTranslation()
  const [shown, setShown] = useMoreLines(MOST_SHOWN)
  const [list, goOn] = useFirstNew<HTMLUListElement>()
  return (
    <>
      <ul ref={list} role="list" className="flex min-w-0 flex-col gap-2.5">{items.slice(0, shown).map(children)}</ul>
      {items.length > shown && <button type="button" onClick={goOn(() => setShown(shown + MOST_SHOWN))} className={LINK} data-more-findings="">{t('studio.tables.findings.more', { count: items.length - shown })}</button>}
    </>
  )
}

function Mistake({ one: { row, column, severity, message }, columns, draft, onGo }: { one: CellMistake; columns: readonly TableColumn[]; draft: TableDraft; onGo(place: Place): void }) {
  const { t } = useTranslation()
  const place: Place = { row: row === 'otherwise' ? otherwiseRowOf(draft) : row, column: column === 'id' ? 0 : column === 'note' ? columns.length : column }
  const name = column === 'id' ? t('studio.tables.column.row') : column === 'note' ? t('studio.tables.column.note') : columns[column]!.title
  return (
    <li className={ITEM} data-mistake={`${row}:${column}`} data-severity={severity}>
      <button type="button" onClick={() => onGo(place)} className={LINK}>{t('studio.tables.findings.place', { row: row === 'otherwise' ? t('studio.tables.row.otherwise') : t('studio.tables.row.number', { number: row + 1 }), column: name })}</button>
      <span dir="auto" className={severity === 'error' ? 'text-destructive' : undefined}>{message}</span>
    </li>
  )
}

/** `1.234` and `03/04/2027` can mean two things each. The person says it once for the whole table. */
function WrittenHow({ kind, onWriting }: { kind: 'decimal' | 'days'; onWriting(writing: Partial<Writing>): void }) {
  const { t } = useTranslation()
  // the two ways as they stand in a cell, in no language
  const ways: [string, Partial<Writing>][] = kind === 'decimal' ? [['1,234.56', { decimal: '.' }], ['1.234,56', { decimal: ',' }]] : [['31/12/2027', { days: 'dmy' }], ['12/31/2027', { days: 'mdy' }]]
  return (
    <div role="group" aria-label={t(`studio.tables.written.${kind}`)} className={ITEM} data-written-how={kind}>
      <p>{t(`studio.tables.written.${kind}`)}</p>
      <span className="flex flex-wrap gap-2">{ways.map(([words, writing]) => <SecondaryButton key={words} onClick={() => onWriting(writing)} className="tabular-nums" data-written={words}>{words}</SecondaryButton>)}</span>
    </div>
  )
}

/** Two people wrote into the same cell, or one took out a row that the other changed. Nothing is saved until this person says what holds. */
export function BothChangedList({ both, columns, draft, onTheirs, onMine, onGo }: { both: readonly BothChanged[]; columns: readonly TableColumn[]; draft: TableDraft; onTheirs(one: BothChanged): void; onMine(one: BothChanged): void; onGo(place: Place): void }) {
  const { t } = useTranslation()
  const id = useId()
  const numbers = numbersOf(draft.rows)
  return (
    <List items={both}>
      {(one, index) => {
        const { row, column, theirs, variant, part: what } = one
        if (variant !== undefined || what !== undefined) return <BothInVariant key={index} one={one} columns={columns} draft={draft} onTheirs={onTheirs} onMine={onMine} />
        const place: Place = { row: row === 'otherwise' ? otherwiseRowOf(draft) : (numbers.get(row ?? '') ?? 1) - 1, column: column ?? 0 }
        const words = column === null
          ? t(theirs === null ? 'studio.tables.both.theyTookOut' : 'studio.tables.both.youTookOut', { row: rowWords(t, numbers, row ?? '') })
          : t('studio.tables.both.cell', { row: rowWords(t, numbers, row ?? ''), column: columns[column]?.title ?? t('studio.tables.column.note'), mine: textAt({ columns, draft }, place) || '–', theirs: theirs || '–' })
        return (
          <li key={index} className={ITEM} data-both={`${row}:${column ?? ''}`}>
            <p id={`${id}-${index}`} dir="auto">{words}</p>
            <span role="group" aria-labelledby={`${id}-${index}`} className="flex flex-wrap gap-2">
              <SecondaryButton onClick={() => onTheirs(one)} data-take-theirs="">{t(column === null ? 'studio.tables.both.takeOut' : 'studio.tables.both.takeTheirs')}</SecondaryButton>
              <SecondaryButton onClick={() => onMine(one)} data-keep-mine="">{t(column === null ? 'studio.tables.both.keepRow' : 'studio.tables.both.keepMine')}</SecondaryButton>
              <button type="button" onClick={() => onGo(place)} className={LINK}>{t('studio.tables.both.show')}</button>
            </span>
          </li>
        )
      }}
    </List>
  )
}

/** The same for a variant: one of its cells, its name or values, the whole of it, or how the variants are chosen. `draft` is the whole table. */
function BothInVariant({ one, columns, draft, onTheirs, onMine }: { one: BothChanged; columns: readonly TableColumn[]; draft: TableDraft; onTheirs(one: BothChanged): void; onMine(one: BothChanged): void }) {
  const { t } = useTranslation()
  const wordsId = useId()
  const { row, column, theirs, variant: id, part: what } = one
  const variant = variantIn(draft, id ?? null)
  const name = partWords(t, draft, id ?? null)
  const quoted = (text: string | null | undefined) => text || '–'
  // what stands in the file for it, as the page says it
  const inWords: Partial<Record<NonNullable<typeof what>, (text: string) => string>> = { when_none: (text) => t(`studio.tables.variants.choice.${text === 'refuse' ? 'refuse' : 'basis'}`), owner: (text) => ownerWords(t, text) }
  const said = (text: string | null | undefined): string => (!text ? '–' : ((what && inWords[what]?.(text)) ?? text.split('\n').join(', ')))
  const mine = what === 'by' ? draft.variants?.by : what === 'when_none' ? draft.variants?.whenNone : what === 'values' ? variant?.values.join('\n') : what !== undefined ? variant?.[what] : undefined
  const isWhole = what === undefined && column === null
  const words = what !== undefined ? t('studio.tables.variants.both.part', { what: t(`studio.tables.variants.both.what.${what}`, { variant: name }), mine: said(mine), theirs: said(theirs) })
    : isWhole ? t(theirs === null ? 'studio.tables.variants.both.theyTookOut' : 'studio.tables.variants.both.youTookOut', { what: row === null ? t('studio.tables.variants.both.what.whole', { variant: name }) : t('studio.tables.variants.both.what.row', { row, variant: name }) })
      : t('studio.tables.variants.both.cell', { variant: name, row: row === 'otherwise' ? t('studio.tables.row.otherwise') : (row ?? ''), column: columns[column!]?.title ?? t('studio.tables.column.note'), mine: quoted(acrossVariants(draft, row ?? '', column!).find(({ part }) => part === id)?.text), theirs: theirs === null ? t('studio.tables.variants.same') : quoted(theirs) })
  return (
    <li className={ITEM} data-both={`${id ?? ''}:${row ?? what ?? ''}:${column ?? ''}`}>
      <p id={wordsId} dir="auto">{words}</p>
      <span role="group" aria-labelledby={wordsId} className="flex flex-wrap gap-2">
        <SecondaryButton onClick={() => onTheirs(one)} data-take-theirs="">{t(isWhole ? 'studio.tables.both.takeOut' : 'studio.tables.both.takeTheirs')}</SecondaryButton>
        <SecondaryButton onClick={() => onMine(one)} data-keep-mine="">{t(isWhole ? 'studio.tables.both.keepRow' : 'studio.tables.both.keepMine')}</SecondaryButton>
      </span>
    </li>
  )
}
