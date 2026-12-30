/** Two versions of a sheet beside each other: which lines of a text, cells of a table and parts of the look are others. */
import { differencesOf, isAmountColumn, isSame, type LineOfTable, type SheetContent, type TableDifference, type TextPart } from '@nexgile/agent-spec/sheets'
import { useMemo } from 'react'
import { cellText } from '@nexgile/ui/figures'
import { headed, nameOf, type SheetSentence, type SheetWords } from './words.ts'

export function Compared({ before, after, words }: { before: SheetContent; after: SheetContent; words: SheetWords }) {
  const differences = useMemo(() => differencesOf(before, after), [before, after])
  const { isOther, text, table, look } = differences
  if (isSame(differences)) return <p className="text-label text-secondary" data-sheet-compared="same">{words.say('same')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-3 text-label" data-sheet-compared="other">
      {isOther && <p className="text-secondary">{words.say('other')}</p>}
      {look.length > 0 && <ul role="list" className="list-disc ps-4">{look.map((name) => <li key={name}>{words.say(`look.${name}` as SheetSentence)}</li>)}</ul>}
      {table && <TableOf table={table} words={words} />}
      {text && (
        <div className="flex min-w-0 flex-col gap-1">
          {text.parts.map((part, at) => <PartOf key={at} part={part} words={words} />)}
          {text.more > 0 && <p className="text-secondary">{words.say('more', { count: text.more })}</p>}
        </div>
      )}
    </div>
  )
}

const WENT = 'bg-[var(--diff-del)]'
const CAME = 'bg-[var(--diff-add)]'

function PartOf({ part, words }: { part: TextPart; words: SheetWords }) {
  if (part.kind === 'left_out') return <p className="text-secondary">{words.say('leftOut', { count: part.count })}</p>
  if (part.kind === 'same') return <p dir="auto" className="break-words whitespace-pre-wrap">{part.lines.map(words.text).join('\n')}</p>
  return (
    <div className="min-w-0 border-s-4 border-accent ps-3">
      {part.before.length > 0 && <p dir="auto" className="break-words whitespace-pre-wrap"><del className={`${WENT} decoration-[var(--border-control)]`}><span className="sr-only">{words.say('went')} </span>{part.before.map(words.text).join('\n')}</del></p>}
      {part.after.length > 0 && <p dir="auto" className="break-words whitespace-pre-wrap"><ins className={`${CAME} font-medium no-underline`}><span className="sr-only">{words.say('came')} </span>{part.after.map(words.text).join('\n')}</ins></p>}
      {part.leftOut > 0 && <p className="text-secondary">{words.say('leftOut', { count: part.leftOut })}</p>}
    </div>
  )
}

function TableOf({ table: { columns, newColumns, goneColumns, lines, more }, words }: { table: TableDifference; words: SheetWords }) {
  const named = (names: readonly string[]): string => new Intl.ListFormat(words.language, { type: 'conjunction' }).format(names.map((name) => nameOf(name, words)))
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {newColumns.length > 0 && <p>{words.say('newColumns', { columns: named(newColumns) })}</p>}
      {goneColumns.length > 0 && <p>{words.say('goneColumns', { columns: named(goneColumns) })}</p>}
      {lines.length > 0 && (
        <div tabIndex={0} role="group" aria-label={words.say('table')} className="max-h-[60dvh] min-w-0 overflow-auto rounded-md border border-border print:max-h-none">
          <table className="w-full border-collapse">
            <thead className="sticky top-0 bg-sunken"><tr><td className="border-b border-border" />{columns.map((column) => <th key={column.title} scope="col" dir="auto" className={`border-b border-border px-3 py-1.5 font-medium text-secondary ${isAmountColumn(column) ? 'text-end' : 'text-start'}`}>{headed(column, words)}</th>)}</tr></thead>
            <tbody>{lines.map((line, at) => <Line key={at} line={line} columns={columns} words={words} />)}</tbody>
          </table>
        </div>
      )}
      {more > 0 && <p className="text-secondary">{words.say('more', { count: more })}</p>}
    </div>
  )
}

const SIGN = { new: '+', gone: '\u2212', changed: '~' } as const
function Line({ line, columns, words }: { line: LineOfTable; columns: TableDifference['columns']; words: SheetWords }) {
  return (
    <tr className={line.kind === 'new' ? CAME : line.kind === 'gone' ? WENT : ''}>
      <td className="border-b border-border ps-2 text-secondary"><span aria-hidden="true">{SIGN[line.kind]}</span>{line.kind !== 'changed' && <span className="sr-only">{words.say(line.kind === 'new' ? 'came' : 'went')}</span>}</td>
      {columns.map((column, at) => {
        const was = line.kind === 'changed' ? line.before[at] : null
        return (
          <td key={column.title} dir="auto" className={`border-b border-border px-3 py-1.5 align-top ${isAmountColumn(column) ? 'text-end tabular-nums' : 'text-start'}`}>
            {was ? <><del className={WENT}><span className="sr-only">{words.say('went')} </span>{cellText(was.was, column, words)}</del> <ins className={`${CAME} font-medium no-underline`}><span className="sr-only">{words.say('came')} </span>{cellText(line.row[at]!, column, words)}</ins></> : cellText(line.row[at]!, column, words)}
          </td>
        )
      })}
    </tr>
  )
}
