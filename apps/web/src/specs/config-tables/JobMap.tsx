/**
 * What becomes of a plan of batch jobs (DBR-6), for who edits the project's documents: the map as a system design document,
 * written once and brought up to date by suggestions, and the usual durations and latest ends for the measurements.
 */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BatchJobs, ConfigTable, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { usesRepositories } from '../code-uses/CodeUsesPage'
import { USES_LINK } from '../code-uses/UsesResult'
import { isNotTheirs, NotRead, notRead } from '../components/choices'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { designDocPath, measurementsPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { mapRefusal, mapRepository, measuredWords, writtenWords } from './jobs-model'
import { tablesProblem, type Words } from './model'

interface JobMapProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  table: Pick<ConfigTable, 'id' | 'version'>
  plan: Pick<BatchJobs, 'document' | 'documentCode' | 'measurable' | 'mayWrite'>
  /** The code of the project's repositories can be asked. */
  codeOn: boolean
  /** The map was written, with the code of this connection: the page says from now on where it is. */
  onWritten(document: NonNullable<BatchJobs['document']>, code: BatchJobs['documentCode']): void
  /** Somebody imported the plan again meanwhile. */
  onNewer(): void
}

type Said = { words: Words; link?: { href: string; label: string } }

export function JobMap({ org, project, client, table, plan, codeOn, onWritten, onNewer }: JobMapProps) {
  const { t } = useTranslation()
  const id = useId()
  const params = { orgId: org.orgId, projectId: project.id, tableId: table.id }
  const readRepositories = useCallback(async () => (codeOn && plan.mayWrite ? usesRepositories(client, org.orgId, project.id) : []), [client, codeOn, plan.mayWrite, org.orgId, project.id])
  const { state, reload } = useQuietRead(readRepositories, org.orgId, project.id)
  const repositories = state.status === 'ready' ? state.value : []
  const failed = state.status === 'error' ? notRead('repositories', state.error) : null
  // a map without its code would leave out where the jobs are, and the changes to one would take that out again: it is written once the code can be chosen
  const unread = failed && !isNotTheirs(failed) ? failed : null
  /** Null until the person chooses. */
  const [chosen, setChosen] = useState<string | null>(null)
  const repository = mapRepository(plan, repositories, chosen)
  const [busy, setBusy] = useState<'map' | 'measure' | null>(null)
  const [said, setSaid] = useState<Said | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const linkTo = (document: NonNullable<BatchJobs['document']>) => ({ href: designDocPath(org.slug, project.key, document.name), label: document.title })

  async function run(what: 'map' | 'measure', act: () => Promise<Said>, refused: (error: unknown) => Said | SpecsProblem) {
    if (busy) return
    setBusy(what)
    setSaid(null)
    setProblem(null)
    try {
      setSaid(await act())
    } catch (error) {
      const answer = refused(error)
      if ('words' in answer) setSaid(answer)
      else setProblem(answer)
      if (reasonOf(error) === 'changed_meanwhile') onNewer()
    }
    setBusy(null)
  }
  const write = () =>
    run(
      'map',
      async () => {
        const written = await client.call('specs.configTables.jobsDocument', { params, body: { version: table.version, ...(repository ? { repository: repository.id } : {}) } })
        onWritten(written.document, repository?.id ?? null)
        return { words: writtenWords(written), link: linkTo(written.document) }
      },
      (error) => {
        const refusal = mapRefusal(error)
        return 'stands' in refusal ? { words: refusal.stands, ...(plan.document ? { link: linkTo(plan.document) } : {}) } : refusal.problem
      },
    )
  const measure = () =>
    run(
      'measure',
      async () => ({ words: measuredWords(await client.call('specs.configTables.jobsMeasurements', { params, body: { version: table.version } })), link: { href: measurementsPath(org.slug, project.key), label: t('specs.configTables.jobs.measure.open') } }),
      (error) => tablesProblem(error, 'jobs'),
    )
  const off = busy !== null
  const cannotWrite = off || state.status === 'loading' || unread !== null
  return (
    <section aria-labelledby={`${id}-title`} aria-busy={off} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-config-job-map={plan.document?.name ?? ''}>
      <div className="max-w-3xl min-w-0">
        <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.configTables.jobs.map.title')}</h2>
        <p className="text-label-sm text-foreground/70">{t(plan.mayWrite ? 'specs.configTables.jobs.map.intro' : 'specs.configTables.jobs.map.introReader')}</p>
      </div>
      {plan.document && (
        <p className="text-label-sm wrap-anywhere">
          <ShellLink href={linkTo(plan.document).href} className={USES_LINK} data-config-map-link="">{plan.document.title}</ShellLink>
        </p>
      )}
      {plan.mayWrite && repositories.length > 0 && (
        <div className="flex min-w-0 max-w-xl flex-col gap-1">
          <label htmlFor={`${id}-code`} className="text-label-sm font-medium">{t('specs.configTables.jobs.map.code')}</label>
          <select id={`${id}-code`} value={repository?.id ?? ''} disabled={off} onChange={(event) => setChosen(event.target.value)} className={SPECS_FIELD} data-config-map-code="">
            {repositories.map((one) => <option key={one.id} value={one.id}>{one.fullName}</option>)}
            <option value="">{t('specs.configTables.jobs.map.noCode')}</option>
          </select>
        </div>
      )}
      <NotRead choices={{ problem: unread, again: () => void reload(false) }} />
      {(plan.mayWrite || plan.measurable > 0) && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {plan.mayWrite && (
            <PrimaryButton onClick={() => void write()} disabled={cannotWrite} aria-disabled={cannotWrite} data-config-map-write="">
              {t(busy === 'map' ? 'specs.configTables.jobs.map.writing' : plan.document ? 'specs.configTables.jobs.map.suggest' : 'specs.configTables.jobs.map.write')}
            </PrimaryButton>
          )}
          {plan.measurable > 0 && (
            <SecondaryButton onClick={() => void measure()} disabled={off} aria-disabled={off} data-config-map-measure={plan.measurable}>
              {t(busy === 'measure' ? 'specs.configTables.jobs.measure.busy' : 'specs.configTables.jobs.measure.button', { count: plan.measurable, times: formatNumber(plan.measurable) })}
            </SecondaryButton>
          )}
        </div>
      )}
      <div role="status" data-press-result="" className="empty:hidden" data-config-map-said={said?.words.key}>
        {said && (
          <Notice tone="info">
            {t(said.words.key, said.words.values)}
            {said.link && <> <ShellLink href={said.link.href} className={USES_LINK}>{said.link.label}</ShellLink></>}
          </Notice>
        )}
      </div>
      <SpecsProblemNotice problem={problem} />
    </section>
  )
}
