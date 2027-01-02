import { fieldsOf, rowsOf } from '@nexgile/agent-spec/values'
import { useId } from 'react'
import { useMoreLines } from '@nexgile/ui/page-search'
import { One } from '../../inbox/pages/Values.tsx'
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { isEmpty, type Records, shortList } from './records.ts'
import { called } from './words.ts'

/** So many lines at first, and so many more with each click. */
const FIRST_LINES = 12
const MORE_LINES = 200
/** With more columns than these, or with a list in one, the values of an entry stand below each other where there is no room for them. */
const MOST_BESIDE = 5
/** Characters of one value: the whole of it stands in the record of the try. */
const MOST_SIGNS = 120
/** A word as long as this breaks anywhere, such as an address. Any other keeps its letters together, and a table that is wider than its box moves in there. */
const LONG_WORD = /\S{25}/
const roomOf = (value: unknown): string => (typeof value === 'string' && LONG_WORD.test(value) ? 'min-w-40 wrap-anywhere' : 'break-words')

/** The people of a group and the like: the first value is the name, and what else there is stands behind it. */
function ShortList({ list }: { list: readonly string[][] }) {
  return (
    <ul className="space-y-0.5">
      {list.map(([name = '–', ...more], index) => (
        <li key={index}>
          <bdi>{visible(name)}</bdi>
          {more.length > 0 && <bdi className="text-secondary"> {more.map(visible).join(', ')}</bdi>}
        </li>
      ))}
    </ul>
  )
}

/** Entries of an answer, one line for each. What all of them have in common stands once below. */
export function RecordTable({ records: { title, schema, entries, columns, same }, times }: { records: Records; times: Times }) {
  const { t } = useTexts()
  const id = useId()
  const [shown, setShown] = useMoreLines(FIRST_LINES)
  const fields = fieldsOf(schema)
  const lines = entries.length <= shown + 2 ? entries : entries.slice(0, shown)
  const left = entries.length - lines.length
  const cell = (entry: Records['entries'][number], name: string) => {
    const list = shortList(entry[name])
    if (list) return <ShortList list={list} />
    const [row] = rowsOf({ [name]: entry[name] ?? null }, fields).rows
    return row && <One row={row} times={times} most={MOST_SIGNS} />
  }
  const nameOf = (name: string): string => visible(rowsOf({ [name]: null }, fields).rows[0]?.name ?? name)
  // the head of a narrow column says it in short, where that is still a name of its own
  const short = new Map(columns.map((name) => [name, called(nameOf(name))]))
  const headOf = (name: string): string => ([...short.values()].filter((one) => one === short.get(name)).length === 1 ? short.get(name)! : nameOf(name))
  const isWide = columns.length > MOST_BESIDE || entries.some((entry) => columns.some((name) => Array.isArray(entry[name])))
  const named = title === null ? { 'aria-label': t('connections.try.list') } : { 'aria-labelledby': id }
  return (
    <div className="space-y-2">
      {title !== null && (
        <p id={id} className="break-words text-secondary">
          {visible(title)}
        </p>
      )}
      {isWide ? (
        <Table label={title === null ? t('connections.try.list') : visible(title)} columns={columns.map((name) => ({ id: name, name: nameOf(name) }))} look="many">
          {lines.map((entry, index) => (
            <Row key={index}>
              <RowName className="font-medium">{cell(entry, columns[0]!)}</RowName>
              {columns.slice(1).map((name) => (
                <Cell key={name} of={name}>
                  {isEmpty(entry[name]) ? null : cell(entry, name)}
                </Cell>
              ))}
            </Row>
          ))}
        </Table>
      ) : (
        <div className="overflow-x-auto" tabIndex={0} role="group" {...named}>
          <table {...named} className="w-full border-collapse">
            <thead>
              <tr className="text-secondary">
                {columns.map((name) => (
                  <th key={name} scope="col" className="border-0 py-1 pe-2 text-start align-bottom font-normal">
                    {headOf(name)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lines.map((entry, index) => (
                <tr key={index} className="border-t border-subtle hover:bg-transparent">
                  {columns.map((name, at) => at === 0 ? (
                    <th key={name} scope="row" className={`border-0 py-1.5 pe-2 text-start align-top font-normal ${roomOf(entry[name])}`}>
                      {cell(entry, name)}
                    </th>
                  ) : (
                    <td key={name} className={`border-0 py-1.5 pe-2 align-top ${roomOf(entry[name])}`}>
                      {cell(entry, name)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {left > 0 && <Button onClick={() => setShown(shown + MORE_LINES)}>{t('inbox.values.more', { count: left })}</Button>}
      {same.length > 0 && (
        <p className="break-words text-secondary">
          {t('connections.try.same')}
          {same.map((name) => (
            <span key={name} className="block">
              {nameOf(name)}: {cell(entries[0]!, name)}
            </span>
          ))}
        </p>
      )}
    </div>
  )
}
