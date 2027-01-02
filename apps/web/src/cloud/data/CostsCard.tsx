/** What our questions cost a database (ACR-9): by the day, and by the person. Whoever looks after it sees everybody, and everybody else sees themselves. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ChartColumn } from 'lucide-react'
import type { DataConnection, DataCosts } from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat, formatDollars, formatNumber } from '../../format'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { FIELD, FOCUS } from '../looks'
import { useAnswer } from '../use-answer'
import { NotRead } from './parts'
import { inOneLine, timeOf } from './plan'
import { sizeOf } from './words'

const REREAD_MS = 30_000
const RANGES = [7, 30, 90] as const
type Line = Omit<DataCosts['days'][number], 'day'>

const dayText = (day: string): string => dateTimeFormat(activeLanguage(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`))
/** 4 ms, 0.2 s, 47 s, 12 min and 3.5 h. */
export function workOf(seconds: number, t: TFunction): string {
  if (seconds < 60) return seconds === 0 ? t('web.data.costs.noWork') : timeOf(seconds * 1_000, t)
  return seconds < 3_600 ? t('web.data.costs.minutes', { number: formatNumber(Math.round(seconds / 6) / 10) }) : t('web.data.costs.hours', { number: formatNumber(Math.round(seconds / 360) / 10) })
}
const wordsOfLine = ({ questions, refused, bytes, usd, calls }: Line, t: TFunction): string[] => [
  t('web.data.costs.questions', { count: questions, number: formatNumber(questions) }),
  refused > 0 && t('web.data.costs.refused', { count: refused, number: formatNumber(refused) }),
  bytes !== null && t('web.data.plan.read', { size: sizeOf(bytes) }),
  calls !== null && calls > 0 && t('web.data.plan.calls', { count: calls, number: formatNumber(calls) }),
  usd !== null && formatDollars(usd),
].filter((words) => words !== false)
const add = (one: number | null, other: number | null): number | null => (one === null ? other : one + (other ?? 0))
export const sumOf = (lines: readonly Line[]): Line => lines.reduce<Line>((sum, one) => ({
  questions: sum.questions + one.questions, refused: sum.refused + one.refused, seconds: sum.seconds + one.seconds, bytes: add(sum.bytes, one.bytes), usd: add(sum.usd, one.usd), calls: add(sum.calls, one.calls),
}), { questions: 0, refused: 0, seconds: 0, bytes: null, usd: null, calls: null })

export function CostsCard({ connection: { id: connectionId } }: { connection: DataConnection }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const [days, setDays] = useState<(typeof RANGES)[number]>(30)
  const read = useAnswer(`${connectionId}|${days}`, async (signal) => ({ days, costs: (await platform.call('data.costs', { params: { orgId, connectionId }, query: { days } }, { signal })).costs }))
  usePeriodicRefresh(read.again, REREAD_MS)
  const costs = read.value?.costs ?? null
  return (
    <SettingsCard
      id="data-costs" title={t('web.data.costs.title')} icon={ChartColumn} subtitle={t(costs?.of === 'me' ? 'web.data.costs.aboutMe' : 'web.data.costs.about')}
      toolbar={(
        <select aria-label={t('web.data.costs.range')} value={days} onChange={({ target }) => setDays(Number(target.value) as (typeof RANGES)[number])} className={`${FIELD} h-9 max-sm:h-11`} data-costs-range="">
          {RANGES.map((one) => <option key={one} value={one}>{t('web.data.costs.days', { count: one, number: formatNumber(one) })}</option>)}
        </select>
      )}
    >
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={read.again} />}
      {costs === null && read.error === null && <p role="status" className="text-label text-secondary">{t('web.data.reading')}</p>}
      {costs && <div className={`flex min-w-0 flex-col gap-4 ${read.value!.days === days ? '' : 'opacity-60'}`} aria-busy={read.value!.days === days ? undefined : true}><Costs costs={costs} /></div>}
    </SettingsCard>
  )
}

function Costs({ costs: { of, days, people } }: { costs: DataCosts }) {
  const { t } = useTranslation()
  const all = sumOf(days)
  if (all.questions + all.refused === 0) return <p className="text-label text-secondary" data-costs-none="">{t('web.data.costs.none')}</p>
  return (
    <>
      <p className="text-label wrap-anywhere" data-costs-all=""><strong className="font-semibold">{t('web.data.costs.work', { time: workOf(all.seconds, t) })}</strong> {inOneLine(wordsOfLine(all, t))}</p>
      <Days days={days} />
      {(of === 'everyone' || people.length > 1) && <People people={people} />}
    </>
  )
}

/** The work of each day. The same numbers stand in the table below it. */
function Days({ days }: { days: DataCosts['days'] }) {
  const { t } = useTranslation()
  const [pointed, setPointed] = useState<number | null>(null)
  const most = Math.max(...days.map(({ seconds }) => seconds))
  const at = days[pointed ?? days.length - 1] ?? days.at(-1)!
  const every = Math.ceil(days.length / 6)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="min-h-[2lh] text-label-sm" data-costs-at={at.day}><span className="text-secondary">{dayText(at.day)}</span>{' '}<strong className="font-semibold">{workOf(at.seconds, t)}</strong>{' '}{inOneLine(wordsOfLine(at, t))}</p>
      {most > 0 && (
        <>
          <div aria-hidden="true" className="flex h-24 min-w-0 items-stretch border-b border-foreground/30" onPointerLeave={(event) => event.pointerType !== 'touch' && setPointed(null)} data-costs-bars="">
            {days.map(({ day, seconds }, n) => (
              <div key={day} className={`flex min-w-0 flex-1 flex-col items-center justify-end rounded-t-md ${pointed === n ? 'bg-fill-hover' : ''}`} onPointerEnter={() => setPointed(n)} onPointerDown={() => setPointed(n)}>
                {seconds > 0 && <div className="w-[70%] max-w-6 rounded-t-[3px] bg-accent" style={{ height: `max(3px, ${(seconds / most) * 100}%)` }} />}
              </div>
            ))}
          </div>
          <div aria-hidden="true" className="flex min-w-0 text-caption text-secondary">
            {days.map(({ day }, n) => <span key={day} className="flex min-w-0 flex-1 justify-center overflow-visible whitespace-nowrap">{(days.length - 1 - n) % every === 0 && n >= every / 2 ? dayText(day) : ''}</span>)}
          </div>
        </>
      )}
      <ByDay days={days} />
    </div>
  )
}

function ByDay({ days }: { days: DataCosts['days'] }) {
  const { t } = useTranslation()
  const id = useId()
  const asked = days.filter(({ questions, refused }) => questions + refused > 0).toReversed()
  return (
    <details className="min-w-0 text-label-sm" data-costs-table="">
      <summary className={`w-fit cursor-pointer rounded-sm py-1 text-accent max-sm:min-h-11 ${FOCUS}`}>{t('web.data.costs.asTable')}</summary>
      <div className={`max-w-full overflow-x-auto rounded-sm ${FOCUS}`} tabIndex={0} role="region" aria-labelledby={id}>
        <table className="w-full whitespace-nowrap">
          <caption id={id} className="sr-only">{t('web.data.costs.byDay')}</caption>
          <Head first={t('web.data.costs.day')} />
          <tbody>{asked.map(({ day, ...line }) => <Cells key={day} name={dayText(day)} line={line} />)}</tbody>
        </table>
      </div>
    </details>
  )
}

function People({ people }: { people: DataCosts['people'] }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className={`max-w-full overflow-x-auto rounded-sm text-label-sm ${FOCUS}`} tabIndex={0} role="region" aria-labelledby={id} data-costs-people="">
      <table className="w-full whitespace-nowrap">
        <caption id={id} className="pb-1 text-start font-semibold">{t('web.data.costs.byPerson')}</caption>
        <Head first={t('web.data.costs.person')} />
        <tbody>
          {people.map(({ is, person, ...line }, n) => (
            <Cells key={`${is}|${person?.id ?? n}`} line={line} name={is === 'programs' ? t('web.data.costs.programs') : is === 'others' ? t('web.data.costs.others') : (person?.name ?? t('web.data.record.gone'))} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

const HEADS = ['questions', 'work', 'read', 'usd'] as const
function Head({ first }: { first: string }) {
  const { t } = useTranslation()
  return (
    <thead>
      <tr className="border-b border-border text-secondary">
        <th scope="col" className="py-1.5 pe-3 text-start font-medium">{first}</th>
        {HEADS.map((name) => <th key={name} scope="col" className="py-1.5 ps-3 text-end font-medium">{t(`web.data.costs.head.${name}`)}</th>)}
      </tr>
    </thead>
  )
}
function Cells({ name, line: { questions, seconds, bytes, usd } }: { name: string; line: Line }) {
  const { t } = useTranslation()
  return (
    <tr className="border-b border-border last:border-0">
      <th scope="row" className="max-w-64 py-1.5 pe-3 text-start font-normal whitespace-normal wrap-anywhere" dir="auto">{name}</th>
      {[formatNumber(questions), workOf(seconds, t), bytes === null ? '–' : sizeOf(bytes), usd === null ? '–' : formatDollars(usd)].map((value, n) => <td key={n} className="py-1.5 ps-3 text-end tabular-nums">{value}</td>)}
    </tr>
  )
}
