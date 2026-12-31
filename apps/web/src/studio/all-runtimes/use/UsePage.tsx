/**
 * The use of the agents of all Runtimes for any days, `/o/:orgSlug/studio/all-runtimes/use` (SEE-4, docs/agents/all-runtimes.md): what was used, what it cost, how
 * fast it was and how it ended, by Runtime, area, unit, agent, model, cost centre, person or time. The address has everything that somebody chose.
 */
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Server } from 'lucide-react'
import { memberAllows, STUDIO_USE_BY, type StudioUseReport } from '@nexgile/platform-client'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { studioAllRuntimesPath, studioRuntimesPath } from '../../paths'
import { ReportFrame, useReport, type Reading } from '../../report/ReportFrame'
import { useWhileOn } from '../../while-on'
import type { AllRuntimesClient } from '../AllRuntimesPage'
import { askedOf, askedPath, namesPeople, questionOf, thenOf, USE_ADDRESS, type Asked } from './asked'
import { Holes, TellsLess, UseNotes } from './UseNotes'
import { COLUMN_NAMES, USE_TABLE } from './words'

export interface UseViewProps extends Reading<StudioUseReport> {
  client: AllRuntimesClient
  orgId: string
  orgSlug: string
  /** An Owner or an Admin: nothing is left out for them, and they may take the report apart by person. */
  seesAll: boolean
  asked: Asked
  onAsked(next: Asked): void
}

export function UseView({ client, orgId, orgSlug, seesAll, asked, onAsked, report, ...reading }: UseViewProps) {
  const { t } = useTranslation()
  useShellTitle('studio.use.title')
  const isClosed = namesPeople(asked) && !seesAll
  return (
    <ReportFrame
      {...reading} page="use" orgSlug={orgSlug} back={{ href: studioAllRuntimesPath(orgSlug), words: t('studio.use.back') }} title={t('studio.use.title')} intro={t('studio.use.intro')} readingWords={t('studio.use.reading')}
      address={USE_ADDRESS} asked={asked} onAsked={onAsked} by={STUDIO_USE_BY.filter((one) => one !== 'person' || seesAll || isClosed)} thenOf={thenOf} named={COLUMN_NAMES} table={USE_TABLE} report={report}
      closed={isClosed ? t('studio.use.people.closed') : null} save={(file) => client.download('studio.allRuntimes.useFile', { params: { orgId }, query: { ...questionOf(asked)!, ...file } })}
      above={report && <Holes holes={report.holes} />} empty={report && <Empty orgSlug={orgSlug} hasRuntimes={report.hasRuntimes} />}
      below={(columns, hasNumbers) => report && (
        <>
          <TellsLess tellsLess={report.tellsLess} moreTellsLess={report.moreTellsLess} />
          {hasNumbers && <UseNotes report={report} columns={columns} seesAll={seesAll} />}
        </>
      )}
    />
  )
}

function Empty({ orgSlug, hasRuntimes }: { orgSlug: string; hasRuntimes: boolean }) {
  const { t } = useTranslation()
  return (
    <section className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-raised px-4 py-10 text-center shadow-lift-1" data-use-none={hasRuntimes ? 'days' : 'runtimes'}>
      <span className="grid size-12 place-items-center rounded-2xl border border-accent/15 bg-accent-tint text-accent"><Server aria-hidden="true" className="size-6" strokeWidth={1.75} /></span>
      <h2 className="text-label-lg font-semibold">{t(hasRuntimes ? 'studio.use.none' : 'studio.use.none.noRuntime')}</h2>
      <p className="max-w-md text-label text-secondary">{t(hasRuntimes ? 'studio.use.none.more' : 'studio.use.none.noRuntimeMore')}</p>
      {!hasRuntimes && <ShellLink href={studioRuntimesPath(orgSlug)} className="inline-flex min-h-6 items-center text-label font-medium text-accent hover:text-foreground">{t('studio.use.none.toRuntimes')}</ShellLink>}
    </section>
  )
}

function OpenUse({ client }: { client: AllRuntimesClient }) {
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const query = useShellSearch()
  const asked = useMemo(() => askedOf(query), [query])
  const seesAll = memberAllows(org, 'studio.runtime.manage')
  // the columns are chosen here, and ask for nothing new
  const { lastError, ...reading } = useReport(JSON.stringify(namesPeople(asked) && !seesAll ? null : questionOf(asked)), useCallback((question: NonNullable<ReturnType<typeof questionOf>>, signal: AbortSignal) =>
    client.call('studio.allRuntimes.use', { params: { orgId }, query: question }, { signal }), [client, orgId]))
  const off = useWhileOn(lastError, orgId)
  return off ?? <UseView {...reading} client={client} orgId={orgId} orgSlug={slug} seesAll={seesAll} asked={asked} onAsked={(next) => navigateShell(askedPath(slug, next), { replace: true })} />
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function UsePage({ client = platform }: { client?: AllRuntimesClient }) {
  return <OpenUse key={useCurrentOrg().orgId} client={client} />
}
