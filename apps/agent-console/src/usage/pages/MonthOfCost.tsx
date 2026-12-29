/**
 * `areas/<area>/cost` in an area with the reports of its use (docs/agents/usage.md): what a month cost, by agent, workflow, model, person or cost
 * centre, beside the month before, with the file for finance and the address for its program. The month and the grouping stand in the address.
 */
import { type ReactNode, type RefObject, useDeferredValue, useRef, useState } from 'react'
import { StopButton } from '../../agents/pages/StopButton.tsx'
import { maySetStops, useStops } from '../../agents/pages/StopsThatHold.tsx'
import { dollarsIn } from '../../agents/words.ts'
import { addressOf } from '../../api/client.ts'
import type { AreaOfMe, ConsolePageProps } from '../../pages/index.ts'
import { maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useNow, usePlace, useTexts } from '../../state/console.tsx'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { separatorFor } from '../../ui/spreadsheet.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { RunsOf } from './RunsOf.tsx'
import { daysOfMonth, filterOfLine, runsPath } from '../runs.ts'
import { type Asked, askedOf, type By, BY, costs, maySeePeople, monthIn, monthNow, monthsFor, nameOf, queryOf, type Report, shareOf, shortMonthIn, tokensIn, usdIn } from '../report.ts'

const EVERY_MS = 60_000
/** A month that is over does not change any more. */
const OVER_EVERY_MS = 3_600_000
/** Before somebody asks for the others. */
const FIRST_ROWS = 20

export interface MonthProps extends Pick<ConsolePageProps, 'area' | 'me'> {
  /** What stands around the month: the budgets, and `beside` with them. */
  around(parts: { month: ReactNode; beside: ReactNode; end: ReactNode }): ReactNode
}

export function MonthOfCost({ area, me, around }: MonthProps) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  usePlace()
  const query = address.query()
  // an address from somebody who may see the people of this area
  const isClosed = askedOf(query).by === 'person' && !maySeePeople(area)
  const asked: Asked = isClosed ? { ...askedOf(query), by: 'agent' } : askedOf(query)
  const isLate = useRef(false)
  const known = useAnswer('usage.get', { params: { area: area.id }, query: { by: asked.by, ...(asked.month !== null && { month: asked.month }) } }, { every: isLate.current ? OVER_EVERY_MS : EVERY_MS })
  const { data } = known
  isLate.current = data?.isOver === true
  // what is asked for stays above the table while the next answer is on its way
  const last = useRef<Report | null>(null)
  if (data) last.current = data
  const stops = useStops(area.id)
  const box = useRef<HTMLHeadingElement>(null)
  useHeard(() => (data ? t('usage.shown', { month: monthIn(language, data.month), by: t(`usage.by.${asked.by}`), amount: dollarsIn(language, data.total.costUsd) }) : null), { when: queryOf(asked) })
  const file = address.base + addressOf('usage.get', { area: area.id }, { month: data?.month, by: asked.by, format: 'csv', language, separator: separatorFor(language) })
  return (
    <Page
      title={t('agents.cost')}
      actions={
        <div className="flex flex-wrap gap-2">
          {!isClosed && data?.isComplete && data.total.calls > 0 ? (
            <ButtonLink href={file} download>
              {t('usage.save')}
            </ButtonLink>
          ) : (
            <Button disabled>{t('usage.save')}</Button>
          )}
          <Button onClick={() => box.current?.focus()}>{t('usage.programs')}</Button>
          {maySetStops(area.roles) && (
            <span data-tour-at="stop" className="inline-flex">
              <StopButton area={area.id} me={me} targets={[{ covers: 'area', id: null, name: t('agents.stop.covers.area', { name: area.name }), openRuns: null }]} stops={stops} onStopped={() => void stops.refresh()} />
            </span>
          )}
        </div>
      }
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t(area.features?.includes('budgets') ? 'usage.what.budgets' : 'usage.what')}</p>
      {last.current && <Choice area={area} asked={asked} chosen={isClosed ? null : asked.by} report={last.current} />}
      {around({
        month: isClosed ? <Notice>{t('usage.people.closed')}</Notice> : <KnownPart known={known}>{data && <OfMonth key={queryOf(asked)} area={area} asked={asked} report={data} />}</KnownPart>,
        beside: <ForPrograms area={area} heading={box} asked={asked} month={data?.month ?? last.current?.month ?? null} />,
        end: last.current && (
          <p className="text-label text-secondary">
            {t('usage.zone', { zone: last.current.timeZone })} {t('usage.counted')}{' '}
            <Link to={`${areaPath(area.id, 'cost')}?days=30`} className="underline underline-offset-2">
              {t('usage.toDays')}
            </Link>
          </p>
        ),
      })}
    </Page>
  )
}

function Choice({ area, asked, chosen, report }: { area: AreaOfMe; asked: Asked; chosen: By | null; report: Report }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const now = useNow()
  const go = (more: Partial<Asked>): void => address.go(`${areaPath(area.id, 'cost')}?${queryOf({ ...asked, ...more })}`)
  const options = BY.filter((by) => by !== 'person' || maySeePeople(area)).map((id) => ({ id, name: t(`usage.by.${id}`) }))
  return (
    <div className="mb-4 flex max-w-6xl flex-wrap items-center gap-3">
      <label className="text-label">
        <span className="sr-only">{t('usage.month')}</span>
        <select className={FIELD} value={asked.month ?? report.month} onChange={(event) => go({ month: event.target.value })}>
          {monthsFor({ months: report.months, month: asked.month ?? report.month }, monthNow(now, report.timeZone)).map((month) => (
            <option key={month} value={month}>
              {monthIn(language, month)}
            </option>
          ))}
        </select>
      </label>
      <Segments label={t('usage.by')} field="by" options={options} chosen={chosen} onChoose={(by) => go({ by })} />
      <p className="text-label text-secondary sm:ms-auto">{t('usage.kept', { count: report.keptMonths })}</p>
    </div>
  )
}

function OfMonth({ area, asked: { by }, report }: { area: AreaOfMe; asked: Asked; report: Report }) {
  const texts = useTexts()
  const { t, language } = texts
  const [isAll, setAll] = useState(false)
  const [wanted, setWanted] = useState('')
  const looked = useDeferredValue(wanted).trim().toLocaleLowerCase(language)
  const { total, before } = report
  const rows = report.lines.filter(costs).map((line) => ({ line, ...nameOf(texts, by, line) }))
  const found = looked === '' ? rows : rows.filter(({ name, of, line }) => `${name} ${of} ${line.payer?.email ?? ''}`.toLocaleLowerCase(language).includes(looked))
  const shown = isAll ? found : found.slice(0, FIRST_ROWS)
  const mayChange = area.features?.includes('settings') && maySee({ needs: 'settings.set' }, area.roles)
  const days = daysOfMonth(report.month)
  const isWithoutCentres = by === 'cost_centre' && rows.length > 0 && rows.every(({ key }) => key === '')
  return (
    <div data-tour-at="spent" className="space-y-4">
      {!report.isComplete && <Notice title={t('usage.counts')}>{t('usage.counts.more')}</Notice>}
      {total.callsWithoutPrice > 0 && (
        <Notice kind="bad" title={t('agents.cost.noPrice', { count: total.callsWithoutPrice })}>
          {t('agents.cost.noPrice.more')}
        </Notice>
      )}
      {by === 'person' && report.people === 'off' && <Notice>{t('usage.people.off')}</Notice>}
      {isWithoutCentres && (
        <Notice>
          {t(mayChange ? 'usage.noCentres.you' : 'usage.noCentres')}{' '}
          {mayChange && (
            <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
              {t('usage.noCentres.to')}
            </Link>
          )}
        </Notice>
      )}
      {rows.length === 0 ? (
        <Notice title={t('usage.none', { month: monthIn(language, report.month) })}>{t(report.isOver ? 'usage.none.over' : 'usage.none.now')}</Notice>
      ) : (
        <>
          {rows.length > FIRST_ROWS && (
            <label className="block text-label">
              <span className="mb-1 block text-secondary">{t('usage.find')}</span>
              <input type="search" autoComplete="off" value={wanted} onChange={(event) => setWanted(event.target.value)} className={`${FIELD} w-full max-w-sm`} />
            </label>
          )}
          <Table
            label={t('usage.table', { month: monthIn(language, report.month), by: t(`usage.by.${by}`) })}
            columns={[
              { id: 'name', name: t(`usage.name.${by}`) },
              { id: 'runs', name: t('agents.cost.table.runs'), className: 'sm:text-end' },
              { id: 'tokens', name: t('usage.tokens') },
              { id: 'usd', name: 'USD', className: 'sm:text-end' },
              { id: 'share', name: t('usage.share'), className: 'sm:w-28' },
            ]}
          >
            {shown.map(({ line, key, name, of, agent }) => (
              <Row key={key}>
                <RowName className="@max-xl:mb-1">
                  {agent ? (
                    <Link to={areaPath(area.id, 'agents', agent.package, agent.id)} className="font-medium underline-offset-2 hover:underline">
                      {name}
                    </Link>
                  ) : (
                    <span className="font-medium">{name}</span>
                  )}
                  {of !== '' && <span className="text-secondary"> · {of}</span>}
                  {line.callsWithoutPrice > 0 && <span className="block font-medium text-destructive">{t('agents.cost.noPrice.row', { count: line.callsWithoutPrice })}</span>}
                  {line.across && <Across across={line.across} />}
                </RowName>
                <Numbers sums={line} runs={<RunsOf runs={line.runs} to={runsPath(area, days, filterOfLine(by, line))} of={name} />} before={before && { month: before.month, costUsd: line.before?.costUsd ?? '0' }} />
                <Cell of="share">
                  <span className="sm:sr-only">{share(language, shareOf(line, total))}</span>
                  <span aria-hidden className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-fill-selected @max-xl:mt-1">
                    <span className="block h-full rounded-e-full bg-accent-solid" style={{ width: `${shareOf(line, total)}%` }} />
                  </span>
                </Cell>
              </Row>
            ))}
            {shown.length === 0 && (
              <Row>
                <td role="cell" colSpan={5} className="border-0 px-4 py-3 text-secondary @max-xl:block @max-xl:p-0">
                  {t('usage.find.nothing')}
                </td>
              </Row>
            )}
            <Row data-total="">
              <RowName className="font-semibold @max-xl:mb-1">{t('agents.cost.total')}</RowName>
              <Numbers sums={total} runs={<RunsOf runs={total.runs} to={runsPath(area, days)} of={t('agents.cost.total')} />} before={before} />
              <td role="cell" className="border-0 p-0 @max-xl:hidden" />
            </Row>
          </Table>
          {shown.length < found.length && <Button onClick={() => setAll(true)}>{t('agents.cost.all', { count: found.length })}</Button>}
          {rows.some(({ line }) => (line.across?.others.length ?? 0) > 0) && <p className="text-label text-secondary">{t('usage.across.once')}</p>}
          {area.features?.includes('runs') && <p className="text-label text-secondary">{t('usage.runs.more')}</p>}
          {rows.reduce((sum, { line }) => sum + line.runs, 0) > total.runs && <p className="text-label text-secondary">{t('usage.runsOfBoth')}</p>}
        </>
      )}
    </div>
  )
}

/** What a package has used of others, and what others have used of it. */
function Across({ across: { others, calledBy } }: { across: NonNullable<Report['lines'][number]['across']> }) {
  const { t, language } = useTexts()
  const say = (key: 'usage.across.in' | 'usage.across.for', list: typeof others) =>
    list.length > 0 && <span className="block text-label-sm text-secondary">{t(key, { list: listOf(list.map(({ package: name, title, costUsd }) => t('usage.across.one', { package: visible(title ?? name), amount: dollarsIn(language, costUsd) }))) })}</span>
  const listOf = (items: readonly string[]): string => new Intl.ListFormat(language).format(items)
  return (
    <>
      {say('usage.across.in', others)}
      {say('usage.across.for', calledBy)}
    </>
  )
}

const share = (language: string, percent: number): string => new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 }).format(percent / 100)

function Numbers({ sums, runs, before }: { sums: Pick<Report['total'], 'runs' | 'tokensIn' | 'tokensCached' | 'tokensOut' | 'costUsd'>; runs: ReactNode; before: { month: string; costUsd: string } | null }) {
  const { t, language } = useTexts()
  return (
    <>
      <Cell of="runs" className="whitespace-nowrap tabular-nums @xl:text-end">
        {runs}
      </Cell>
      <Cell of="tokens" className="tabular-nums lg:whitespace-nowrap">
        <span className="whitespace-nowrap">{tokensIn(language, sums.tokensIn)} /</span> <span className="whitespace-nowrap">{tokensIn(language, sums.tokensOut)}</span>
        {sums.tokensCached > 0 && <span className="block text-label-sm text-secondary">{t('usage.cached', { tokens: tokensIn(language, sums.tokensCached) })}</span>}
      </Cell>
      <Cell of="usd" className="whitespace-nowrap tabular-nums @xl:text-end">
        <span className="font-semibold">{usdIn(language, sums.costUsd)}</span>
        {sums.runs > 1 && <span className="block text-label-sm text-secondary">{t('usage.perRun', { amount: usdIn(language, String(Number(sums.costUsd) / sums.runs)) })}</span>}
        {before && <span className="block text-label-sm text-secondary">{t('usage.before', { month: shortMonthIn(language, before.month), amount: usdIn(language, before.costUsd) })}</span>}
      </Cell>
    </>
  )
}

/** For the program of finance: the address of what the page shows now, and the key for it. */
function ForPrograms({ area, heading, asked, month }: { area: AreaOfMe; heading: RefObject<HTMLHeadingElement>; asked: Asked; month: string | null }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const url = new URL(address.base + addressOf('usage.get', { area: area.id }, { month, by: asked.by, format: 'csv' }), globalThis.location.href).href
  return (
    <section aria-labelledby="for-programs" className="rounded-lg border bg-paper px-4 py-4">
      <h2 id="for-programs" ref={heading} tabIndex={-1} className="mb-2 text-label-lg font-semibold">
        {t('usage.programs.title')}
      </h2>
      <CopyText text={url} name={t('usage.programs.address')} label={t('usage.programs.copy')} copied="usage.programs.copied" notCopied="usage.programs.notCopied" />
      <p className="mt-3 text-label text-secondary">
        {t('usage.programs.key')}{' '}
        {maySee({ needs: 'access_keys.create' }, area.roles) && (
          <Link to={areaPath(area.id, 'access')} className="underline underline-offset-2">
            {t('usage.programs.makeKey')}
          </Link>
        )}
      </p>
    </section>
  )
}
