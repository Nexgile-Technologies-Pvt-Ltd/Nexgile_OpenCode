import { fieldsOf, rowsOf } from '@nexgile/agent-spec/values'
import { useId, useState } from 'react'
import { One } from '../../inbox/pages/Values.tsx'
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import type { Records } from './records.ts'
import { called } from './words.ts'

/** So many lines at first, and so many more with each click. */
const FIRST_LINES = 12
const MORE_LINES = 200
/** Characters of one value: the whole of it stands in the record of the try. */
const MOST_SIGNS = 120
/** A word as long as this breaks anywhere, such as an address. Any other keeps its letters together, and a table that is wider than its box moves in there. */
const LONG_WORD = /\S{25}/
const roomOf = (value: unknown): string => (typeof value === 'string' && LONG_WORD.test(value) ? 'min-w-40 wrap-anywhere' : 'break-words')

/** Entries of an answer, one line for each. What all of them have in common stands once below. */
export function RecordTable({ records: { title, schema, entries, columns, same }, times }: { records: Records; times: Times }) {
  const { t } = useTexts()
  const id = useId()
  const [shown, setShown] = useState(FIRST_LINES)
  const fields = fieldsOf(schema)
  const lines = entries.length <= shown + 2 ? entries : entries.slice(0, shown)
  const left = entries.length - lines.length
  const cell = (entry: Records['entries'][number], name: string) => {
    const [row] = rowsOf({ [name]: entry[name] ?? null }, fields).rows
    return row && <One row={row} times={times} most={MOST_SIGNS} />
  }
  const nameOf = (name: string): string => visible(rowsOf({ [name]: null }, fields).rows[0]?.name ?? name)
  // the head of a narrow column says it in short, where that is still a name of its own
  const short = new Map(columns.map((name) => [name, called(nameOf(name))]))
  const headOf = (name: string): string => ([...short.values()].filter((one) => one === short.get(name)).length === 1 ? short.get(name)! : nameOf(name))
  const named = title === null ? { 'aria-label': t('connections.try.list') } : { 'aria-labelledby': id }
  return (
    <div className="space-y-2">
      {title !== null && (
        <p id={id} className="break-words text-secondary">
          {visible(title)}
        </p>
      )}
      <div className="overflow-x-auto" tabIndex={0} role="region" {...named}>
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
