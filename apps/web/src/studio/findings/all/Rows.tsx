/**
 * The table of all agents (EVA-8): how many findings of each one wait and how bad they are, how judges marked its runs, and when its work was and will be looked at. On a
 * narrow page each row is a card with the same parts, and the words of the columns stand before them.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, EyeOff, Hourglass, Unplug } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_ALL_FINDINGS_LIMITS as L, STUDIO_SEVERITIES, type StudioAgentOfFindings, type StudioFindingsPlace } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { ShellLink } from '../../../shell/ShellLink'
import { ownerWords } from '../../agents/register/registry-words'
import { LINK } from '../../changes/parts'
import { BADGE } from '../../judges/parts'
import { SeverityMark } from '../../judges/Severity'
import { useHasUnits } from '../../units/parts'
import { agentFindingsPath, type Asked } from './address'
import { Spark } from './Spark'
import { watchProblemInShort } from '../words'
import { keyOfAgent, nameOfAgent, nextOf, whenWords } from './words'

const MARK = `${BADGE} max-w-full gap-1 whitespace-normal`

export interface RowsProps {
  agents: readonly StudioAgentOfFindings[]
  orgSlug: string
  asked: Asked
  now: number
}

/** One part of a row. On a narrow page the word of its column stands before it; for whoever hears the page the head of the table says it. */
const Cell = ({ label, name, children }: { label: string; name: string; children: ReactNode }) => (
  <td role="cell" data-cell={name} className="flex min-w-0 gap-2 py-0.5 text-start align-top text-label-sm @min-[60rem]:table-cell @min-[60rem]:px-2.5 @min-[60rem]:py-3 @min-[60rem]:text-label">
    <span aria-hidden="true" className="w-32 shrink-0 text-secondary @min-[60rem]:hidden">{label}</span>
    <div className="min-w-0 flex-1">{children}</div>
  </td>
)

function Open({ agent: { open, back, late, needs } }: { agent: StudioAgentOfFindings }) {
  const { t } = useTranslation()
  const some = STUDIO_SEVERITIES.filter((severity) => open[severity] > 0)
  const also = [
    ...(back > 0 ? [t('studio.findings.all.cameBack', { count: back, number: formatNumber(back) })] : []), ...(late > 0 ? [t('studio.findings.all.late', { count: late, number: formatNumber(late) })] : []),
    ...(needs > 0 ? [t('studio.findings.all.needs', { count: needs, number: formatNumber(needs) })] : []),
  ]
  if (some.length === 0) return <span className="text-secondary" data-open="0">{t('studio.findings.all.none')}</span>
  return (
    <span className="flex min-w-0 flex-col gap-1" data-open={some.reduce((sum, severity) => sum + open[severity], 0)}>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">{some.map((severity) => <span key={severity} className="inline-flex items-center gap-1.5 tabular-nums"><SeverityMark severity={severity} />{formatNumber(open[severity])}</span>)}</span>
      {also.length > 0 && <span className="text-label-sm text-secondary wrap-anywhere">{also.join(' · ')}</span>}
    </span>
  )
}

/** When its work was looked at last in one place, and what keeps the next look from coming. */
function Looked({ place, isOne, now }: { place: StudioFindingsPlace; isOne: boolean; now: number }) {
  const { t } = useTranslation()
  const { runtime, area, version, silentSince, canLook, lookedAt, look } = place
  const isOff = look?.isOn !== true
  return (
    <span className="flex min-w-0 flex-col items-start gap-1" data-place={`${runtime.id} ${area}`}>
      {!isOne && <span dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t(version === null ? 'studio.findings.all.place' : 'studio.findings.all.placeAt', { runtime: written(runtime.name), area, version })}</span>}
      {look?.isLooking ? <span className={`${MARK} bg-info-tint text-info`} data-looking=""><Hourglass aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.findings.all.looking')}</span>
        : lookedAt ? <time dateTime={lookedAt} data-looked="">{whenWords(t, lookedAt, now)}</time> : !isOff && <span className="text-secondary" data-looked="never">{t('studio.findings.all.never')}</span>}
      {isOff && (canLook || look ? <span className={`${MARK} bg-sunken text-secondary`} data-look-off=""><EyeOff aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.findings.all.isOff')}</span>
        : lookedAt === null && <span className="text-label-sm text-secondary" data-not-opened="">{t('studio.findings.all.notOpened')}</span>)}
      {/* that nothing was heard of the Runtime has a line of its own, with since when */}
      {look?.isOn && look.problem && !(look.problem === 'silent' && silentSince) && <span className={`${MARK} bg-destructive-tint text-destructive`} data-look-problem={look.problem}><CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />{t(watchProblemInShort(look.problem))}</span>}
      {silentSince && <span className={`${MARK} bg-destructive-tint text-destructive`} data-silent=""><Unplug aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.findings.all.silent', { time: whenWords(t, silentSince, now) })}</span>}
    </span>
  )
}

function Row({ agent, orgSlug, asked, now }: Omit<RowsProps, 'agents'> & { agent: StudioAgentOfFindings }) {
  const { t } = useTranslation()
  const hasUnits = useHasUnits()
  const { project, unit, owner, places, morePlaces, marks, runs, proposals, isThere } = agent
  const next = nextOf(places, now)
  const NOTHING = (words: string) => <span className="text-secondary"><span aria-hidden="true">–</span><span className="sr-only">{words}</span></span>
  return (
    <tr role="row" className="flex min-w-0 flex-col border-t border-border px-4 py-3 first:border-t-0 hover:bg-sunken @min-[60rem]:table-row @min-[60rem]:px-0" data-agent={keyOfAgent(agent)}>
      <th role="rowheader" scope="row" className="min-w-0 pb-1 text-start align-top font-normal @min-[60rem]:table-cell @min-[60rem]:ps-5 @min-[60rem]:pe-2.5 @min-[60rem]:py-3">
        <ShellLink href={agentFindingsPath(orgSlug, asked, agent)} dir="auto" className="flex min-h-6 w-fit max-w-full min-w-0 items-center text-label font-semibold wrap-anywhere outline-none hover:text-accent focus-visible:ring-2 focus-visible:ring-accent" data-open-agent="">{nameOfAgent(t, agent)}</ShellLink>
        <span dir="auto" className="block text-label-sm text-secondary wrap-anywhere" data-agent-of="">{[written(project.title), ...(hasUnits && unit ? [written(unit.name)] : []), owner === null ? t('studio.findings.all.noOwner') : ownerWords(t, owner)].join(' · ')}</span>
        {!isThere && <span className={`${MARK} mt-1 bg-sunken text-secondary`} data-agent-gone="">{t('studio.findings.all.gone')}</span>}
      </th>
      <Cell name="open" label={t('studio.findings.all.column.open')}><Open agent={agent} /></Cell>
      <Cell name="trend" label={t('studio.findings.all.column.trend', { days: L.days })}>{marks === null ? NOTHING(t('studio.findings.all.notTold')) : <Spark marks={marks} to={new Date(now).toISOString().slice(0, 10)} />}</Cell>
      <Cell name="runs" label={t('studio.findings.all.column.runs')}>{runs === null ? NOTHING(t('studio.findings.all.notTold')) : <span className="tabular-nums" data-runs={runs}>{formatNumber(runs)}</span>}</Cell>
      <Cell name="last" label={t('studio.findings.all.column.last')}>
        {/* what no agent can be named for has no look of its own */}
        {agent.agent === null ? NOTHING(t('studio.findings.noAgent')) : places.length === 0 ? NOTHING(t('studio.findings.all.nowhere')) : (
          <span className="flex min-w-0 flex-col gap-2">
            {places.map((place) => <Looked key={`${place.runtime.id} ${place.area}`} place={place} isOne={places.length === 1} now={now} />)}
            {morePlaces > 0 && <span className="text-label-sm text-secondary">{t('studio.agents.more', { count: morePlaces, number: formatNumber(morePlaces) })}</span>}
          </span>
        )}
      </Cell>
      <Cell name="next" label={t('studio.findings.all.column.next')}>
        {next === null ? NOTHING(t('studio.findings.all.notByItself')) : next.what === 'at' ? <time dateTime={next.at}>{whenWords(t, next.at, now)}</time> : <span>{t(next.what === 'now' ? 'studio.findings.all.nextNow' : 'studio.findings.all.nextLow')}</span>}
      </Cell>
      <Cell name="proposals" label={t('studio.findings.all.column.proposals')}>
        {proposals === 0 ? NOTHING(t('studio.findings.all.none')) : (
          <ShellLink href={agentFindingsPath(orgSlug, { ...asked, only: 'proposals' }, agent)} className={`${LINK} inline-flex min-h-6 items-center rounded-full bg-info-tint px-2 text-info outline-none`} data-waits={proposals}>{t('studio.findings.all.waits', { count: proposals, number: formatNumber(proposals) })}</ShellLink>
        )}
      </Cell>
    </tr>
  )
}

const COLUMNS = [
  // the agent has what the others leave
  ['agent', ''], ['open', '@min-[60rem]:w-[19%]'], ['trend', '@min-[60rem]:w-44'], ['runs', '@min-[60rem]:w-28'], ['last', '@min-[60rem]:w-[16%]'], ['next', '@min-[60rem]:w-[12%]'], ['proposals', '@min-[60rem]:w-[9%]'],
] as const
const COLUMN_WORDS: Readonly<Record<(typeof COLUMNS)[number][0], string>> = {
  agent: 'studio.findings.all.column.agent', open: 'studio.findings.all.column.open', trend: 'studio.findings.all.column.trend', runs: 'studio.findings.all.column.runs', last: 'studio.findings.all.column.last',
  next: 'studio.findings.all.column.next', proposals: 'studio.findings.all.column.proposals',
}

export function Rows({ agents, ...row }: RowsProps) {
  const { t } = useTranslation()
  return (
    <div className="@container min-w-0">
      {/* The roles stand here once more, because a table that is drawn as cards is no table for some screen readers */}
      <table role="table" aria-label={t('studio.findings.all.table')} className="block w-full min-w-0 @min-[60rem]:table @min-[60rem]:table-fixed" data-findings-agents={agents.length}>
        <thead role="rowgroup" className="block @min-[60rem]:table-header-group">
          <tr role="row" className="block max-h-0 overflow-hidden text-label-sm text-secondary @min-[60rem]:table-row @min-[60rem]:max-h-none">
            {COLUMNS.map(([name, width]) => (
              <th key={name} role="columnheader" scope="col" className={`sr-only text-start font-medium @min-[60rem]:not-sr-only @min-[60rem]:table-cell @min-[60rem]:border-b @min-[60rem]:border-border @min-[60rem]:py-2 @min-[60rem]:px-2.5 @min-[60rem]:first:ps-5 ${width}`}>
                {t(COLUMN_WORDS[name], { days: L.days })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="block min-w-0 @min-[60rem]:table-row-group">{agents.map((agent) => <Row key={keyOfAgent(agent)} agent={agent} {...row} />)}</tbody>
      </table>
    </div>
  )
}
