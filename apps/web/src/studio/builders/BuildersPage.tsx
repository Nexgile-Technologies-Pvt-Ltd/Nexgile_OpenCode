/**
 * Who builds in Studio, for any days, `/o/:orgSlug/studio/builders` (SEE-4, docs/agents/who-builds.md): what each person changed, which agents, workflows, documents
 * and entries of the business map they made and changed, what was released, and how many tries it took. What single people do is for Owners and Admins, and they can
 * switch it off for everybody.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Hammer } from 'lucide-react'
import { memberAllows, type PlatformClient, STUDIO_BUILDERS_BY, STUDIO_USE_LIMITS as L, type StudioBuildersColumn, type StudioBuildersReport } from '@nexgile/platform-client'
import { formatDay, formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { SaidHere } from '../changes/parts'
import { SwitchRow } from '../edit/SwitchRow'
import type { StudioClient } from '../home-store'
import { isRefused } from '../once'
import { studioPath } from '../paths'
import { Refused, useStep } from '../release/parts'
import { ReportFrame, useReport, type Reading } from '../report/ReportFrame'
import { useWhileOn } from '../while-on'
import { askedOf, askedPath, BUILDERS_ADDRESS, questionOf, thenOf, type Asked } from './asked'
import { buildersTable, COLUMN_NAMES } from './words'

export type BuildersClient = StudioClient & Pick<PlatformClient, 'download'>
export interface BuildersViewProps extends Reading<StudioBuildersReport> {
  client: BuildersClient
  orgId: string
  orgSlug: string
  /** An Owner or an Admin: nothing is left out for them. */
  seesAll: boolean
  /** They choose whether single people show, where there is more than one. */
  mayTurn: boolean
  asked: Asked
  onAsked(next: Asked): void
}

export function BuildersView({ client, orgId, orgSlug, seesAll, mayTurn, asked, onAsked, report, ...reading }: BuildersViewProps) {
  const { t } = useTranslation()
  useShellTitle('studio.builders.title')
  const table = useMemo(() => buildersTable(orgSlug), [orgSlug])
  const byPerson = asked.by === 'person' || asked.then === 'person'
  return (
    <ReportFrame
      {...reading} page="builders" orgSlug={orgSlug} back={{ href: studioPath(orgSlug), words: t('studio.project.back') }} title={t('studio.builders.title')} intro={t('studio.builders.intro')} readingWords={t('studio.use.reading')}
      address={BUILDERS_ADDRESS} asked={asked} onAsked={onAsked} by={STUDIO_BUILDERS_BY} thenOf={thenOf} named={COLUMN_NAMES} table={table} report={report}
      save={(file) => client.download('studio.builders.file', { params: { orgId }, query: { ...questionOf(asked)!, ...file } })}
      above={byPerson && report && report.people !== 'all' && <Notice tone="info">{t(report.people === 'off' ? 'studio.builders.people.off' : 'studio.builders.people.role')}</Notice>}
      empty={<Empty orgSlug={orgSlug} />}
      below={(columns, hasNumbers) => report && (
        <>
          {hasNumbers && <Notes report={report} columns={columns} seesAll={seesAll} />}
          {mayTurn && <ShowsPeople client={client} orgId={orgId} report={report} disabled={reading.isOther} onTurned={reading.onRetry} />}
        </>
      )}
    />
  )
}

function Empty({ orgSlug }: { orgSlug: string }) {
  const { t } = useTranslation()
  return (
    <section className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-raised px-4 py-10 text-center shadow-lift-1" data-builders-none="">
      <span className="grid size-12 place-items-center rounded-2xl border border-accent/15 bg-accent-tint text-accent"><Hammer aria-hidden="true" className="size-6" strokeWidth={1.75} /></span>
      <h2 className="text-label-lg font-semibold">{t('studio.builders.none')}</h2>
      <p className="max-w-md text-label text-secondary">{t('studio.builders.none.more')}</p>
      <ShellLink href={studioPath(orgSlug)} className="inline-flex min-h-6 items-center text-label font-medium text-accent hover:text-foreground">{t('studio.builders.none.toProjects')}</ShellLink>
    </section>
  )
}

const OF_TRIES: readonly StudioBuildersColumn[] = ['tries', 'try_cost', 'tests']
/** Below the table: what the numbers count, and what is not in them. */
function Notes({ report, columns, seesAll }: { report: StudioBuildersReport; columns: readonly StudioBuildersColumn[]; seesAll: boolean }) {
  const { t } = useTranslation()
  const { days, by, then, lines, moreLines, triesFrom } = report
  const missing = moreLines + lines.reduce((sum, line) => sum + line.moreLines, 0)
  const isUnknown = columns.some((column) => OF_TRIES.includes(column)) && triesFrom !== null && triesFrom > days.from
  const notes: Array<[name: string, note: ReactNode]> = [
    ['more', missing > 0 && t('studio.use.note.more', { count: missing, number: formatNumber(missing) })],
    ['changes', t('studio.builders.note.changes')],
    ['built', t('studio.builders.note.built')],
    ['tries', isUnknown && t('studio.builders.note.tries', { day: formatDay(triesFrom) })],
    ['git', (by === 'person' || then === 'person') && report.people === 'all' && t('studio.builders.note.git')],
    ['kept', t('studio.builders.note.kept', { number: formatNumber(L.days) })],
    ['seen', !seesAll && t('studio.use.note.seen')],
  ]
  return (
    <ul role="list" className="flex min-w-0 max-w-4xl flex-col gap-0.5 text-label-sm text-secondary" data-builders-notes="">
      {notes.map(([name, note]) => note !== false && <li key={name} data-note={name}>{note}</li>)}
    </ul>
  )
}

/** For Owners and Admins: whether they see what single people do. It is one choice for the whole organisation, and each change of it stands in the audit log. */
function ShowsPeople({ client, orgId, report, disabled, onTurned }: { client: BuildersClient; orgId: string; report: StudioBuildersReport; disabled: boolean; onTurned(): void }) {
  const { t } = useTranslation()
  const isShown = report.people === 'all'
  // a switch that stands where it stood before is wrong when only the answer got lost, so the report is read again
  const { busy, error, run, isDone } = useStep(onTurned)
  const newest = useRef(report)
  useEffect(() => { newest.current = report }, [report])
  /** What the service answered, until the page has read the next report: that one knows it too, and what somebody else did after it. */
  const [turned, setTurned] = useState<{ to: boolean; at: StudioBuildersReport } | null>(null)
  /** `at`: the report that the page had at the press. It can be one from before the last press, so only another one says whether this press was done. */
  const [asked, setAsked] = useState<{ to: boolean; at: StudioBuildersReport } | null>(null)
  const isOn = turned?.at === report ? turned.to : isShown
  const turn = () => {
    setAsked({ to: !isOn, at: report })
    void run('people', async () => {
      const { shown } = await client.call('studio.builders.setPeople', { params: { orgId }, body: { shown: !isOn } })
      setTurned({ to: shown, at: newest.current })
      onTurned()
    })
  }
  const isThere = error !== null && !isRefused(error) && asked !== null && isShown === asked.to && report !== asked.at
  useEffect(() => {
    if (!isThere) return
    setTurned({ to: isShown, at: report })
    isDone()
  }, [isThere, isShown, report, isDone])
  return (
    <div className="flex min-w-0 max-w-4xl flex-col gap-1 text-label">
      <SwitchRow
        name={t('studio.builders.people.switch')} about={t('studio.builders.people.switch.more')} isOn={isOn} disabled={disabled || busy !== null} problem={null} mark="shows-people" onTurn={turn} more={null} isOpen={false}
        onOpen={() => {}}
      >{null}</SwitchRow>
      <SaidHere isResult>{turned?.to === isOn && <p className="text-label-sm text-secondary" data-people-said="">{t(isOn ? 'studio.builders.people.isOn' : 'studio.builders.people.isOff')}</p>}</SaidHere>
      <Refused error={error} />
    </div>
  )
}

function OpenBuilders({ client }: { client: BuildersClient }) {
  const org = useCurrentOrg()
  const { orgId, slug, personal } = org
  const seesAll = memberAllows(org, 'studio.runtime.manage')
  const query = useShellSearch()
  const asked = useMemo(() => askedOf(query), [query])
  // the columns are chosen here, and ask for nothing new
  const { lastError, ...reading } = useReport(JSON.stringify(questionOf(asked)), useCallback((question: NonNullable<ReturnType<typeof questionOf>>, signal: AbortSignal) =>
    client.call('studio.builders.get', { params: { orgId }, query: question }, { signal }), [client, orgId]))
  const off = useWhileOn(lastError, orgId)
  return off ?? <BuildersView {...reading} client={client} orgId={orgId} orgSlug={slug} seesAll={seesAll} mayTurn={seesAll && !personal} asked={asked} onAsked={(next) => navigateShell(askedPath(slug, next), { replace: true })} />
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function BuildersPage({ client = platform }: { client?: BuildersClient }) {
  return <OpenBuilders key={useCurrentOrg().orgId} client={client} />
}
