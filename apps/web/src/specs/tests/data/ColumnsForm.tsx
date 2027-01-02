/**
 * What happens with each column of uploaded files (OLD-8): the finder proposes it, a person decides. Only headings, kinds and counts
 * are shown, never a value of the file. Columns that hold each other's ids change together, or the tables no longer fit.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TEST_DATA_DATE_STEPS, TEST_DATA_LIMITS, TEST_DATA_NUMBER_STEPS, type TestDataColumn, type TestDataSetDetail, type TestDataStep, type TestDataTableDecisions, type TestDataTableFacts } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { PrimaryButton } from '../../../pages/page-parts'
import { SPECS_FILTER_SELECT, SPECS_PANEL } from '../../components/specs-styles'
import { KIND_KEYS as PERSONAL_KEYS } from '../../personal-data/model'
import { changeRule, firstDecisions, foundIn, kindKey, linkedColumns, RULE_KEYS } from './model'
import { THUMB } from './parts'

/** A long rule takes a second line on a phone, so its height is its own. */
const SELECT = `${SPECS_FILTER_SELECT} !h-auto min-h-8 min-w-0 max-w-full py-1 pointer-coarse:min-h-11`

export interface ColumnsFormProps {
  set: Pick<TestDataSetDetail, 'facts' | 'decisions' | 'checks'>
  busy: boolean
  onDecide(decisions: TestDataTableDecisions[]): void
}

export function ColumnsForm({ set, busy, onDecide }: ColumnsFormProps) {
  const { t } = useTranslation()
  const facts = set.facts ?? []
  const [decisions, setDecisions] = useState(() => firstDecisions(facts, set.decisions))
  const change = (table: number, next: Partial<TestDataTableDecisions>) => setDecisions(decisions.map((d, i) => (i === table ? { ...d, ...next } : d)))
  const changeColumn = (table: number, column: number, next: Partial<TestDataTableDecisions['columns'][number]>) =>
    change(table, { columns: decisions[table]!.columns.map((c, i) => (i === column ? { ...c, ...next } : c)) })
  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy) onDecide(decisions)
      }}
      data-columns-form=""
    >
      <p className="max-w-3xl text-label-sm text-secondary">{t('specs.tests.data.columns.intro')}</p>
      {facts.map((table, i) => (
        <TableColumns
          key={i}
          facts={facts}
          at={i}
          decided={decisions[i]!}
          checks={set.checks}
          busy={busy}
          onPerson={(person) => change(i, { person })}
          onRule={(column, rule) => setDecisions(changeRule(facts, decisions, { table: i, column }, rule))}
          onColumn={(column, next) => changeColumn(i, column, next)}
        />
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <PrimaryButton className={THUMB} type="submit" disabled={busy} aria-disabled={busy} data-decide="">{t(busy ? 'specs.tests.data.columns.busy' : 'specs.tests.data.columns.save')}</PrimaryButton>
        <p className="min-w-0 flex-1 basis-60 text-label-sm text-secondary">{t('specs.tests.data.columns.after')}</p>
      </div>
    </form>
  )
}

function TableColumns({ facts, at, decided, checks, busy, onPerson, onRule, onColumn }: {
  facts: readonly TestDataTableFacts[]
  at: number
  decided: TestDataTableDecisions
  checks: TestDataSetDetail['checks']
  busy: boolean
  onPerson(column: number | null): void
  onRule(column: number, rule: TestDataTableDecisions['columns'][number]['rule']): void
  onColumn(column: number, next: { step?: TestDataStep | null; known?: boolean }): void
}) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  const table = facts[at]!
  const known = (n: number) => formatNumber(n, { locale })
  const holds = (c: TestDataColumn): string =>
    c.kind === 'empty' || c.filled === 0
      ? t(kindKey('empty'))
      : t('specs.tests.data.columns.holds', { kind: t(kindKey(c.kind)), filled: known(c.filled), distinct: t('specs.tests.data.columns.distinct', { count: c.distinct, number: known(c.distinct) }) })
  return (
    <section aria-labelledby={`${id}-h`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} data-columns-of={table.name}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h3 id={`${id}-h`} className="min-w-0 text-label font-semibold wrap-anywhere">{t('specs.tests.data.rows.title', { count: table.rows, rows: known(table.rows), table: table.name })}</h3>
        <label className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
          {t('specs.tests.data.columns.person')}
          <select className={SELECT} value={decided.person ?? ''} disabled={busy} onChange={(event) => onPerson(event.target.value === '' ? null : Number(event.target.value))} data-person="">
            <option value="">{t('specs.tests.data.columns.nobody')}</option>
            {table.columns.map((c, i) => <option key={i} value={i}>{c.name || t('specs.tests.data.columns.noName', { number: i + 1 })}</option>)}
          </select>
        </label>
      </div>
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {table.columns.map((c, i) => {
          const own = decided.columns[i]!
          const name = c.name || t('specs.tests.data.columns.noName', { number: i + 1 })
          const found = foundIn(checks, { table: at, column: i })
          const linked = linkedColumns(facts, { table: at, column: i })
          const isFound = found.personal.length > 0 || found.originals > 0
          return (
            <li key={i} className={`grid min-w-0 grid-cols-1 gap-x-4 gap-y-1.5 py-2.5 text-label-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,23rem)] ${isFound ? '-mx-2 rounded-md bg-destructive/5 px-2' : ''}`} data-column={name} data-column-kind={c.kind}>
              <div className="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
                <span id={`${id}-${i}`} className="font-medium"><bdi>{name}</bdi></span>
                <span className="text-secondary">{holds(c)}</span>
                {linked.length > 0 && <span className="text-secondary" data-linked="">{t('specs.tests.data.columns.linked', { columns: formatList(linked.map((l) => `${l.table}: ${l.column}`), { locale }) })}</span>}
                {isFound && (
                  <span className="text-destructive" data-found="">
                    {[
                      ...(found.personal.length > 0 ? [t('specs.tests.data.columns.found', { found: formatList(found.personal.map((f) => t(PERSONAL_KEYS[f.kind].count, { count: f.count })), { locale }) })] : []),
                      ...(found.originals > 0 ? [t('specs.tests.data.columns.originals', { count: found.originals, number: known(found.originals) })] : []),
                    ].join(' ')}
                  </span>
                )}
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <select className={`${SELECT} flex-1`} aria-label={t('specs.tests.data.columns.ruleOf', { column: name, table: table.name })} value={own.rule} disabled={busy} onChange={(event) => onRule(i, event.target.value as typeof own.rule)} data-rule={own.rule}>
                    {c.rules.map((rule) => <option key={rule} value={rule}>{t(RULE_KEYS[rule])}{rule === c.proposal ? ` ${t('specs.tests.data.columns.proposed')}` : ''}</option>)}
                  </select>
                  {own.rule === 'round' && (
                    <select className={SELECT} aria-label={t('specs.tests.data.columns.stepOf', { column: name })} value={String(own.step)} disabled={busy} onChange={(event) => onColumn(i, { step: c.kind === 'number' ? (Number(event.target.value) as TestDataStep) : (event.target.value as TestDataStep) })} data-step="">
                      {c.kind === 'number'
                        ? TEST_DATA_NUMBER_STEPS.map((step) => <option key={step} value={step}>{t('specs.tests.data.columns.to', { step: known(step) })}</option>)
                        : TEST_DATA_DATE_STEPS.map((step) => <option key={step} value={step}>{t(step === 'month' ? 'specs.tests.data.columns.toMonth' : 'specs.tests.data.columns.toYear')}</option>)}
                    </select>
                  )}
                </div>
                {own.rule !== 'remove' && c.kind !== 'empty' && (
                  <label className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
                    <input type="checkbox" className="size-4 shrink-0 accent-accent" checked={own.known} disabled={busy} aria-describedby={`${id}-${i}`} onChange={(event) => onColumn(i, { known: event.target.checked })} data-known="" />
                    {t('specs.tests.data.columns.known')}
                  </label>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Groups of so few people that others could tell who is meant, and what to do about them. */
export function SmallGroups({ set }: { set: Pick<TestDataSetDetail, 'checks' | 'facts'> }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const groups = set.checks?.groups.filter((g) => g.groups > 0) ?? []
  if (groups.length === 0) return <p className="text-label-sm" data-small-groups="0">{t('specs.tests.data.groups.none', { size: TEST_DATA_LIMITS.smallGroup })}</p>
  return (
    <div className="flex min-w-0 flex-col gap-3" data-small-groups={groups.reduce((sum, g) => sum + g.groups, 0)}>
      {groups.map((g) => {
        const table = set.facts?.[g.table]
        const names = g.columns.map((c) => table?.columns[c]?.name ?? '')
        const words = t(g.counts === 'people' ? 'specs.tests.data.groups.people' : 'specs.tests.data.groups.rows', { count: g.groups, number: formatNumber(g.groups, { locale }), size: TEST_DATA_LIMITS.smallGroup, columns: formatList(names, { locale }), table: table?.name ?? '' })
        return (
          <details key={g.table} className="min-w-0 text-label-sm" data-group-of={table?.name ?? ''}>
            <summary className="min-h-8 cursor-pointer rounded-sm py-1 wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11">{words}</summary>
            <div className="min-w-0 overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-accent" role="region" aria-label={words} tabIndex={0}>
              <table className="border-collapse">
                <thead>
                  <tr className="border-b border-border text-secondary">
                    {names.map((name, i) => <th key={i} scope="col" className="px-3 py-1.5 text-start font-medium"><bdi>{name}</bdi></th>)}
                    <th scope="col" className="px-3 py-1.5 text-start font-medium">{t(g.counts === 'people' ? 'specs.tests.data.groups.countPeople' : 'specs.tests.data.groups.countRows')}</th>
                  </tr>
                </thead>
                <tbody>
                  {g.listed.map((one, i) => (
                    <tr key={i} className="border-b border-border last:border-b-0">
                      {one.values.map((value, j) => <td key={j} className="px-3 py-1.5 wrap-anywhere"><bdi>{value === '' ? t('specs.tests.data.table.empty') : value}</bdi></td>)}
                      <td className="px-3 py-1.5">{formatNumber(one.count, { locale })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {g.groups > g.listed.length && <p className="pt-1 text-secondary">{t('specs.tests.data.groups.more', { count: g.groups - g.listed.length, number: formatNumber(g.groups - g.listed.length, { locale }) })}</p>}
          </details>
        )
      })}
      <p className="text-label-sm text-secondary">{t('specs.tests.data.groups.advice')}</p>
    </div>
  )
}
