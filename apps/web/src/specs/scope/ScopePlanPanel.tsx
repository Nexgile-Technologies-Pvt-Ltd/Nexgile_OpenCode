/**
 * What there is and what fits (SCP-11): the days and the date a person writes down, what is planned against them, and the
 * cut the server worked out from both. **Take this cut** writes it down; **Take the last cut back** puts everything it
 * moved where it was before.
 */
import { SPECS_LINK } from '../components/specs-styles'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ScopeBoard, ScopePlan } from '@nexgile/platform-client'
import { formatDate, formatNumber, formatPercent } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { describedBy, FIELD, Labelled } from '../demands/parts'
import { useOneAction } from '../hooks/useOneAction'
import { COLUMN_KEYS, columnOf, daysText, faultText, movesOf, planFormOf, planOf, samePlan, scopeProblem, sumsOf, tooMuchMust, type ScopeProblem } from './model'

/** The changes of a cut that are listed; the rest is a number. */
const MOVES_SHOWN = 20

/** A field with its name before it. */
const IN_LINE = '!flex-row flex-wrap items-center !gap-2 [&>input]:!w-28 [&>input[type=date]]:!w-40'

export interface PlanPanelProps {
  board: ScopeBoard
  editable: boolean
  names: ReadonlyMap<string, { name: string; title: string; spec: string | null }>
  /** Where a release's date is changed. */
  releasesHref: string
  onPlan(plan: ScopePlan, was: ScopePlan): Promise<void>
  onStale(): void
  /** The new screens: a line above the board, not a box of its own. */
  isLine?: boolean
}

export function PlanPanel({ board, editable, releasesHref, onPlan, onStale, isLine = false }: PlanPanelProps) {
  const { t } = useTranslation()
  const id = useId()
  const { plan } = board
  /** The plan the form was filled from. While somebody types it stays, so that a plan another person wrote meanwhile is not lost under it. */
  const [was, setWas] = useState(plan)
  const [form, setForm] = useState(() => planFormOf(plan))
  const [tried, setTried] = useState(false)
  const days = useRef<HTMLInputElement>(null)
  const { busy, problem, run } = useOneAction<ScopeProblem>((error) => {
    const what = scopeProblem(error)
    if (what.stale) onStale()
    return what
  })
  const parsed = planOf(form)
  const isTouched = !('plan' in parsed) || !samePlan(parsed.plan, was)
  /** After a refusal the person has read what stands there now: the next press is meant for that. */
  const isRefused = problem?.stale === true
  useEffect(() => {
    if (samePlan(plan, was)) return
    if (isTouched && !isRefused) return
    setWas(plan)
    if (!isTouched) setForm(planFormOf(plan))
  }, [plan, was, isTouched, isRefused])

  const isRelease = board.of.type === 'release'
  const sums = sumsOf(board)
  const must = tooMuchMust(sums, board.settings)
  const inDays = (n: number) => t('specs.scope.days', { count: n, days: daysText(n, formatNumber) })
  const over = plan.capacityDays === null ? 0 : Math.round((sums.planned - plan.capacityDays) * 100) / 100
  const without = board.cut.withoutEffort.length
  const unsorted = board.requirements.filter((r) => r.importance === null).length
  const fault = tried && 'fault' in parsed ? faultText({ key: parsed.fault, ...(parsed.values ? { values: parsed.values } : {}) }, t, formatNumber) : null
  const save = () => {
    setTried(true)
    if (!('plan' in parsed)) return days.current?.focus()
    if (isTouched) void run(async () => {
      await onPlan(parsed.plan, was)
      setWas(parsed.plan)
      setTried(false)
    })
  }
  return (
    <section className={isLine ? 'flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-label-sm' : `${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 text-label-sm sm:px-5`} aria-labelledby={`${id}-title`} data-scope-plan={plan.capacityDays ?? ''}>
      <h3 id={`${id}-title`} className={isLine ? 'sr-only' : 'text-label font-semibold'}>{t('specs.scope.plan.title')}</h3>
      {editable ? (
        <form
          noValidate
          className={`flex min-w-0 flex-wrap gap-3 ${isLine ? 'items-center' : 'items-end'}`}
          onSubmit={(event) => {
            event.preventDefault()
            save()
          }}
        >
          <Labelled id={`${id}-days`} label={t('specs.scope.plan.days')} fault={fault} className={isLine ? IN_LINE : 'w-40'}>
            <input ref={days} id={`${id}-days`} inputMode="decimal" autoComplete="off" maxLength={20} className={FIELD} disabled={busy} value={form.days} onChange={(event) => setForm((f) => ({ ...f, days: event.target.value }))} {...describedBy(`${id}-days`, { fault })} data-scope-capacity="" />
          </Labelled>
          {!isRelease && (
            <Labelled id={`${id}-until`} label={t('specs.scope.plan.until')} className={isLine ? IN_LINE : 'w-44'}>
              <input id={`${id}-until`} type="date" className={FIELD} disabled={busy} value={form.until} onChange={(event) => setForm((f) => ({ ...f, until: event.target.value }))} data-scope-until="" />
            </Labelled>
          )}
          <SecondaryButton type="submit" disabled={busy || !isTouched} aria-disabled={busy || !isTouched} data-scope-plan-save="">{t(busy ? 'specs.scope.saving' : 'specs.scope.plan.save')}</SecondaryButton>
        </form>
      ) : (
        <p data-scope-plan-text="">{plan.capacityDays === null ? t('specs.scope.plan.noDays') : t('specs.scope.plan.thereAre', { days: inDays(plan.capacityDays) })}</p>
      )}
      {isRelease ? (
        <p data-scope-date={plan.until ?? ''}>
          {plan.until ? t('specs.scope.plan.releaseDate', { date: formatDate(plan.until, { timeZone: 'UTC' }) }) : t('specs.scope.plan.releaseNoDate')}{' '}
          <ShellLink href={releasesHref} className={SPECS_LINK}>{t('specs.scope.plan.releaseLink')}</ShellLink>
        </p>
      ) : (
        !editable && plan.until && <p data-scope-date={plan.until}>{t('specs.scope.plan.readyBy', { date: formatDate(plan.until, { timeZone: 'UTC' }) })}</p>
      )}
      <SpecsProblemNotice problem={problem} />
      <p data-scope-planned={sums.planned}>
        {plan.capacityDays === null ? t(editable ? 'specs.scope.plan.planned' : 'specs.scope.plan.plannedRead', { days: inDays(sums.planned) }) : t('specs.scope.plan.plannedOf', { days: inDays(sums.planned), capacity: inDays(plan.capacityDays) })}
        {over > 0 && <strong className="font-semibold text-destructive" data-scope-over={over}> {t('specs.scope.plan.over', { days: inDays(over) })}</strong>}
      </p>
      {without > 0 && <p data-scope-without={without}>{t('specs.scope.plan.without', { count: without })}</p>}
      {unsorted > 0 && <p data-scope-unsorted={unsorted}>{t('specs.scope.plan.unsorted', { count: unsorted })}</p>}
      {must !== null && (
        <div data-scope-must={Math.round(must)}>
          <Notice tone="info">{t('specs.scope.plan.mustShare', { share: formatPercent(Math.ceil(must)), wanted: formatPercent(board.settings.mustShare) })}</Notice>
        </div>
      )}
    </section>
  )
}

export interface CutPanelProps {
  board: ScopeBoard
  editable: boolean
  names: PlanPanelProps['names']
  busy: boolean
  problem: ScopeProblem | null
  onTake(takeAlso: boolean): void
  onUndo(): void
}

export function CutPanel({ board, editable, names, busy, problem, onTake, onUndo }: CutPanelProps) {
  const { t } = useTranslation()
  const id = useId()
  const [takeAlso, setTakeAlso] = useState(false)
  const { rows, atRisk, left, used } = board.cut
  const cutBefore = board.requirements.filter((r) => r.cutFrom !== null).length
  if (board.plan.capacityDays === null || (rows.length === 0 && cutBefore === 0)) return null
  const nameOf = (key: string) => names.get(key)?.name ?? key.slice(key.indexOf(' ') + 1)
  const inDays = (n: number) => t('specs.scope.days', { count: n, days: daysText(n, formatNumber) })
  const fits = rows.filter((r) => r.state === 'in').length
  const also = rows.filter((r) => r.state === 'also')
  const moves = movesOf(board, takeAlso)
  const neededBy = new Map([...rows, ...board.cut.uncounted].map((r) => [r.key, r.neededBy]))
  const { until } = board.plan
  return (
    <section className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 text-label-sm sm:px-5`} aria-labelledby={`${id}-title`} data-scope-cut={`${fits}/${rows.length}`}>
      <h3 id={`${id}-title`} className="text-label font-semibold">{until ? t('specs.scope.cut.titleBy', { date: formatDate(until, { timeZone: 'UTC' }) }) : t('specs.scope.cut.title')}</h3>
      {rows.length > 0 && (
        <p data-scope-cut-fits={fits}>
          {t('specs.scope.cut.fits', { count: fits, days: inDays(used) })} {t('specs.scope.cut.rest', { count: rows.length - fits, left: inDays(left ?? 0) })}
        </p>
      )}
      {atRisk.length > 0 && (
        <ul className="flex list-disc flex-col gap-0.5 ps-4" data-scope-at-risk={atRisk.length}>
          {atRisk.slice(0, MOVES_SHOWN).map((r) => <li key={`${r.key}|${r.needs}`}>{t(r.state === 'also' ? 'specs.scope.cut.atRiskAlso' : 'specs.scope.cut.atRisk', { name: nameOf(r.key), needs: nameOf(r.needs) })}</li>)}
          {atRisk.length > MOVES_SHOWN && <li>{t('specs.scope.cut.more', { count: atRisk.length - MOVES_SHOWN })}</li>}
        </ul>
      )}
      {also.length > 0 && editable && (
        <label className="flex min-w-0 items-start gap-2">
          <input type="checkbox" checked={takeAlso} disabled={busy} onChange={(event) => setTakeAlso(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-accent-solid" data-scope-take-also="" />
          <span className="min-w-0">{t('specs.scope.cut.takeAlso', { count: also.length, days: inDays(also.reduce((n, r) => n + Math.round(r.days * 100), 0) / 100) })}</span>
        </label>
      )}
      {moves.length > 0 ? (
        <div className="flex min-w-0 flex-col gap-1">
          <p id={`${id}-moves`}>{t('specs.scope.cut.changes', { count: moves.length })}</p>
          <ul className="flex max-h-60 min-w-0 flex-col gap-0.5 overflow-y-auto" aria-labelledby={`${id}-moves`} tabIndex={0} data-scope-moves={moves.length}>
            {moves.slice(0, MOVES_SHOWN).map((m) => (
              <li key={m.key} className="wrap-anywhere" data-scope-move-of={m.key}>
                {t(m.to !== 'not_now' && neededBy.get(m.key) ? 'specs.scope.cut.moveBack' : 'specs.scope.cut.move', { name: nameOf(m.key), from: t(COLUMN_KEYS[columnOf(m.from)]), to: t(COLUMN_KEYS[columnOf(m.to)]), neededBy: nameOf(neededBy.get(m.key) ?? '') })}
              </li>
            ))}
            {moves.length > MOVES_SHOWN && <li>{t('specs.scope.cut.more', { count: moves.length - MOVES_SHOWN })}</li>}
          </ul>
        </div>
      ) : (
        rows.length > 0 && <p data-scope-moves="0">{t('specs.scope.cut.nothing')}</p>
      )}
      <SpecsProblemNotice problem={problem} />
      {editable && (
        <div className="flex flex-wrap gap-2">
          {moves.length > 0 && <PrimaryButton disabled={busy} aria-disabled={busy} onClick={() => onTake(takeAlso)} data-scope-take="">{t(busy ? 'specs.scope.saving' : 'specs.scope.cut.take')}</PrimaryButton>}
          {cutBefore > 0 && <SecondaryButton disabled={busy} aria-disabled={busy} onClick={onUndo} data-scope-undo={cutBefore}>{t('specs.scope.cut.undo', { count: cutBefore })}</SecondaryButton>}
        </div>
      )}
    </section>
  )
}
