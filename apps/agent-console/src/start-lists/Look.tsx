/** The third part of `starts/<start>/table`: what would begin, which lines do not fit and why, and what runs of this workflow have cost. */
import type { FormField } from '@nexgile/agent-spec/answers'
import { useMoreLines } from '@nexgile/ui/page-search'
import { useId, useState } from 'react'
import { useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { CARD } from '../ui/card.ts'
import { dollarsIn } from '../ui/dollars.ts'
import { FIELD } from '../ui/field.ts'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { beginsOf, type Checked, type Line, type Taken, textOf } from './table.ts'
import { problemText, valueText } from './reasons.ts'
import { numberIn } from './words.ts'

/** So many lines stand there before somebody wants more of them. */
const SHOWN = 20
/** So many groups of lines with one case are named. */
const NAMED = 10

export interface LookProps {
  checked: Checked
  columns: readonly string[]
  lines: readonly Line[]
  taken: Taken
  /** The fields of the form, by their ids. */
  fields: ReadonlyMap<string, FormField>
  isOff: boolean
  nameOf(field: string): string
  onRepair(line: number, column: number, text: string): void
}

export function Look({ checked, columns, lines, taken, fields, isOff, nameOf, onRepair }: LookProps) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const [shown, setShown] = useMoreLines(SHOWN)
  const { fits, wrong, twice, there, first, cost } = checked
  const number = (of: number): string => numberIn(texts, of)
  const byLine = new Map(lines.map((one) => [one.line, one]))
  const list = (all: readonly number[]): string => new Intl.ListFormat(language).format(all.map(number))
  const begins = beginsOf(checked)
  const columnOf = (field: string): number => {
    const from = taken[field]
    return typeof from === 'object' ? columns.indexOf(from.column) : -1
  }
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-4 text-label`}>
      <h2 id={id} className="text-label-lg font-semibold">{t('lists.look')}</h2>
      <ul data-look className="space-y-1">
        <li data-look-of="fits"><strong className="font-semibold tabular-nums">{number(begins)}</strong> {t('lists.look.fits', { count: begins })}</li>
        {wrong.length > 0 && <li data-look-of="wrong"><strong className="font-semibold tabular-nums">{number(wrong.length)}</strong> {t('lists.look.wrong', { count: wrong.length })}</li>}
        {there.length > 0 && <li data-look-of="there" className="wrap-anywhere"><strong className="font-semibold tabular-nums">{number(there.length)}</strong> {t('lists.look.there', { count: there.length })}{there.length <= NAMED && ` ${t('lists.look.lines', { count: there.length, lines: list(there) })}`}</li>}
        {twice.length > 0 && (
          <li data-look-of="twice">
            {t('lists.look.twice', { count: twice.length, cases: number(twice.length) })}
            <ul className="mt-1 list-disc space-y-0.5 ps-5">
              {twice.slice(0, NAMED).map((group) => <li key={group[0]} className="wrap-anywhere">{t('lists.look.twice.lines', { lines: list(group.slice(0, NAMED)) })}{group.length > NAMED && ` ${t('lists.look.more', { count: group.length - NAMED })}`}</li>)}
              {twice.length > NAMED && <li>{t('lists.look.more', { count: twice.length - NAMED })}</li>}
            </ul>
          </li>
        )}
      </ul>
      {cost && (
        <p data-cost>
          {t('lists.look.cost', { count: cost.runs, runs: number(cost.runs), half: dollarsIn(language, cost.halfUsd), highest: dollarsIn(language, cost.highestUsd) })}
          {begins > 1 && Number(cost.halfUsd) > 0 && ` ${t('lists.look.cost.all', { count: begins, runs: number(begins), sum: dollarsIn(language, String(Number(cost.halfUsd) * begins)) })}`}
        </p>
      )}
      {wrong.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-semibold">{t('lists.wrong')}</h3>
          <p className="text-secondary">{t('lists.wrong.what')}</p>
          <Table label={t('lists.wrong')} isInCard look="few" columns={[{ id: 'line', name: t('lists.line'), className: 'w-20' }, { id: 'field', name: t('lists.fields.field'), className: 'w-1/4' }, { id: 'stands', name: t('lists.wrong.stands'), className: 'w-1/3' }, { id: 'why', name: t('lists.wrong.why') }]}>
            {wrong.slice(0, shown).flatMap(({ line, problems }) => problems.map(({ field, code }, at) => {
              const column = columnOf(field)
              const text = textOf(byLine.get(line)?.cells[column])
              return (
                <Row key={`${line}-${field}`} data-wrong={`${line}:${field}`}>
                  <RowName className="tabular-nums">{at === 0 ? <><span className="@xl:sr-only">{t('lists.line')} </span>{number(line)}</> : <span className="sr-only">{number(line)}</span>}</RowName>
                  <Cell of="field">{field === '' ? null : visible(nameOf(field))}</Cell>
                  <Cell of="stands">{column < 0 ? null : <Repair key={text} text={text} label={t('lists.wrong.repair', { line: number(line), field: visible(nameOf(field)) })} isOff={isOff} onDone={(now) => onRepair(line, column, now)} />}</Cell>
                  <Cell of="why">{problemText(texts, code, fields.get(field))}</Cell>
                </Row>
              )
            }))}
          </Table>
          {wrong.length > shown && <Button onClick={() => setShown(shown + 5 * SHOWN)}>{t('lists.wrong.more', { count: wrong.length - shown })}</Button>}
        </div>
      )}
      {first.length > 0 && <First first={first} fields={fields} nameOf={nameOf} />}
      {fits === 0 && checked.problems.length === 0 && <Notice kind="bad">{t('lists.error.nothing')}</Notice>}
    </section>
  )
}

/** It is taken when somebody leaves it or presses Enter: with each letter the whole table would be looked at again. */
function Repair({ text, label, isOff, onDone }: { text: string; label: string; isOff: boolean; onDone(text: string): void }) {
  const [now, setNow] = useState(text)
  const done = (): void => void (now !== text && onDone(now))
  return (
    <input
      aria-label={label} className={FIELD} value={now} disabled={isOff} autoComplete="off" enterKeyHint="done" onChange={({ target }) => setNow(target.value)} onBlur={done}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        done()
      }}
    />
  )
}

/** What the first runs would get, field by field: whoever reads it sees whether a day is a day and whether the cents stand where they belong. */
function First({ first, fields, nameOf }: Pick<LookProps, 'fields' | 'nameOf'> & { first: Checked['first'] }) {
  const texts = useTexts()
  const { t } = texts
  const shown = first.slice(0, 3)
  const ids = [...fields.keys()].filter((id) => shown.some(({ input }) => isPlain(at(input, id))))
  return (
    <div className="space-y-2">
      <h3 className="font-semibold">{t('lists.first')}</h3>
      <div className="overflow-x-auto rounded-lg border" tabIndex={0} role="group" aria-label={t('lists.first')}>
        <table className="min-w-full border-collapse text-start" data-first>
          <thead>
            <tr className="text-secondary">
              <th scope="col" className="px-3 py-2 text-start font-normal">{t('lists.line')}</th>
              {ids.map((id) => <th key={id} scope="col" className="px-3 py-2 text-start font-normal whitespace-nowrap">{visible(nameOf(id))}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map(({ line, input }) => (
              <tr key={line} className="border-t border-subtle align-top">
                <th scope="row" className="px-3 py-2 text-start font-normal tabular-nums">{numberIn(texts, line)}</th>
                {ids.map((id) => <td key={id} className="max-w-80 truncate px-3 py-2"><bdi>{valueText(texts, at(input, id), fields.get(id))}</bdi></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
const at = (input: unknown, id: string): unknown => id.split('.').reduce<unknown>((of, name) => (typeof of === 'object' && of !== null && Object.hasOwn(of, name) ? (of as Record<string, unknown>)[name] : undefined), input)
const isPlain = (value: unknown): boolean => value !== undefined && value !== null && (typeof value !== 'object' || Array.isArray(value))
