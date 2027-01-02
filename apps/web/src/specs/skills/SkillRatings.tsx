/**
 * EDT-8: on the Skills page, for the project's Admins and Owners (`project.manage`), how useful people found the
 * comments of the agent that used each skill: the ratings given when they resolved the threads an agent started
 * (**Useful**, **Not useful**), counted per skill for one month (UTC), with **Previous month** (not before 2020-01)
 * and **Next month** (not past the current one). A comment of an answer that used two skills counts for both; one that
 * used none counts under "Without a skill"; a skill deleted since is marked; the total counts each thread once.
 */
import { SpecsIcon } from '../components/SpecsIcon'
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SkillRatings } from '@nexgile/platform-client'
import { ChartColumn, ChevronLeft, ChevronRight, ThumbsDown, ThumbsUp } from 'lucide-react'
import { formatMonth, formatNumber } from '../../format'
import { serverNow } from '../../server-clock'
import { SecondaryButton } from '../../pages/page-parts'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'

/** The first month the API takes (its `month` runs from 2020-01 to 2099-12): **Previous month** stops there. */
export const FIRST_RATING_MONTH = '2020-01'

/** The month a time falls in, `YYYY-MM` (UTC). */
export function monthOf(at: number): string {
  const d = new Date(at)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** The month `by` months after `month` (before it when negative). */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return monthOf(Date.UTC(y, m - 1 + by, 1))
}

export type RatingsState = { status: 'loading' } | { status: 'ready'; ratings: SkillRatings } | { status: 'error'; error: unknown }

/** The table of one month, or what stands in for it. */
export function SkillRatingsTable({ state, month, locale, onRetry }: { state: RatingsState; month: string; locale: string; onRetry(): void }) {
  const { t } = useTranslation()
  const n = (v: number) => formatNumber(v, { locale })
  if (state.status === 'loading') return <SkeletonRows rows={2} label={t('specs.skills.ratings.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={onRetry} />
  const { items, total } = state.ratings
  if (items.length === 0) {
    return (
      <p className="rounded-lg border border-border bg-sunken px-4 py-3 text-label-sm text-muted-foreground" data-skill-ratings-empty="">
        {t('specs.skills.ratings.empty', { month: formatMonth(month, { locale }) })}
      </p>
    )
  }
  return (
    <table className="spec-list-table w-full table-fixed text-start text-label-sm" data-skill-ratings-table="">
      <caption className="sr-only">{t('specs.skills.ratings.caption', { month: formatMonth(month, { locale }) })}</caption>
      <thead>
        <tr className="border-b border-border bg-sunken text-muted-foreground">
          <th scope="col" className="w-1/2 px-2 py-2 text-start font-medium sm:px-4">
            {t('specs.skills.ratings.skill')}
          </th>
          <th scope="col" className="px-2 py-2 text-end font-medium sm:px-4">
            <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
              <ThumbsUp aria-hidden="true" className="size-3.5 shrink-0" />
              {t('specs.skills.ratings.up')}
            </span>
          </th>
          <th scope="col" className="px-2 py-2 text-end font-medium sm:px-4">
            <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
              <ThumbsDown aria-hidden="true" className="size-3.5 shrink-0" />
              {t('specs.skills.ratings.down')}
            </span>
          </th>
        </tr>
      </thead>
      <tbody>
        {items.map((row) => {
          const name = row.skill === null ? t('specs.skills.ratings.noSkill') : (row.skill.title ?? row.skill.name ?? t('specs.skills.ratings.unknownSkill'))
          return (
            <tr key={row.skill?.id ?? 'none'} className="border-b border-border/60" data-skill-rating={row.skill?.name ?? (row.skill ? row.skill.id : '')}>
              <th scope="row" className="min-w-0 break-words px-2 py-2 text-start font-normal sm:px-4">
                {row.skill?.deleted ? t('specs.skills.ratings.deleted', { title: name }) : name}
              </th>
              <td className="px-2 py-2 text-end tabular-nums sm:px-4" data-skill-rating-up="">
                {n(row.up)}
              </td>
              <td className="px-2 py-2 text-end tabular-nums sm:px-4" data-skill-rating-down="">
                {n(row.down)}
              </td>
            </tr>
          )
        })}
      </tbody>
      <tfoot>
        <tr className="bg-sunken font-medium" data-skill-ratings-total="">
          <th scope="row" className="px-2 py-2 text-start sm:px-4">
            {t('specs.skills.ratings.total')}
          </th>
          <td className="px-2 py-2 text-end tabular-nums sm:px-4">{n(total.up)}</td>
          <td className="px-2 py-2 text-end tabular-nums sm:px-4">{n(total.down)}</td>
        </tr>
      </tfoot>
    </table>
  )
}

/** The section: its heading, the month with its buttons, and the table. Reads the month again when it changes. */
export function SkillRatingsSection({ client, orgId, projectId, now = serverNow }: { client: SpecsClient; orgId: string; projectId: string; now?: () => number }) {
  const { t, i18n } = useTranslation()
  const headingId = useId()
  const current = monthOf(now())
  const [month, setMonth] = useState(current)
  const [state, setState] = useState<RatingsState>({ status: 'loading' })
  // Retry reads the same month again
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    // a month left before its answer came: that answer is dropped
    let live = true
    setState({ status: 'loading' })
    client.call('specs.skills.ratings', { params: { orgId, projectId }, query: { month } }).then(
      (ratings) => {
        if (live) setState({ status: 'ready', ratings })
      },
      (error: unknown) => {
        if (live) setState({ status: 'error', error })
      },
    )
    return () => {
      live = false
    }
  }, [client, orgId, projectId, month, attempt])

  const locale = i18n.language || 'en'
  const previous = t('specs.skills.ratings.previous')
  const next = t('specs.skills.ratings.next')
  return (
    <section className={`${SPECS_PANEL} min-w-0`} aria-labelledby={headingId} data-skill-ratings={month}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5 sm:py-4">
        <div className="flex min-w-0 items-start gap-3">
          <SpecsIcon><ChartColumn className="size-5" /></SpecsIcon>
          <div className="min-w-0">
            <h2 id={headingId} className="text-xl font-semibold tracking-tight">{t('specs.skills.ratings.heading')}</h2>
            <p className="mt-1 max-w-2xl text-label-sm text-muted-foreground">{t('specs.skills.ratings.intro')}</p>
          </div>
        </div>
        <div data-specs-segments="compact" className="flex max-w-full items-center gap-1 border border-border bg-sunken">
          <SecondaryButton
            className="size-9 shrink-0 !border-0 !bg-transparent !p-0 hover:!bg-fill-hover"
            onClick={() => setMonth(shiftMonth(month, -1))}
            disabled={month <= FIRST_RATING_MONTH}
            aria-label={previous}
            title={previous}
            data-skill-ratings-previous=""
          >
            <ChevronLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
          </SecondaryButton>
          <span className="min-w-0 px-1 text-center text-label-sm font-medium tabular-nums" aria-live="polite" data-skill-ratings-month="">
            {formatMonth(month, { locale })}
          </span>
          <SecondaryButton
            className="size-9 shrink-0 !border-0 !bg-transparent !p-0 hover:!bg-fill-hover"
            onClick={() => setMonth(shiftMonth(month, 1))}
            disabled={month >= current}
            aria-label={next}
            title={next}
            data-skill-ratings-next=""
          >
            <ChevronRight aria-hidden="true" className="size-4 rtl:rotate-180" />
          </SecondaryButton>
        </div>
      </header>
      <div className="p-3 sm:px-5 sm:py-4">
        <SkillRatingsTable state={state} month={month} locale={locale} onRetry={() => setAttempt((a) => a + 1)} />
      </div>
    </section>
  )
}
