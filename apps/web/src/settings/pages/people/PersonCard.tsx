/** The last six months of one person, below the list of the members (SEE-5): how often they tried and released, and what their models cost. */
import { useId, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight } from 'lucide-react'
import type { PersonMonth, PersonOverTime } from '@nexgile/platform-client'
import { formatList, formatMonth, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { statusOf } from '../../../shell/errors'
import { platform } from '../../../shell/platform'
import { ShellLink } from '../../../shell/ShellLink'
import { ProblemNotice } from '../../components/ProblemNotice'
import { useLoaded } from '../../components/use-loaded'
import { settingsProblem } from '../../settings-errors'
import { moneyWords, nameOf, tokenWords } from './words'

export const usePerson = (orgId: string, userId: string) => useLoaded<PersonOverTime>(`${orgId}:${userId}`, () => platform.call('orgs.people.get', { params: { orgId, userId } }))

/** What of a month a line shows, in numbers and in words. */
export const LINES = {
  tries: [({ tries }: PersonMonth) => tries, formatNumber],
  releases: [({ releases }: PersonMonth) => releases, formatNumber],
  tokens: [({ tokens }: PersonMonth) => tokens, tokenWords],
  cost: [({ costUsd }: PersonMonth) => Number(costUsd), (usd: number) => moneyWords(String(usd))],
} as const satisfies Record<string, readonly [of: (month: PersonMonth) => number, words: (value: number) => string]>
const [WIDTH, HEIGHT, EDGE] = [180, 48, 4]

/** One line over the months from nothing up, the sum beside it, and each month in words for whoever hears the page. */
export function MonthsLine({ name, months }: { name: keyof typeof LINES; months: readonly PersonMonth[] }) {
  const { t } = useTranslation()
  const id = useId()
  const [of, words] = LINES[name]
  const values = months.map(of)
  const most = Math.max(...values, 0)
  const points = values.map((value, at) => [
    EDGE + (values.length > 1 ? at / (values.length - 1) : 1) * (WIDTH - 2 * EDGE), HEIGHT - EDGE - (most > 0 ? value / most : 0) * (HEIGHT - 2 * EDGE),
  ] as const)
  const end = points.at(-1)
  return (
    <div className="flex min-w-0 flex-col gap-1" data-people-line={name}>
      <span className="flex items-baseline justify-between gap-3 text-label-sm"><span className="text-secondary">{t(`web.settings.people.line.${name}`)}</span><span className="font-medium tabular-nums">{words(values.reduce((sum, value) => sum + value, 0))}</span></span>
      <svg role="img" aria-labelledby={`${id}-months`} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" className="h-12 w-full text-accent">
        <title id={`${id}-months`}>{t('web.settings.people.line.months', { name: t(`web.settings.people.line.${name}`), months: formatList(months.map((month, at) => `${formatMonth(month.month)} ${words(values[at]!)}`), { style: 'narrow' }) })}</title>
        <polyline points={points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} fill="none" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        {end && points.length === 1 && <circle cx={end[0]} cy={end[1]} r={2.75} fill="currentColor" />}
      </svg>
      <span aria-hidden="true" className="flex justify-between text-caption text-secondary"><span>{months[0] && formatMonth(months[0].month, { isShort: true })}</span><span>{months.length > 1 && formatMonth(months.at(-1)!.month, { isShort: true })}</span></span>
    </div>
  )
}

const MONTHS = 6

export function PersonCard({ orgId, userId, heading, hrefOf }: { orgId: string; userId: string; heading: Ref<HTMLHeadingElement>; hrefOf(userId: string): string }) {
  const { t } = useTranslation()
  const { state, reload } = usePerson(orgId, userId)
  // They left, or the organisation stopped showing it while the page was open: the list says so with its next answer
  if (state.status === 'error' && statusOf(state.error) === 404) return null
  const name = state.status === 'ready' ? nameOf(t, state.data.person) : null
  return (
    <section aria-labelledby="people-person-title" aria-busy={state.status === 'loading' || undefined} className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-raised p-4 shadow-lift-1" data-people-person={state.status === 'ready' ? userId : undefined}>
      <h2 id="people-person-title" ref={heading} tabIndex={-1} className="text-label font-semibold wrap-anywhere outline-none">{name === null ? t('web.settings.people.person.title') : t('web.settings.people.person.titleOf', { name })}</h2>
      {state.status === 'loading' && <p className="min-h-20 text-label-sm text-secondary">{t('web.shell.loading')}</p>}
      {state.status === 'error' && (
        <div className="flex flex-col items-start gap-2">
          <ProblemNotice problem={settingsProblem(state.error)} inline />
          <SecondaryButton onClick={reload}>{t('cloud.common.tryAgain')}</SecondaryButton>
        </div>
      )}
      {state.status === 'ready' && (
        <>
          <div className="grid min-w-0 gap-x-8 gap-y-4 sm:grid-cols-3">
            {(['tries', 'releases', 'cost'] as const).map((line) => <MonthsLine key={line} name={line} months={state.data.months.slice(-MONTHS)} />)}
          </div>
          <ShellLink href={hrefOf(userId)} className="inline-flex min-h-8 items-center gap-1.5 self-start text-label-sm font-medium text-accent hover:underline pointer-coarse:min-h-11" data-people-more="">
            {t('web.settings.people.person.all')}<span className="sr-only">: {name}</span><ArrowRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
          </ShellLink>
        </>
      )}
    </section>
  )
}
