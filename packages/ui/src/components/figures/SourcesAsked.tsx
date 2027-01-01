/**
 * The sources of an answer, one line for each of them, and the line where their rows were put together (docs/agents/questions-across.md). A table where there is room for it, and lines
 * under each other in a narrow card. No row of a source is here, only how many there were. Its words come from the page around it.
 */
import { Fragment, useId, useState } from 'react'
import { sizeText } from './answer'
import { QueryThatRan } from './TableAnswer'

/** What one source had to do with an answer. What is null, nobody knows yet, or the source was not asked at all (`times` is 0). */
export interface SourceOfAnswer {
  part: string
  connection: { title: string }
  title: string
  sql: string | null
  values: readonly string[] | null
  rows: number | null
  /** What it read for them. Null also for a system that does not say it. */
  readBytes: number | null
  times: number | null
  keys: { count: number; from: string } | null
  ms: number | null
  /** What a page knows beside that, behind what it was asked for: `only the rows that Jonas Weber may see`. Already in the words of the page. */
  more?: readonly string[]
}
export interface SourcesWords {
  /** As the language is called in HTML. */
  language: string
  /** The heads of the columns. */
  source: string
  askedFor: string
  rows: string
  /** Behind a number where there is no head: `rows` */
  rowsOf(count: number): string
  read: string
  time: string
  /** The button that opens what a source was asked, and whose it is for somebody who cannot see where it stands. */
  statement: string
  statementOf(source: string): string
  values: string
  /** The last line: `Here`, and `put together, then forgotten`. */
  here: string
  together: string
  /** A text from outside, with every sign that nobody can see shown. */
  text(text: string): string
  /** `Invoices, only for 200 keys of Support` */
  ofKeys(title: string, count: number, from: string): string
  /** `Invoices: not asked, because Support has nothing that belongs to them` */
  notAsked(title: string, from: string): string
  /** `0.3 s` */
  length(ms: number): string
}
export interface SourcesAskedProps {
  /** What the table is about, for somebody who cannot see where it stands. */
  label: string
  sources: readonly SourceOfAnswer[]
  /** How long it took to put them together. Null: there is no answer, or not yet. */
  together: { ms: number } | null
  /** Of the answer. */
  count: number | null
  /** With a number before each line, for a page that names them by it. */
  isNumbered?: boolean
  words: SourcesWords
}

// under each other in a narrow card: the name, what it was asked for, and the amounts behind it in one line
const ROW = 'flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-border py-2 last:border-b-0 @[36rem]/sources:table-row'
// the line stands under the row: a page may have one under every cell of its tables, and a space around it
const CELL = 'border-0 p-0 text-start @[36rem]/sources:py-2 @[36rem]/sources:pe-4 @[36rem]/sources:align-baseline last:pe-0'
const AMOUNT = `${CELL} whitespace-nowrap tabular-nums text-secondary @[36rem]/sources:text-end @[36rem]/sources:text-inherit`
const HEAD = `${CELL} text-label-sm font-normal text-secondary`
const BUTTON = 'min-h-6 cursor-pointer rounded-md border border-border px-2 py-0.5 text-label-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] pointer-coarse:min-h-11'

export function SourcesAsked({ label, sources, together, count, isNumbered = false, words }: SourcesAskedProps) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const id = useId()
  const number = new Intl.NumberFormat(words.language)
  const nameOf = (part: string): string => words.text(sources.find((one) => one.part === part)?.connection.title ?? part)
  const itself = ({ title, times, keys }: SourceOfAnswer): string => {
    if (!keys) return words.text(title)
    return times === 0 ? words.notAsked(words.text(title), nameOf(keys.from)) : words.ofKeys(words.text(title), keys.count, nameOf(keys.from))
  }
  const askedFor = (one: SourceOfAnswer): string => [itself(one), ...(one.more ?? [])].join(', ')
  // the row has one already, and its place in the table says the same
  const numbered = (at: number) => isNumbered && <td role="cell" aria-hidden="true" className={`${CELL} w-4 tabular-nums text-secondary @[36rem]/sources:w-8`}>{number.format(at)}</td>
  const turn = (part: string): void => setOpen((before) => new Set(before.has(part) ? [...before].filter((one) => one !== part) : [...before, part]))
  const amounts = (rows: number | null, readBytes: number | null, ms: number | null) => (
    <>
      <td role="cell" className={AMOUNT} data-source-rows="">{rows !== null && <>{number.format(rows)}<span className="@[36rem]/sources:hidden"> {words.rowsOf(rows)}</span></>}</td>
      <td role="cell" className={AMOUNT}>{readBytes !== null && sizeText(readBytes, words.language)}</td>
      <td role="cell" className={AMOUNT}>{ms !== null && words.length(ms)}</td>
    </>
  )
  // the roles are said, because a table that is laid out in another way is none any more for some browsers
  return (
    <div className="@container/sources min-w-0" data-sources-asked="">
      <table role="table" aria-label={label} className="block w-full text-label @[36rem]/sources:table">
        <thead role="rowgroup" className="sr-only @[36rem]/sources:not-sr-only @[36rem]/sources:table-header-group">
          <tr role="row" className="border-b border-border">
            {isNumbered && <td role="cell" aria-hidden="true" className={HEAD} />}
            <th role="columnheader" scope="col" className={HEAD}>{words.source}</th>
            <th role="columnheader" scope="col" className={HEAD}>{words.askedFor}</th>
            {[words.rows, words.read, words.time].map((head) => <th key={head} role="columnheader" scope="col" className={`${HEAD} @[36rem]/sources:text-end`}>{head}</th>)}
            <th role="columnheader" scope="col" className={HEAD}><span className="sr-only">{words.statement}</span></th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="block @[36rem]/sources:table-row-group">
          {sources.map((one, at) => {
            const { part, connection, sql, values, rows, readBytes, times, ms } = one
            const [isOpen, name, place, wasAsked] = [open.has(part), words.text(connection.title), `${id}-${part}`, times !== 0]
            return (
              <Fragment key={part}>
                <tr role="row" className={ROW} data-source={part}>
                  {numbered(at + 1)}
                  <td role="cell" dir="auto" className={`${CELL} min-w-0 font-medium wrap-anywhere @[36rem]/sources:min-w-28`}>{name}</td>
                  <td role="cell" dir="auto" className={`${CELL} min-w-0 grow basis-40 wrap-anywhere @[36rem]/sources:w-full`}>{askedFor(one)}</td>
                  {amounts(wasAsked ? rows : null, wasAsked ? readBytes : null, wasAsked ? ms : null)}
                  <td role="cell" className={`${CELL} ms-auto`}>
                    {sql !== null && <button type="button" aria-expanded={isOpen} aria-controls={place} aria-label={words.statementOf(name)} onClick={() => turn(part)} className={BUTTON} data-source-statement="">{words.statement}</button>}
                  </td>
                </tr>
                {sql !== null && isOpen && (
                  <tr role="row" id={place} className={ROW} data-source-sql={part}>
                    <td role="cell" colSpan={isNumbered ? 7 : 6} className="w-full min-w-0 border-0 p-0 @[36rem]/sources:max-w-0 @[36rem]/sources:py-2">
                      <QueryThatRan sql={words.text(sql)} values={(values ?? []).map(words.text)} valuesLabel={words.values} />
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
          {together && (
            <tr role="row" className={ROW} data-source="here">
              {numbered(sources.length + 1)}
              <td role="cell" className={`${CELL} font-medium`}>{words.here}</td>
              <td role="cell" className={`${CELL} min-w-0 grow basis-40`}>{words.together}</td>
              {amounts(count, null, together.ms)}
              <td role="cell" className={CELL} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
