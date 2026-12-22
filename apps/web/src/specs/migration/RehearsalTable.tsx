/**
 * Up to three rehearsals side by side (RPL-2), the latest first: the day, the records moved and how long each took,
 * then a row for each check of the requirements document with what the rehearsal found, and a row for each cleaning
 * rule with the records it rejected. Whether a check held is said in words, never by colour alone. A document with
 * many checks scrolls inside the table; **Only checks that did not hold** leaves the others out.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MigrationRehearsal, RehearsalList } from '@nexgile/platform-client'
import type { RehearsalCheckResult } from '@nexgile/spec-model/data-migration'
import { formatDate, formatNumber } from '../../format'
import { nameOf } from '../approvals/model'
import { durationWords, type Words } from './model'

/** With more checks than this the table offers to show only those that did not hold. */
export const FILTER_FROM = 8

/** "Held", "Off by 0.01", "No values". */
export function resultWords(result: Pick<RehearsalCheckResult, 'state' | 'difference'>): Words {
  if (result.state === 'held') return result.difference && !/^-?0(\.0*)?$/.test(result.difference) ? { key: 'specs.migration.result.heldWithin', values: { difference: result.difference } } : { key: 'specs.migration.result.held' }
  if (result.state === 'failed') return { key: 'specs.migration.result.failed', values: { difference: result.difference ?? '' } }
  return { key: 'specs.migration.result.missing' }
}

const HEAD = 'px-2 py-1.5 text-start align-top font-normal'
const CELL = 'px-2 py-1.5 align-top'

export function RehearsalTable({ rehearsals, rules, onDelete }: { rehearsals: readonly MigrationRehearsal[]; rules: RehearsalList['rules']; onDelete(rehearsal: MigrationRehearsal): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [onlyFailed, setOnlyFailed] = useState(false)
  const checks = rehearsals[0]?.results ?? []
  const open = (row: number) => rehearsals.some((r) => r.results[row]?.state !== 'held')
  const shown = checks.map((check, row) => ({ check, row })).filter(({ row }) => !onlyFailed || open(row))
  const rejectedBy = [...new Set(rehearsals.flatMap((r) => r.rejected.map((x) => x.rule)))]
  const day = (heldOn: string) => formatDate(`${heldOn}T00:00:00Z`, { timeZone: 'UTC' })
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {checks.length > FILTER_FROM && (
        <label className="flex items-center gap-2 text-label-sm">
          <input type="checkbox" checked={onlyFailed} onChange={(event) => setOnlyFailed(event.target.checked)} data-rehearsals-filter="" />
          {t('specs.migration.table.onlyFailed')}
        </label>
      )}
      <div role="region" aria-label={t('specs.migration.table.label')} tabIndex={0} className="max-h-96 overflow-auto rounded-md border border-border outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <table className="w-full border-collapse text-label-sm" data-rehearsals-table={rehearsals.length}>
          <thead className="sticky top-0 bg-background">
            <tr className="border-b border-border">
              <th scope="col" className={`${HEAD} font-medium`}>{t('specs.migration.table.check')}</th>
              {rehearsals.map((r, i) => (
                <th key={r.id} scope="col" id={`${id}-${i}`} className={`${HEAD} min-w-32`} data-rehearsal={r.id} data-rehearsal-result={r.held ? 'held' : 'failed'}>
                  <span className="block font-medium">{day(r.heldOn)}</span>
                  <span className={`block ${r.held ? 'text-success' : 'text-destructive'}`}>{t(r.held ? 'specs.migration.table.held' : 'specs.migration.table.notHeld')}</span>
                  <span className="block break-words text-foreground/70">{t('specs.migration.table.by', { name: nameOf(r.createdByName, t('specs.approvals.someone')) })}</span>
                  {r.mayDelete && (
                    <button type="button" className="rounded-sm text-accent underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.migration.table.deleteOf', { day: day(r.heldOn) })} onClick={() => onDelete(r)} data-rehearsal-delete={r.id}>
                      {t('specs.migration.table.delete')}
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-border" data-rehearsals-row="duration">
              <th scope="row" className={HEAD}>{t('specs.migration.table.duration')}</th>
              {rehearsals.map((r) => {
                const words = durationWords(r.durationSeconds)
                return <td key={r.id} className={CELL}>{t(words.key, words.values)}</td>
              })}
            </tr>
            <tr className="border-b border-border" data-rehearsals-row="records">
              <th scope="row" className={HEAD}>{t('specs.migration.table.records')}</th>
              {rehearsals.map((r) => <td key={r.id} className={`${CELL} tabular-nums`}>{formatNumber(r.records)}</td>)}
            </tr>
            {shown.map(({ check, row }) => (
              <tr key={check.name} className="border-b border-border last:border-b-0" data-rehearsals-check={check.name}>
                <th scope="row" className={`${HEAD} max-w-72 break-words`}>
                  {check.name}
                  {check.allowed !== '0' && <span className="block text-foreground/70">{t('specs.migration.form.allowed', { allowed: check.allowed })}</span>}
                </th>
                {rehearsals.map((r) => {
                  const result = r.results[row]!
                  const words = resultWords(result)
                  return (
                    <td key={r.id} className={CELL} data-check-state={result.state}>
                      <span className={result.state === 'held' ? '' : 'text-destructive'}>{t(words.key, words.values)}</span>
                      {result.old !== null && <span className="block [overflow-wrap:anywhere] tabular-nums text-foreground/70">{t('specs.migration.table.values', { old: result.old, new: result.new })}</span>}
                    </td>
                  )
                })}
              </tr>
            ))}
            {rejectedBy.map((rule) => {
              const text = rules.find((r) => r.id === rule)?.text
              return (
                <tr key={`rule:${rule}`} className="border-b border-border last:border-b-0" data-rehearsals-rule={rule}>
                  <th scope="row" className={`${HEAD} max-w-72 break-words`}>
                    {t('specs.migration.table.rejectedBy', { rule })}
                    {text && <span className="block text-foreground/70">{text}</span>}
                  </th>
                  {rehearsals.map((r) => {
                    const count = r.rejected.find((x) => x.rule === rule)?.count
                    return <td key={r.id} className={`${CELL} tabular-nums`}>{count === undefined ? <span className="text-foreground/70">{t('specs.migration.table.noCount')}</span> : formatNumber(count)}</td>
                  })}
                </tr>
              )
            })}
            {rehearsals.some((r) => r.dropped.length > 0) && (
              <tr data-rehearsals-row="dropped">
                <th scope="row" className={`${HEAD} max-w-72`}>{t('specs.migration.table.dropped')}</th>
                {rehearsals.map((r) => (
                  <td key={r.id} className={CELL}>
                    <ul className="flex flex-col gap-1">
                      {r.dropped.map((d) => (
                        <li key={d.name} className="break-words text-foreground/70">
                          {d.name}: <span className="[overflow-wrap:anywhere] tabular-nums">{t('specs.migration.table.values', { old: d.old, new: d.new })}</span>
                        </li>
                      ))}
                    </ul>
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {onlyFailed && shown.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.migration.table.allHeld')}</p>}
    </div>
  )
}
