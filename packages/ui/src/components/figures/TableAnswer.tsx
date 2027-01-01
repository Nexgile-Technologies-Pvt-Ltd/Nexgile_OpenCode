/** The answer to a question about tables: a chart where one says something, the table, both to take along, and how it was asked. Its words come from the page around it. */
import { type ReactNode, useId, useMemo, useState } from 'react'
import { type AnswerColumn, cellText, chartFor, csvOf, type FileSeparator, headOf, isAmount, isOfTime, type TableAnswer, titleOf } from './answer'
import { AnswerFigure, FigureLegend, type FigureWords } from './AnswerFigure'

export interface AnswerWords extends FigureWords {
  /** The names of the two buttons of which one is there. */
  table: string
  chart: string
  csv: string
  /** `Net amount in EUR` */
  unit(title: string, unit: string): string
  /** `The first 20 of 45 lines` */
  firstOf(shown: number, all: number): string
  all(count: number): string
  /** The answer is only a part. */
  more(count: number): string
  noLine: string
}
export interface TableAnswerProps {
  answer: TableAnswer
  words: AnswerWords
  /** Of the file, without its end. */
  fileName: string
  /** What the spreadsheet of this person takes. */
  separator: FileSeparator
  /** What the page says above it, such as the sentence of the agent. */
  children?: ReactNode
}

const FIRST = 50
/** A number of an order or an article stays in one piece. */
const SHORT = 24
const LINK = 'min-h-6 cursor-pointer rounded-sm font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] pointer-coarse:min-h-11'

export function TableAnswerCard({ answer, words, fileName, separator, children }: TableAnswerProps) {
  const chart = useMemo(() => chartFor(answer, words), [answer, words])
  const [isTable, setTable] = useState(false)
  const id = useId()
  const isFigure = chart !== null && !isTable
  const about = [
    answer.more ? words.more(answer.rows.length) : null,
    isFigure ? unitOf(chart.column, words) : null,
    isFigure && chart.leftOut > 0 ? words.firstOf(chart.labels.length, answer.rows.length) : null,
  ].filter((one) => one !== null).join(' · ')
  return (
    <div className="flex min-w-0 flex-col gap-3" data-table-answer={isFigure ? 'figure' : 'table'}>
      {children}
      <div id={id} className="min-w-0">{isFigure ? <AnswerFigure chart={chart} words={words} /> : <AnswerTable answer={answer} words={words} />}</div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-label-sm">
        {isFigure && <FigureLegend lines={chart.lines} />}
        <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-x-4 gap-y-1">
          {about !== '' && <p dir="auto" className="min-w-0 text-secondary wrap-anywhere">{about}</p>}
          {chart && <button type="button" aria-controls={id} onClick={() => setTable(!isTable)} className={LINK} data-answer-as={isTable ? 'figure' : 'table'}>{isTable ? words.chart : words.table}</button>}
          {answer.rows.length > 0 && <button type="button" onClick={() => save(`${fileName}.csv`, csvOf(answer, separator))} className={LINK} data-answer-csv="">{words.csv}</button>}
        </div>
      </div>
    </div>
  )
}

function AnswerTable({ answer: { columns, rows }, words }: Pick<TableAnswerProps, 'answer' | 'words'>) {
  const [isWhole, setWhole] = useState(false)
  if (rows.length === 0) return <p className="text-secondary">{words.noLine}</p>
  if (rows.length === 1 && columns.length === 1) return <p className="min-w-0 wrap-anywhere" data-answer-one=""><span dir="auto" className="block text-label text-secondary">{words.text(headOf(columns[0]!))}</span> <span dir="auto" className="text-title font-semibold tabular-nums">{cellText(rows[0]![0]!, columns[0]!, words)}</span></p>
  const shown = isWhole ? rows : rows.slice(0, FIRST)
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <div tabIndex={0} role="group" aria-label={words.table} className="max-h-96 max-w-full min-w-[min(16rem,100%)] overflow-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">
        <table className="w-full border-collapse text-label">
          <thead className="sticky top-0 bg-sunken">
            <tr>{columns.map((column, at) => <th key={at} scope="col" dir="auto" className={`border-b border-border px-3 py-1.5 font-medium text-secondary ${side(column)}`}>{words.text(headOf(column))}</th>)}</tr>
          </thead>
          <tbody>
            {shown.map((row, line) => (
              <tr key={line} className="border-b border-border last:border-b-0">
                {row.map((cell, at) => {
                  const text = cellText(cell, columns[at]!, words)
                  return <td key={at} dir="auto" className={`px-3 py-1.5 align-top ${side(columns[at]!)} ${cell === null ? 'text-secondary' : ''}`}><div className={`max-w-80 ${text.length > SHORT || /\s/.test(text) ? 'wrap-break-word' : 'whitespace-nowrap'}`}>{text}</div></td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!isWhole && rows.length > FIRST && <button type="button" onClick={() => setWhole(true)} className={`text-label-sm ${LINK}`} data-answer-all="">{words.all(rows.length)}</button>}
    </div>
  )
}
const unitOf = ({ title, unit }: AnswerColumn, words: AnswerWords): string => (unit === undefined ? words.text(titleOf({ title })) : words.unit(words.text(titleOf({ title })), words.text(unit)))
const side = (column: AnswerColumn): string => (isAmount(column) ? 'text-end tabular-nums whitespace-nowrap' : isOfTime(column) ? 'text-start whitespace-nowrap' : 'text-start')

function save(name: string, text: string): void {
  const address = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = Object.assign(document.createElement('a'), { href: address, download: name })
  document.body.append(link)
  link.click()
  link.remove()
  // a browser begins to read it only after this turn
  setTimeout(() => URL.revokeObjectURL(address), 60_000)
}

export interface HowItWasAskedProps {
  title: string
  /** `0.4 s · 24 rows · 1.1 MB read of at most 500 MB` */
  about: string
  /** Of a question to documents: what each step did, in sentences, and all of them in one short line such as `$match  $group sku  $limit 3`. */
  way?: string | undefined
  brief?: string | undefined
  /** The query that ran, with a sign such as `$1` in the place of each value. */
  sql: string
  values: readonly string[]
  valuesLabel: string
  /** Of a question over several sources: each of them with its own query (`SourcesAsked`), in the place of the one query. */
  sources?: ReactNode
  /** What each number with one meaning is that the query uses: in words, and as it is worked out. */
  numbers?: ReadonlyArray<{ title: string; about: string | null; formula: string | null }>
  /** What a program has told the agent about the lines, in English as everything that an agent hears. */
  facts: readonly string[]
  factsLabel: string
  /** Who wrote it, what it is about, whose rows it read. */
  children: ReactNode
  isOpen?: boolean
}

export function HowItWasAsked({ title, about, way, brief, sql, values, valuesLabel, sources, numbers = [], facts, factsLabel, children, isOpen = false }: HowItWasAskedProps) {
  return (
    <details open={isOpen} className="min-w-0 rounded-md bg-sunken px-3 py-2" data-how-asked="">
      <summary className="min-h-6 cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] pointer-coarse:min-h-11">
        {/* beside the sign that opens it. In a narrow card the words about it have a line of their own */}
        <span className="inline-flex w-[calc(100%-1.25rem)] flex-wrap items-baseline justify-between gap-x-3 align-top">
          <span className="font-medium">{title}</span> <span className="text-label-sm text-secondary" data-how-about="">{about}</span>
        </span>
      </summary>
      <div className="mt-2 flex min-w-0 flex-col gap-2">
        {way !== undefined && <p dir="auto" className="wrap-anywhere" data-how-way="">{way}</p>}
        {brief !== undefined && <p dir="ltr" className="text-start font-mono text-mono-ui whitespace-pre-wrap [font-variant-ligatures:none] wrap-anywhere" data-how-brief="">{brief}</p>}
        {sources ?? <QueryThatRan sql={sql} values={values} valuesLabel={valuesLabel} />}
        {children}
        {numbers.length > 0 && (
          <ul role="list" className="list-disc ps-4 text-label-sm text-secondary" data-how-numbers="">
            {numbers.map(({ title, about, formula }, at) => <li key={at} dir="auto" className="wrap-anywhere"><span className="font-medium text-primary">{title}</span>{about !== null && <> {about}</>}{formula !== null && <> {formula}</>}</li>)}
          </ul>
        )}
        {facts.length > 0 && (
          <div className="text-label-sm">
            <p className="font-medium">{factsLabel}</p>
            <ul role="list" lang="en" className="list-disc ps-4 text-secondary">{facts.map((fact, at) => <li key={at} dir="auto" className="wrap-anywhere">{fact}</li>)}</ul>
          </div>
        )}
      </div>
    </details>
  )
}

/** A query as the database got it, with the values beside it. */
export function QueryThatRan({ sql, values, valuesLabel }: Pick<HowItWasAskedProps, 'sql' | 'values' | 'valuesLabel'>) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <pre tabIndex={0} dir="ltr" className="max-h-72 overflow-auto rounded-md border border-border bg-paper p-2 text-start font-mono text-mono-ui whitespace-pre-wrap [font-variant-ligatures:none] wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]" data-how-sql="">{sql}</pre>
      {values.length > 0 && (
        <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-how-values="">{valuesLabel} {values.map((value, at) => <span key={at}>{at > 0 && ', '}<code className="font-mono text-mono-ui">{value}</code></span>)}</p>
      )}
    </div>
  )
}
