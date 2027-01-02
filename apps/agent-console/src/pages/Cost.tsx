/**
 * `areas/<area>/cost`: what the calls of models cost, day by day and by agent, workflow and model. The days stand in the address (docs/agents/console.md).
 * In an area with limits, those that are nearest to their end stand beside it, and `areas/<area>/cost/budgets`, where they all stood before, leads to
 * the page Limits. In one with the reports of its use, the page shows those (`usage/pages/Use.tsx`), and the days when the address asks for them.
 * `areas/<area>/cost/bill` is for whoever compares it with the bill of a maker (`usage/pages/Bill.tsx`).
 */
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { CHOICES, daysOf, MOST_DAYS, periodOf, type Cost as Sum, type Costs, type Period } from '../agents/cost.ts'
import { DayChart } from '../agents/pages/DayChart.tsx'
import { StopButton } from '../agents/pages/StopButton.tsx'
import { maySetStops, useStops } from '../agents/pages/StopsThatHold.tsx'
import { dollarsIn } from '../agents/words.ts'
import { Beside } from '../budgets/pages/Beside.tsx'
import { LimitsCard } from '../budgets/pages/LimitsCard.tsx'
import { stoppedParts } from '../budgets/words.ts'
import { Section } from '../inbox/pages/parts.tsx'
import { withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../state/console.tsx'
import { ANY_MODEL, type Filter } from '../runs/filter.ts'
import { asksForDays } from '../usage/asked.ts'
import { BesideRuns } from '../usage/pages/BesideRuns.tsx'
import { RunsOf } from '../usage/pages/RunsOf.tsx'
import { ToBill } from '../usage/pages/ToBill.tsx'
import { Use } from '../usage/pages/Use.tsx'
import { runsPath } from '../usage/runs.ts'
import { Button } from '../ui/Button.tsx'
import { FIELD } from '../ui/field.ts'
import { Link, LinkButton } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { KnownPart, MayCome, Page } from '../ui/Page.tsx'
import { dayIn } from '../ui/time.ts'
import { useHeard } from '../ui/Voice.tsx'
import type { AreaOfMe, ConsolePageProps } from './index.ts'

/** To add up three months takes the database a second or two. */
const EVERY_MS = 60_000
/** Of agents, workflows or models, before somebody asks for the others. */
const FIRST_ROWS = 20

const BILL = { path: 'cost/bill', load: async () => (await withLateTexts(import('../usage/pages/Bill.tsx'), 'agents.cost', 'agents.stop', 'agents.stop.covers', 'content.kind', 'models.kind', 'usage')).BillPage }

export function Cost(props: ConsolePageProps) {
  const { address } = useConsole()
  const { area, me, rest: [part] } = props
  const isMoved = part === 'budgets' && (area.features?.includes('budgets') ?? false)
  useEffect(() => {
    if (isMoved) address.go(areaPath(area.id, 'limits'), { replace: true, isByPerson: true })
  }, [isMoved])
  if (isMoved) return null
  if (part === 'bill') return <OpenPage page={BILL} {...props} />
  if (!area.features?.includes('usage') || asksForDays(address.query())) return <DaysOfCost {...props} />
  return <Use area={area} me={me} around={(parts) => <AroundUse area={area} {...parts} />} />
}

function AroundUse({ area, report, cards, last }: { area: AreaOfMe; report: ReactNode; cards: ReactNode; last: ReactNode }) {
  const hasLimits = area.features?.includes('budgets') ?? false
  const known = useAnswer('budgets.list', { params: { area: area.id } }, { waits: !hasLimits })
  const isStopped = known.data?.budgets.some((budget) => stoppedParts(budget).length > 0) ?? false
  const card = hasLimits && <LimitsCard area={area} known={known} />
  return (
    <div className="space-y-6">
      {/* what holds something back has to be known before the numbers */}
      {hasLimits && isStopped && <div className="max-w-xl">{card}</div>}
      <NearLimits area={area.id} />
      <div>{report}</div>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        {cards}
        {!isStopped && card}
        {last}
      </div>
    </div>
  )
}

function DaysOfCost({ area, me }: ConsolePageProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  // says which day it is in the area, and is the answer itself when somebody asks for today
  const now = useAnswer('costs.list', { params: { area: area.id } }, { every: EVERY_MS })
  const stops = useStops(area.id)
  const today = now.data?.today
  const period = today === undefined ? null : periodOf(asked, today)
  return (
    <Page
      title={t('agents.cost')}
      known={now}
      actions={
        <div className="flex flex-wrap gap-2 empty:hidden">
          {area.features?.includes('budgets') && <LinkButton to={areaPath(area.id, 'limits')}>{t('problems.to.cost')}</LinkButton>}
          {maySetStops(area.roles) && (
            <span data-tour-at="stop" className="inline-flex">
              <StopButton area={area.id} me={me} targets={[{ covers: 'area', id: null, name: t('agents.stop.covers.area', { name: area.name }), openRuns: null }]} stops={stops} onStopped={() => void stops.refresh()} />
            </span>
          )}
        </div>
      }
    >
      {period !== null && now.data && (
        <WithLimits
          area={area}
          end={
            <p className="text-label text-secondary">
              {t('agents.cost.zone', { zone: now.data.timeZone })} {t('agents.cost.what')}{area.features?.includes('runs') && <> {t('usage.runs.more')}</>}
              {area.features?.includes('usage') && (
                <>
                  {' '}
                  <Link to={areaPath(area.id, 'cost')} className="underline underline-offset-2">
                    {t('usage.toMonths')}
                  </Link>
                </>
              )}{' '}
              <ToBill area={area.id} />
            </p>
          }
        >
          <NearLimits area={area.id} />
          <div>
            <WhichDays key={asked.toString()} area={area.id} today={now.data.today} period={period} asked={asked} />
            {period === 'order' || period === 'long' ? <Notice kind="bad">{t(`agents.cost.${period}`, { most: MOST_DAYS })}</Notice> : <OfPeriod area={area} period={period} today={now.data.today} />}
          </div>
        </WithLimits>
      )}
    </Page>
  )
}

interface AroundCost {
  area: AreaOfMe
  children: ReactNode
  /** Below the cost. */
  end: ReactNode
}

const WithLimits = (props: AroundCost) => (props.area.features?.includes('budgets') ? <BesideLimits {...props} /> : <AroundTheCost {...props} />)

/** What holds something back has to be known first, so on a narrow page it stands above the cost. */
function BesideLimits({ area, children, end }: AroundCost) {
  const known = useAnswer('budgets.list', { params: { area: area.id } })
  const isStopped = known.data?.budgets.some((budget) => stoppedParts(budget).length > 0) ?? false
  const card = <LimitsCard area={area} known={known} />
  return (
    <Beside first={isStopped && card} hasFirst={isStopped} after={!isStopped && card}>
      {children}
      {end}
    </Beside>
  )
}

function AroundTheCost({ children, end }: AroundCost) {
  return (
    <div className="max-w-3xl space-y-8">
      {children}
      {end}
    </div>
  )
}

function NearLimits({ area }: { area: string }) {
  const { t } = useTexts()
  const known = useAnswer('agents.list', { params: { area }, query: { only: 'limits' } })
  const { data } = known
  if (!data) return <MayCome known={known} />
  if (data.found === 0) return null
  return (
    <Notice kind="bad" title={t('agents.cost.limits', { count: data.found })}>
      <ul className="mt-1 list-disc ps-5">
        {data.agents.slice(0, FIRST_ROWS).map((agent) => (
          <li key={`${agent.package}/${agent.id}`} className="break-words">
            <Link to={areaPath(area, 'agents', agent.package, agent.id)} className="font-medium underline underline-offset-2">
              {visible(agent.title)}
            </Link>{' '}
            ({visible(agent.packageTitle)}): {t(agent.problems.includes('limit_full') ? 'agents.problem.limit_full' : 'agents.problem.limit_near')}
          </li>
        ))}
      </ul>
      {data.found > FIRST_ROWS && (
        <Link to={`${areaPath(area, 'agents')}?only=limits`} className="font-medium underline underline-offset-2">
          {t('agents.cost.limits.all')}
        </Link>
      )}
    </Notice>
  )
}

function WhichDays({ area, today, period, asked }: { area: string; today: string; period: Period | 'order' | 'long'; asked: URLSearchParams }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const [from, to] = typeof period === 'string' ? [asked.get('from') ?? '', asked.get('to') ?? ''] : [period.from, period.to]
  const show = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const days = Object.fromEntries((['from', 'to'] as const).map((name) => [name, String(form.get(name))]).filter(([, day]) => day !== ''))
    address.go(`${areaPath(area, 'cost')}?${new URLSearchParams(days).toString()}`)
  }
  return (
    <div className="mb-6 flex flex-wrap items-end gap-x-6 gap-y-3">
      <nav aria-label={t('agents.cost.choices')} className="flex flex-wrap gap-x-4 gap-y-1 text-label">
        {CHOICES.map((days) => {
          const isShown = typeof period !== 'string' && period.choice === days
          return (
            <Link key={days} to={`${areaPath(area, 'cost')}?days=${days}`} aria-current={isShown ? 'true' : undefined} className={`inline-flex min-h-8 items-center underline-offset-4 pointer-coarse:min-h-11 ${isShown ? 'font-semibold underline decoration-2' : 'hover:underline'}`}>
              {t(days === 1 ? 'agents.cost.today' : 'agents.cost.days', { count: days })}
            </Link>
          )
        })}
      </nav>
      <form onSubmit={show} className="flex flex-wrap items-end gap-3 text-label">
        {(['from', 'to'] as const).map((name) => (
          <label key={name}>
            <span className="mb-1 block text-secondary">{t(`agents.cost.${name}`)}</span>
            <input type="date" name={name} defaultValue={name === 'from' ? from : to} max={today} className={FIELD} />
          </label>
        ))}
        <Button type="submit">{t('agents.cost.show')}</Button>
      </form>
    </div>
  )
}

function OfPeriod({ area, period, today }: { area: AreaOfMe; period: Period; today: string }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const { from, to, choice } = period
  const known = useAnswer('costs.list', { params: { area: area.id }, ...(choice !== 1 && { query: { from, to } }) }, { every: EVERY_MS })
  const { data } = known
  useHeard(() => (data ? t('agents.cost.shown', { from: dayIn(language, from), to: dayIn(language, to), amount: dollarsIn(language, data.total.costUsd) }) : ''), { when: `${from} ${to}` })
  const days = useMemo(() => daysOf({ from, to }), [from, to])
  const byDay = useMemo(() => new Map(data?.days.map((day) => [day.day, day])), [data])
  const runsOf = (filter?: Filter | null, day?: string): string | null => runsPath(area, day === undefined ? { from, to } : { from: day, to: day }, filter)
  const dayPath = (day: string): string => `${areaPath(area.id, 'cost')}?${day === today ? 'days=1' : new URLSearchParams({ from: day, to: day }).toString()}`
  return (
    <>
      <KnownPart known={known}>
        {data && (
          <div className="space-y-8">
            <Total from={from} to={to} total={data.total} toRuns={runsOf()} />
            {data.total.calls > 0 && (
              <>
                {days.length > 1 && (
                  <Section title={t('agents.cost.byDay')}>
                    <DayChart days={days} costs={byDay} onDay={(day) => address.go(dayPath(day))} />
                    <DayTable days={data.days} dayPath={dayPath} runsOf={(day) => runsOf(undefined, day)} />
                  </Section>
                )}
                <Shares title={t('agents.cost.byAgent')} total={data.total} rows={data.agents.map((row) => ({ ...row, key: `${row.package}/${row.agent}`, name: visible(row.title ?? row.agent), of: row.package, to: row.title === null ? null : areaPath(area.id, 'agents', row.package, row.agent), toRuns: runsOf(row.agent ? { package: row.package, agent: row.agent } : null) }))} />
                <Shares title={t('agents.cost.byWorkflow')} total={data.total} rows={data.workflows.map((row) => ({ ...row, key: `${row.package}/${row.workflow}`, name: visible(row.title ?? row.workflow), of: row.package, to: null, toRuns: runsOf({ model: ANY_MODEL, package: row.package, workflow: row.workflow }) }))} />
                <Shares title={t('agents.cost.byModel')} total={data.total} rows={data.models.map((row) => ({ ...row, key: `${row.connection}/${row.model}`, name: row.model === null ? t('agents.cost.noModel') : visible(row.model), of: row.connection, to: null, toRuns: runsOf(row.model === null ? null : { model: `${row.connection}/${row.model}` }) }))} />
              </>
            )}
            <BesideRuns area={area} from={from} to={to} />
          </div>
        )}
      </KnownPart>
    </>
  )
}

function Total({ from, to, total, toRuns }: { from: string; to: string; total: Sum; toRuns: string | null }) {
  const { t, language } = useTexts()
  return (
    <section aria-label={t('agents.cost.total')} data-tour-at="spent">
      <p className="text-label text-secondary">{from === to ? dayIn(language, from) : `${dayIn(language, from)} – ${dayIn(language, to)}`}</p>
      {total.calls === 0 ? (
        <Notice>{t('agents.cost.none')}</Notice>
      ) : (
        <>
          <p className="text-title break-words">{dollarsIn(language, total.costUsd)}</p>
          <p className="text-label text-secondary">
            <Counts of={total} name={t('agents.cost.total')} to={toRuns} />
          </p>
        </>
      )}
      {total.callsWithoutPrice > 0 && (
        <div className="mt-3">
          <Notice kind="bad" title={t('agents.cost.noPrice', { count: total.callsWithoutPrice })}>
            <p>{t('agents.cost.noPrice.more')}</p>
          </Notice>
        </div>
      )}
    </section>
  )
}

/** `3 runs · 12 calls of models · 4,500 tokens in, 300 out` */
function Counts({ of: { runs, calls, tokensIn, tokensOut }, name, to }: { of: Sum; name: string; to: string | null }) {
  const { t } = useTexts()
  return (
    <>
      <RunsOf runs={runs} to={to} of={name} isSaid /> · {[t('agents.cost.calls', { count: calls }), t('agents.cost.tokens', { in: tokensIn, out: tokensOut })].join(' · ')}
    </>
  )
}

/** The newest day first. Days on which no model was called are not in it. */
function DayTable({ days, dayPath, runsOf }: { days: Costs['days']; dayPath(day: string): string; runsOf(day: string): string | null }) {
  const { t, language } = useTexts()
  return (
    <details className="mt-3 text-label">
      <summary className="inline-flex min-h-8 cursor-pointer items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('agents.cost.table')}</summary>
      <table className="mt-2 w-full border-collapse rounded-lg border bg-paper tabular-nums">
        <thead className="text-start text-secondary">
          <tr>
            <th scope="col" className="px-3 py-2 text-start font-normal">{t('agents.cost.table.day')}</th>
            <th scope="col" className="px-3 py-2 text-end font-normal">{t('agents.cost')}</th>
            <th scope="col" className="px-3 py-2 text-end font-normal">{t('agents.cost.table.runs')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-subtle border-t border-subtle">
          {days.toReversed().map(({ day, costUsd, runs }) => (
            <tr key={day}>
              <th scope="row" className="px-3 py-2 text-start font-normal">
                <Link to={dayPath(day)} className="underline underline-offset-2">
                  {dayIn(language, day)}
                </Link>
              </th>
              <td className="px-3 py-2 text-end">{dollarsIn(language, costUsd)}</td>
              <td className="px-3 py-2 text-end">
                <RunsOf runs={runs} to={runsOf(day)} of={dayIn(language, day)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  )
}

interface Share extends Sum {
  key: string
  name: string
  /** The package, or the connection of a model. */
  of: string | null
  to: string | null
  toRuns: string | null
}

function Shares({ title, total, rows }: { title: string; total: Sum; rows: readonly Share[] }) {
  const { t, language } = useTexts()
  const [isAll, setAll] = useState(false)
  const whole = Number(total.costUsd)
  const shown = isAll ? rows : rows.slice(0, FIRST_ROWS)
  return (
    <Section title={title}>
      <ul className="divide-y divide-subtle rounded-lg border bg-paper">
        {shown.map((row) => (
          <li key={row.key} className="px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <p className="min-w-0 break-words">
                <Name to={row.to}>{row.name}</Name>
                {row.of !== null && <span className="text-label text-secondary"> · {visible(row.of)}</span>}
              </p>
              <p className="font-medium tabular-nums">{dollarsIn(language, row.costUsd)}</p>
            </div>
            <div aria-hidden className="my-1 h-1.5 overflow-hidden rounded-full bg-fill-selected">
              <div className="h-full rounded-e-full bg-accent-solid" style={{ width: `${whole > 0 ? (Number(row.costUsd) / whole) * 100 : 0}%` }} />
            </div>
            <p className="text-label text-secondary">
              <Counts of={row} name={row.name} to={row.toRuns} />
            </p>
            {row.callsWithoutPrice > 0 && <p className="text-label font-medium text-destructive">{t('agents.cost.noPrice.row', { count: row.callsWithoutPrice })}</p>}
          </li>
        ))}
      </ul>
      {shown.length < rows.length && (
        <Button className="mt-3" onClick={() => setAll(true)}>
          {t('agents.cost.all', { count: rows.length })}
        </Button>
      )}
    </Section>
  )
}

function Name({ to, children }: { to: string | null; children: ReactNode }) {
  if (to === null) return <span className="font-medium">{children}</span>
  return (
    <Link to={to} className="font-medium underline-offset-2 hover:underline">
      {children}
    </Link>
  )
}
