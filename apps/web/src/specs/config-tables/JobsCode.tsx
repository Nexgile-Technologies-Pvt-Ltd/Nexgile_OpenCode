/**
 * A plan of batch jobs beside the code of a repository (DBR-6): jobs that share a data file and that nothing makes wait for
 * each other, jobs whose code or program is not there, and jobs of the code that the plan does not have.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConfigTable, SpecProjectDetail } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { FileLink, MachineState } from '../code-uses/UsesResult'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useJobCode, type JobCodeSnapshot } from './job-code-store'
import { FINDING_KEYS, JOB_MACHINE_WORDS, misfits, type AnsweredJobs } from './jobs-model'
import { OfRepository } from './OfRepository'

interface JobsCodeProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  table: Pick<ConfigTable, 'id' | 'version'>
}

export function JobsCode(props: JobsCodeProps) {
  const { org, project, client } = props
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-config-jobs-code="">
      <div className="max-w-3xl min-w-0">
        <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.configTables.jobs.code.title')}</h2>
        <p className="text-label-sm text-foreground/70">{t('specs.configTables.jobs.code.intro')}</p>
      </div>
      <OfRepository org={org} project={project} client={client}>{(repository) => <OneRepository {...props} repository={repository} />}</OfRepository>
    </section>
  )
}

function OneRepository({ org, project, client, table, repository }: JobsCodeProps & { repository: string }) {
  const { snapshot, store } = useJobCode(client, { orgId: org.orgId, projectId: project.id, tableId: table.id, version: table.version }, repository)
  return <JobsCodeResult snapshot={snapshot} onStart={() => void store.start()} onAsk={() => void store.ask()} />
}

export function JobsCodeResult({ snapshot, onStart, onAsk }: { snapshot: JobCodeSnapshot; onStart(): void; onAsk(): void }) {
  const { t } = useTranslation()
  const { answer, asking, starting } = snapshot
  const problem = snapshot.problem && { ...snapshot.problem, key: JOB_MACHINE_WORDS[snapshot.problem.key] ?? snapshot.problem.key }
  if (!answer) return problem ? <SpecsProblemNotice problem={problem} onRetry={onAsk} retrying={asking} /> : <SkeletonRows rows={3} label={t('specs.configTables.jobs.code.asking')} />
  if (answer.state !== 'answered')
    return (
      <div className="flex min-w-0 flex-col gap-3" aria-busy={asking}>
        <MachineState answer={answer} starting={starting} asking={asking} words={JOB_MACHINE_WORDS} onStart={onStart} onAsk={onAsk} />
        <SpecsProblemNotice problem={problem} />
      </div>
    )
  return <Report answer={answer} asking={asking} />
}

/** The names, and that there are more of them. */
const listed = (names: readonly string[], total = names.length) => (total > names.length ? `${names.join(', ')}, …` : formatList(names))

function Report({ answer, asking }: { answer: AnsweredJobs; asking: boolean }) {
  const { t } = useTranslation()
  const place = (at: { file: string; line: number; url: string | null }) => <span className="font-mono"><FileLink url={at.url} file={at.file} line={at.line}>{`${at.file}:${at.line}`}</FileLink></span>
  const part = (what: string, title: string, hint: string, items: ReactNode[], total: number) =>
    total > 0 && (
      <div className="flex min-w-0 flex-col gap-2" data-config-jobs-part={what}>
        <div>
          <h3 className="text-label-lg font-semibold">{title}</h3>
          <p className="max-w-3xl text-label-sm text-foreground/70">{hint}</p>
        </div>
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
          {items.map((item, i) => <li key={i} className="min-w-0 p-3 text-label-sm wrap-anywhere">{item}</li>)}
        </ul>
        {total > items.length && <p className="text-label-sm text-foreground/70">{t('specs.configTables.jobs.code.more', { count: total - items.length, things: formatNumber(total - items.length) })}</p>}
      </div>
    )
  const none = misfits(answer) === 0
  return (
    <div className="flex min-w-0 flex-col gap-5" aria-busy={asking} data-config-jobs-found={answer.found}>
      {answer.cut && <Notice tone="info"><span data-config-jobs-cut="">{t('specs.configTables.jobs.code.cut')}</span></Notice>}
      <p role="status" className="text-label-sm" data-config-jobs-fit={none}>
        {/* after another import the numbers of the one before stand here until the machine has answered */}
        {asking ? t('specs.configTables.jobs.code.asking') : t('specs.configTables.jobs.code.found', { count: answer.found, jobs: formatNumber(answer.found), files: formatNumber(answer.withFiles) })}{' '}
        {none && !asking && t('specs.configTables.jobs.code.fits')}
      </p>
      {part(
        'findings',
        t('specs.configTables.jobs.code.findings', { waits: formatNumber(answer.findingsTotal) }),
        t('specs.configTables.jobs.code.findingsHint'),
        answer.findings.map((f) => <span data-config-finding={f.what} data-config-finding-job={f.job}>{t(FINDING_KEYS[f.what], { job: f.job, other: f.other, files: listed(f.files, f.filesTotal) })}</span>),
        answer.findingsTotal,
      )}
      {part(
        'notInCode',
        t('specs.configTables.jobs.code.notInCode', { jobs: formatNumber(answer.notInCodeTotal) }),
        t('specs.configTables.jobs.code.notInCodeHint'),
        answer.notInCode.map(({ job, runs }) => <span className="font-mono">{runs === job ? <bdi>{job}</bdi> : t('specs.configTables.jobs.code.runs', { job, runs })}</span>),
        answer.notInCodeTotal,
      )}
      {part(
        'noProgram',
        t('specs.configTables.jobs.code.noProgram', { programs: formatNumber(answer.noProgramTotal) }),
        t('specs.configTables.jobs.code.noProgramHint'),
        answer.noProgram.map((p) => <><span className="font-mono">{t('specs.configTables.jobs.code.runs', { job: p.job, runs: p.program })}</span> {place(p)}</>),
        answer.noProgramTotal,
      )}
      {part(
        'notInPlan',
        t('specs.configTables.jobs.code.notInPlan', { jobs: formatNumber(answer.notInPlanTotal) }),
        t('specs.configTables.jobs.code.notInPlanHint'),
        answer.notInPlan.map((p) => <><span className="font-mono">{p.programs.length > 0 ? t('specs.configTables.jobs.code.runs', { job: p.job, runs: listed(p.programs) }) : <bdi>{p.job}</bdi>}</span> {place(p)}</>),
        answer.notInPlanTotal,
      )}
      {part(
        'unknownFiles',
        t('specs.configTables.jobs.code.unknownFiles', { jobs: formatNumber(answer.unknownFilesTotal) }),
        t('specs.configTables.jobs.code.unknownFilesHint'),
        answer.unknownFiles.map(({ job, files }) => <span className="font-mono">{t('specs.configTables.jobs.code.waitsForFiles', { job, files: listed(files) })}</span>),
        answer.unknownFilesTotal,
      )}
      {answer.commit && <p className="text-label-sm text-foreground/70">{t('specs.configTables.candidates.asOf', { commit: answer.commit.slice(0, 7) })}</p>}
    </div>
  )
}
