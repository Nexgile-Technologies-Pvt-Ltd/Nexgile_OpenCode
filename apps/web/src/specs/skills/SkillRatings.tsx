/**
 * EDT-8: on the Skills page, for the project's Admins and Owners (`project.manage`), how useful people found the
 * comments of the agent that used each skill: the ratings given when they resolved the threads an agent started
 * (**Useful**, **Not useful**), counted per skill for one month (UTC), with **Previous month** (not before 2020-01)
 * and **Next month** (not past the current one). A comment of an answer that used two skills counts for both; one that
 * used none counts under "Without a skill"; a skill deleted since is marked; the total counts each thread once.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SkillRatings } from '@nexgile/platform-client'
import { formatMonth, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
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
      <p className="text-label-sm text-foreground/70" data-skill-ratings-empty="">
        {t('specs.skills.ratings.empty', { month: formatMonth(month, { locale }) })}
      </p>
    )
  }
  return (
    <table className="w-full max-w-2xl text-left text-label-sm" data-skill-ratings-table="">
      <caption className="sr-only">{t('specs.skills.ratings.caption', { month: formatMonth(month, { locale }) })}</caption>
      <thead>
        <tr className="border-b border-border text-foreground/70">
          <th scope="col" className="py-1 pr-3 font-medium">
            {t('specs.skills.ratings.skill')}
          </th>
          <th scope="col" className="py-1 pr-3 text-right font-medium">
            <span aria-hidden="true">👍 </span>
            {t('specs.skills.ratings.up')}
          </th>
          <th scope="col" className="py-1 text-right font-medium">
            <span aria-hidden="true">👎 </span>
            {t('specs.skills.ratings.down')}
          </th>
        </tr>
      </thead>
      <tbody>
        {items.map((row) => {
          const name = row.skill === null ? t('specs.skills.ratings.noSkill') : (row.skill.title ?? row.skill.name ?? t('specs.skills.ratings.unknownSkill'))
          return (
            <tr key={row.skill?.id ?? 'none'} className="border-b border-border/60" data-skill-rating={row.skill?.name ?? (row.skill ? row.skill.id : '')}>
              <th scope="row" className="min-w-0 break-words py-1 pr-3 font-normal">
                {row.skill?.deleted ? t('specs.skills.ratings.deleted', { title: name }) : name}
              </th>
              <td className="py-1 pr-3 text-right tabular-nums" data-skill-rating-up="">
                {n(row.up)}
              </td>
              <td className="py-1 text-right tabular-nums" data-skill-rating-down="">
                {n(row.down)}
              </td>
            </tr>
          )
        })}
      </tbody>
      <tfoot>
        <tr className="font-medium" data-skill-ratings-total="">
          <th scope="row" className="py-1 pr-3 text-left">
            {t('specs.skills.ratings.total')}
          </th>
          <td className="py-1 pr-3 text-right tabular-nums">{n(total.up)}</td>
          <td className="py-1 text-right tabular-nums">{n(total.down)}</td>
        </tr>
      </tfoot>
    </table>
  )
}

/** The section: its heading, the month with its buttons, and the table. Reads the month again when it changes. */
export function SkillRatingsSection({ client, orgId, projectId, now = Date.now }: { client: SpecsClient; orgId: string; projectId: string; now?: () => number }) {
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
  return (
    <section className="mt-8 flex flex-col gap-2" aria-labelledby={headingId} data-skill-ratings={month}>
      <h2 id={headingId} className="text-title-sm font-semibold">
        {t('specs.skills.ratings.heading')}
      </h2>
      <p className="max-w-prose text-label-sm text-foreground/70">{t('specs.skills.ratings.intro')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <SecondaryButton
          className="h-7 px-2 text-label-sm"
          onClick={() => setMonth(shiftMonth(month, -1))}
          disabled={month <= FIRST_RATING_MONTH}
          data-skill-ratings-previous=""
        >
          {t('specs.skills.ratings.previous')}
        </SecondaryButton>
        <span className="min-w-32 text-center text-label-sm font-medium" aria-live="polite" data-skill-ratings-month="">
          {formatMonth(month, { locale })}
        </span>
        <SecondaryButton className="h-7 px-2 text-label-sm" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= current} data-skill-ratings-next="">
          {t('specs.skills.ratings.next')}
        </SecondaryButton>
      </div>
      <SkillRatingsTable state={state} month={month} locale={locale} onRetry={() => setAttempt((a) => a + 1)} />
    </section>
  )
}
