/** One line for each Runtime and area. On a narrow page each line is a card, with the word of its column before each number. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import type { StudioAreaLine, StudioTold } from '@nexgile/platform-client'
import { formatNumber, formatRelative } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { sinceWords } from '../agents/register/registry-words'
import { studioRuntimePath } from '../paths'
import { dollars } from '../runtimes/runtime-words'
import { UnitMark } from '../units/parts'
import { BUDGET_WORDS, CONSOLE_DAYS, consolePath, hasManyFailed, isPoor, lineKey, ownersWords, percentWords, placeWords, shareOf, WHY } from './words'

const CHIP = 'inline-flex min-w-0 items-center gap-1 rounded-full px-2 py-0.5 text-label-sm font-medium'
const PLAIN = `${CHIP} bg-sunken text-secondary`
const NOTICE = `${CHIP} border border-[color:var(--info-solid)] bg-raised text-foreground`

/** `isWritten`: names that people chose can break anywhere, and still have room beside a long name of a Runtime. Our own words and numbers never break in their middle. */
const Cell = ({ name, label, isWritten = false, children }: { name: string; label: string; isWritten?: boolean; children: ReactNode }) => (
  <td role="cell" className="flex min-w-0 gap-2 py-0.5 text-start align-top @min-[60rem]:table-cell @min-[60rem]:px-2.5 @min-[60rem]:py-2.5" data-cell={name}>
    <span aria-hidden="true" className="w-28 shrink-0 text-secondary @min-[60rem]:hidden">{label}</span>
    <div className={`min-w-0 flex-1 tabular-nums ${isWritten ? 'wrap-anywhere @min-[60rem]:min-w-20' : 'wrap-break-word'}`}>{children}</div>
  </td>
)

/** The number, or why there is none. Never 0 in the place of a number that nobody told. */
export function Told<T>({ told, children }: { told: StudioTold<T>; children(value: T): ReactNode }) {
  const { t } = useTranslation()
  if (told.value !== null) return <>{children(told.value)}</>
  if (told.why) return <span className="text-secondary" data-why={told.why}>{t(WHY[told.why])}</span>
  return <><span aria-hidden="true" className="text-secondary">—</span><span className="sr-only">{t('studio.allRuntimes.nothing')}</span></>
}

/** A number that somebody should look at. The sign and the words behind it say so, not the colour alone. */
const Marked = ({ words, children }: { words: string; children: ReactNode }) => (
  <span className={NOTICE} data-marked=""><TriangleAlert aria-hidden="true" className="size-3 shrink-0 text-[color:var(--info-solid)]" />{children}<span className="sr-only">{words}</span></span>
)

/** Where the runs behind a number are: in the Console of the Runtime, when its settings let Studio know the address. Studio itself has none of them. Behind 0 is nothing. */
function Opens({ line: { runtime, area, isGone }, page, of, children }: { line: StudioAreaLine; page: string; of: number | string; children: ReactNode }) {
  const { t } = useTranslation()
  if (runtime.console === null || area === null || isGone || Number(of) === 0) return <>{children}</>
  return (
    <a href={consolePath(runtime.console, area, page)} target="_blank" rel="noopener noreferrer" className="-my-0.5 inline-block py-0.5 font-medium text-accent underline underline-offset-2" data-in-console={page}>
      {children}<span className="sr-only">{t('studio.allRuntimes.inConsole')}</span>
    </a>
  )
}

function State({ line, now }: { line: StudioAreaLine; now: number }) {
  const { t } = useTranslation()
  const { runtime: { state }, heardAt, isClockWrong, isTest, isGone } = line
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {state === 'silent' && <span className={NOTICE} data-line-state="silent">{heardAt ? t('studio.allRuntimes.state.lastHeard', { time: sinceWords(heardAt, now) }) : t('studio.allRuntimes.state.neverHeard')}</span>}
      {state === 'waiting' && <span className={PLAIN} data-line-state="waiting">{t('studio.allRuntimes.state.waiting')}</span>}
      {state === 'taken_back' && <span className={PLAIN} data-line-state="taken_back">{t('studio.allRuntimes.state.takenBack')}</span>}
      {isClockWrong && <span className={NOTICE} data-line-clock="">{t('studio.allRuntimes.state.clock')}</span>}
      {isTest && <span className={PLAIN} data-line-test="">{t('studio.allRuntimes.state.test')}</span>}
      {isGone && <span className={PLAIN} data-line-gone="">{t('studio.allRuntimes.state.gone')}</span>}
    </span>
  )
}

function Line({ line, orgSlug, now, hasUnits, days, from }: { line: StudioAreaLine } & Omit<LinesProps, 'lines'>) {
  const { t } = useTranslation()
  const { runtime, unit, agents, runs, failed, costUsd, quality, waiting, budget, owners } = line
  return (
    <tr role="row" className="flex min-w-0 flex-col border-t border-border px-3 py-3 first:border-t-0 @min-[60rem]:table-row @min-[60rem]:px-0 @min-[60rem]:first:border-t" data-line={lineKey(line)}>
      <th role="rowheader" scope="row" className="min-w-0 pb-1 text-start align-top font-normal @min-[60rem]:table-cell @min-[60rem]:px-2.5 @min-[60rem]:py-2.5">
        <ShellLink href={studioRuntimePath(orgSlug, runtime.id)} dir="auto" className="-mt-0.5 inline-flex min-h-6 min-w-0 items-center font-semibold wrap-anywhere hover:text-accent">{placeWords(t, line)}</ShellLink>
        {line.area === null && <span className="block text-secondary">{t('studio.allRuntimes.noArea')}</span>}
        <State line={line} now={now} />
      </th>
      {hasUnits && <Cell name="unit" label={t('studio.allRuntimes.column.unit')} isWritten>{unit ? <UnitMark unit={unit} /> : <span className="text-secondary">{t('studio.allRuntimes.noUnit')}</span>}</Cell>}
      <Cell name="agents" label={t('studio.allRuntimes.column.agents')}><Told told={agents}>{(value) => <Opens line={line} of={value} page="agents">{formatNumber(value)}</Opens>}</Told></Cell>
      <Cell name="runs" label={t('studio.allRuntimes.column.runs')}><Told told={runs}>{(value) => <Opens line={line} of={value} page={`runs?from=${from}`}>{formatNumber(value)}</Opens>}</Told></Cell>
      <Cell name="failed" label={t('studio.allRuntimes.column.failed')}>
        <Told told={failed}>{(value) => {
          const share = runs.value === null ? null : shareOf(value, runs.value)
          const all = `runs?from=${from}&state=failed`
          if (share === null) return <Opens line={line} of={value} page={all}>{formatNumber(value)}</Opens>
          const words = <span title={t('studio.allRuntimes.failedRuns', { count: value, number: formatNumber(value) })}>{percentWords(share)}</span>
          return <Opens line={line} of={value} page={all}>{hasManyFailed(line) ? <Marked words={t('studio.allRuntimes.manyFailed')}>{words}</Marked> : words}</Opens>
        }}</Told>
      </Cell>
      <Cell name="waiting" label={t('studio.allRuntimes.column.waiting')}>
        <Told told={waiting}>{({ runs: open, since }) => <Opens line={line} of={open} page="runs?state=waiting"><span title={since ?? undefined}>{since ? t('studio.allRuntimes.waits', { number: formatNumber(open), when: formatRelative(since, now) }) : formatNumber(open)}</span></Opens>}</Told>
      </Cell>
      <Cell name="cost" label={t('studio.allRuntimes.column.cost')}>
        <Told told={costUsd}>{(value) => <Opens line={line} of={value} page={days <= CONSOLE_DAYS ? `cost?days=${days}` : 'cost'}>{dollars(value)}</Opens>}</Told>
        {budget.value && <span className="block text-secondary" data-line-budget={budget.value.per}>{t(BUDGET_WORDS[budget.value.per], { used: dollars(budget.value.usedUsd), most: dollars(budget.value.mostUsd) })}</span>}
        {budget.why === 'kept_back' && <span className="block text-secondary" data-line-budget="kept_back">{t('studio.allRuntimes.budget.keptBack')}</span>}
      </Cell>
      <Cell name="quality" label={t('studio.allRuntimes.column.quality')}>
        <Told told={quality}>{(value) => {
          const judged = t('studio.allRuntimes.judged', { count: quality.judged, number: formatNumber(quality.judged) })
          const words = <span title={judged}>{formatNumber(Number(value))}</span>
          return (
            <>
              {isPoor(line) ? <Marked words={t('studio.allRuntimes.poor')}>{words}</Marked> : words}
              {/* a narrow column of a wide table has no room for it */}
              <span className="block text-secondary @min-[60rem]:sr-only" data-line-judged={quality.judged}>{judged}</span>
            </>
          )
        }}</Told>
      </Cell>
      <Cell name="owners" label={t('studio.allRuntimes.column.owners')} isWritten>
        {owners.length > 0 ? <span dir="auto">{ownersWords(t, line)}</span> : agents.value ? <span className="text-secondary">{t('studio.registry.nobody')}</span> : <Told told={{ value: null, why: null }}>{() => null}</Told>}
      </Cell>
    </tr>
  )
}

export interface LinesProps {
  lines: readonly StudioAreaLine[]
  orgSlug: string
  now: number
  hasUnits: boolean
  /** So many days, and the first of them. */
  days: number
  from: string
}

export function Lines({ lines, ...rest }: LinesProps) {
  const { hasUnits } = rest
  const { t } = useTranslation()
  const columns = [
    'studio.allRuntimes.column.place', ...(hasUnits ? ['studio.allRuntimes.column.unit'] : []), 'studio.allRuntimes.column.agents', 'studio.allRuntimes.column.runs', 'studio.allRuntimes.column.failed',
    'studio.allRuntimes.column.waiting', 'studio.allRuntimes.column.cost', 'studio.allRuntimes.column.quality', 'studio.allRuntimes.column.owners',
  ]
  return (
    <div className="@container min-w-0 rounded-xl border border-border bg-raised shadow-lift-1">
      <table role="table" aria-label={t('studio.allRuntimes.lines')} className="block w-full text-label-sm @min-[60rem]:table" data-lines={lines.length}>
        <thead role="rowgroup" className="sr-only @min-[60rem]:not-sr-only @min-[60rem]:table-header-group">
          <tr role="row">{columns.map((key) => <th key={key} role="columnheader" scope="col" className="px-2.5 py-2 text-start font-medium text-secondary">{t(key)}</th>)}</tr>
        </thead>
        <tbody role="rowgroup" className="block @min-[60rem]:table-row-group">{lines.map((line) => <Line key={lineKey(line)} line={line} {...rest} />)}</tbody>
      </table>
    </div>
  )
}
