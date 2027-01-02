/**
 * The calls that a system takes in a day are there for the whole company: how many of them this Runtime has made today and on the days before, which workflows
 * made them, how many it may make, and what the system itself says about the calls of everybody (docs/agents/connections.md#the-calls-of-a-day).
 */
import { useId } from 'react'
import type { Answer } from '../../api/client.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Bar } from '../../ui/Bar.tsx'
import { Button } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { dayIn, momentIn } from '../../ui/time.ts'
import { isUsedUp, stopsAt } from '../words.ts'

const EVERY_MS = 30_000
const CELL = 'px-1.5 py-1.5 sm:px-3'

export interface CallsCardProps {
  area: { id: string }
  name: string
}
type Calls = Answer<'connections.calls'>

export function CallsCard({ area, name }: CallsCardProps) {
  const { t } = useTexts()
  const id = useId()
  const known = useAnswer('connections.calls', { params: { area: area.id, connection: name } }, { every: EVERY_MS })
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-3`}>
      <div>
        <h2 id={id} className="text-title">
          {t('dayCalls.title')}
        </h2>
        <p className="text-label text-secondary">{t('dayCalls.what')}</p>
      </div>
      <KnownPart known={known}>{known.data && known.data.days.length > 0 && <Today calls={known.data} id={id} />}</KnownPart>
    </section>
  )
}

function Today({ calls, id }: { calls: Calls; id: string }) {
  const { t, language } = useTexts()
  const [isOpen, setOpen] = useOpened('the calls of the days before', false)
  const { perDay, keptForOthers, company, timeZone, days, today } = calls
  const made = days[0]!.calls
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  const used = isUsedUp(calls)
  return (
    <div className="space-y-3 text-label">
      {used !== null && <Notice kind="bad" title={t(`dayCalls.over.${used}`)}>{t(used === 'own' ? 'dayCalls.over.own.more' : 'dayCalls.over.others.more')}</Notice>}
      <div className="space-y-1">
        <p>{perDay === null ? t('dayCalls.today', { count: made, calls: number(made) }) : t('dayCalls.today.of', { count: perDay, calls: number(made), all: number(perDay) })}</p>
        {perDay !== null && <Bar label={t('dayCalls.today.bar')} value={made} max={perDay} className="max-w-md" />}
        {perDay === null && <p className="text-secondary">{t('dayCalls.noLimit')}</p>}
      </div>
      {company && (
        <div className="space-y-1">
          <p>{t('dayCalls.company', { used: number(company.used), all: number(company.all), at: momentIn(language, Date.parse(company.at), timeZone) })}</p>
          <Bar label={t('dayCalls.company.bar')} value={company.used} max={company.all} className="max-w-md" />
          {keptForOthers !== null && keptForOthers > 0 && <p className="text-secondary">{t('dayCalls.company.kept', { from: number(stopsAt(company.all, keptForOthers)) })}</p>}
        </div>
      )}
      {today.length > 0 && (
        <div>
          <h3 id={`${id}-who`} className="font-medium">
            {t('dayCalls.who')}
          </h3>
          <ul aria-labelledby={`${id}-who`} className="divide-y divide-subtle">
            {today.map(({ package: of, workflow, title, calls: count }) => (
              <li key={`${of ?? ''} ${workflow ?? ''}`} className="flex justify-between gap-x-4 py-1.5">
                <span className="min-w-0 wrap-anywhere">{workflow === null ? t('dayCalls.who.none') : visible(title ?? workflow)}</span>
                <span className="shrink-0 tabular-nums">{number(count)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Button aria-expanded={isOpen} aria-controls={`${id}-days`} onClick={() => setOpen(!isOpen)}>
        {t('dayCalls.before')}
      </Button>
      <div id={`${id}-days`} hidden={!isOpen}>
        {isOpen && <Before calls={calls} number={number} />}
      </div>
    </div>
  )
}

/** The days, with a bar behind each number: a day that stands out is seen without reading. */
function Before({ calls: { days }, number }: { calls: Calls; number(value: number): string }) {
  const { t, language } = useTexts()
  const most = Math.max(1, ...days.map(({ calls }) => calls))
  const hasCompany = days.some(({ company }) => company !== null)
  return (
    <table className="w-full border-collapse tabular-nums">
      <caption className="sr-only">{t('dayCalls.before')}</caption>
      <thead className="text-secondary">
        <tr>
          <th scope="col" className={`${CELL} text-start font-normal`}>{t('dayCalls.before.day')}</th>
          <th scope="col" className={`${CELL} text-start font-normal`}>{t('dayCalls.before.calls')}</th>
          {hasCompany && <th scope="col" className={`${CELL} text-start font-normal`}>{t('dayCalls.before.company')}</th>}
        </tr>
      </thead>
      <tbody className="divide-y divide-subtle border-t border-subtle">
        {days.map(({ day, calls, company }) => (
          <tr key={day}>
            <th scope="row" className={`${CELL} text-start font-normal`}>{dayIn(language, day)}</th>
            <td className={CELL}>
              {number(calls)}
              <span aria-hidden className="mt-0.5 block h-1 rounded-sm bg-(--accent-solid)" style={{ width: `${(calls / most) * 100}%` }} />
            </td>
            {hasCompany && <td className={CELL}>{company === null ? '–' : t('dayCalls.before.of', { used: number(company.used), all: number(company.all) })}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
