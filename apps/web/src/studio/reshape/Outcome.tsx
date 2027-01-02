/** What comes out of a step that reshapes data (FLW-3), with the values of the last try: the first items of a list as a table, and how many there are. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ResultNow } from '@nexgile/agent-spec/forms'
import type { ExprType, Json } from '@nexgile/agent-spec/expr'
import { FOCUS_INSIDE } from '../changes/parts'
import { valueWords } from '../tests/values'
import { amountWords } from '../words'
import { shortText } from '../../short-text'

/** More of them would not be read here: the page of the next try has all. */
const [MOST_ITEMS, MOST_COLUMNS] = [5, 24]
const LONGEST = 300
/** Signs of a cell that stand in one line. A longer text gets several. */
const ONE_LINE = 40

type Item = Readonly<Record<string, Json>>
const isItem = (value: Json | undefined): value is Item => typeof value === 'object' && value !== null && !Array.isArray(value)
const short = (text: string): string => shortText(text, LONGEST)

/** The names of the columns: first those of the shape, then what else the items have. `first`: the one that it is about, which would stand out of sight at the end. */
export function columnsOf(type: ExprType | null, items: readonly Item[], first?: string): string[] {
  const known = type?.kind === 'list' && type.of.kind === 'object' ? Object.keys(type.of.fields) : []
  const there = new Set(items.flatMap((item) => Object.keys(item)))
  const all = [...known.filter((name) => there.has(name)), ...[...there].filter((name) => !known.includes(name))]
  return first !== undefined && there.has(first) ? [first, ...all.filter((name) => name !== first)] : all
}

const WORDS: Partial<Record<ExprType['kind'], string>> = { decimal: 'decimal', date: 'date', time: 'date-time' }
function useCell() {
  const { t } = useTranslation()
  return (value: Json | undefined, type: ExprType | undefined, beside: Item = {}): string => {
    if (type?.kind === 'money' && typeof value === 'string') {
      const currency = type.currency ?? beside[type.currencyField ?? 'currency']
      return typeof currency === 'string' ? amountWords(value, currency) : valueWords(t, value, 'decimal')
    }
    return short(valueWords(t, value, type && WORDS[type.kind]))
  }
}

export function Outcome({ name, now, first }: { name: string; now: ResultNow; first?: string }) {
  const { t } = useTranslation()
  const cell = useCell()
  const { outcome, type } = now
  if (outcome === null) return null
  if (!outcome.ok) return <p dir="auto" className="text-label-sm text-destructive wrap-anywhere" data-outcome="failed">{outcome.message}</p>
  const { value } = outcome
  if (value === undefined) return <p className="text-label-sm text-secondary" data-outcome="nothing">{t('studio.reshape.outcome.leftOut')}</p>
  if (!Array.isArray(value)) {
    const lines = isItem(value) ? Object.entries(value).map(([field, one]) => [field, cell(one, type?.kind === 'object' ? type.fields[field]?.type : undefined, value)] as const) : null
    return lines && lines.length > 0
      ? <dl className={`${BOX} grid grid-cols-[minmax(min(7rem,45%),1fr)_minmax(0,2fr)] gap-x-3 gap-y-1 p-2`} data-outcome="group">{lines.map(([field, words]) => <div key={field} className="contents"><dt dir="auto" className="text-secondary wrap-anywhere">{field}</dt><dd dir="auto" className="whitespace-pre-wrap wrap-anywhere">{words}</dd></div>)}</dl>
      : <p dir="auto" className={`${BOX} p-2 whitespace-pre-wrap wrap-anywhere`} data-outcome="value">{cell(value, type ?? undefined)}</p>
  }
  const count = <p className="text-label-sm text-secondary" data-outcome-count={value.length}>{value.length > MOST_ITEMS ? t('studio.reshape.outcome.firstOf', { shown: MOST_ITEMS, count: value.length }) : t('studio.reshape.outcome.count', { count: value.length })}</p>
  if (value.length === 0) return <div data-outcome="empty">{count}</div>
  const items = value.slice(0, MOST_ITEMS)
  const of = type?.kind === 'list' ? type.of : undefined
  const isTable = items.every(isItem)
  const columns = isTable ? columnsOf(type, items as Item[], first) : []
  const heads: ReactNode[] = columns.slice(0, MOST_COLUMNS).map((column) => <th key={column} scope="col" dir="auto" className="border-b border-border px-2 py-1 text-start font-medium whitespace-nowrap text-secondary">{column}</th>)
  return (
    <div className="flex min-w-0 flex-col gap-1" data-outcome="list">
      {/* A wide table scrolls in itself, and with the keyboard too */}
      <div role="group" tabIndex={0} aria-label={t('studio.reshape.outcome.of', { name })} className={`${BOX} max-h-64 overflow-auto ${FOCUS_INSIDE}`}>
        {isTable
          ? (
              <table className="w-full border-collapse text-start">
                <thead><tr>{heads}</tr></thead>
                <tbody>
                  {(items as Item[]).map((item, index) => (
                    <tr key={index}>
                      {columns.slice(0, MOST_COLUMNS).map((column) => {
                        const words = Object.hasOwn(item, column) ? cell(item[column], of?.kind === 'object' ? of.fields[column]?.type : undefined, item) : null
                        return <td key={column} dir="auto" className={`px-2 py-1 align-top tabular-nums ${(words ?? '').length > ONE_LINE ? 'min-w-60 wrap-break-word' : 'whitespace-nowrap'}`}>{words ?? <span className="text-secondary">{t('studio.reshape.outcome.none')}</span>}</td>
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          : <ol className="list-inside list-decimal p-2">{items.map((item, index) => <li key={index} dir="auto" className="wrap-anywhere">{cell(item, of)}</li>)}</ol>}
      </div>
      {count}
      {columns.length > MOST_COLUMNS && <p className="text-label-sm text-secondary">{t('studio.reshape.outcome.columns', { shown: MOST_COLUMNS, count: columns.length })}</p>}
    </div>
  )
}
const BOX = 'min-w-0 rounded-md border border-border bg-sunken text-label-sm'
