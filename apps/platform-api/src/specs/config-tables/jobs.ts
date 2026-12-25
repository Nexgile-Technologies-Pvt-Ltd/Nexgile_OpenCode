/**
 * DBR-6 (#1017): what an imported plan of batch jobs says (docs/specs/batch-jobs.md): the jobs in their order, the chains they
 * make, the circles among them, and which end too late by their usual durations.
 *
 * The rows are those of a configuration table (`jobs-file.ts` makes them out of the export of a scheduler, `service.ts`
 * stores them), so a rule names the start of a job as its source like any other cell. Order and times are worked out each
 * time (`@nexgile/spec-model/job-plan`); nothing of them is stored. What the code says of the jobs is `jobs-code.ts`.
 */
import type { OrgTx } from '@nexgile/db'
import { CONFIG_TABLE_LIMITS, type BatchJobs, type ListBatchJobsQuery } from '@nexgile/platform-client'
import { clockIn, lateJobs, plannedJobs, planOf, type JobChain, type JobInPlan, type JobPlan, type PlannedJob } from '@nexgile/spec-model/job-plan'
import { ApiError } from '../../http/errors.ts'
import type { AppDeps } from '../../http/deps.ts'
import { measuredJobs } from './jobs-measured.ts'
import { contentOf, type TableRow } from './store.ts'

const L = CONFIG_TABLE_LIMITS
/** Jobs of a circle or of the longest way that are named one by one. */
const NAMED = 100

/** The kill switch: no plan is imported, and nothing is worked out of one that is here. Its table stays as it is. */
export const JOB_PLANS_FLAG = 'specs.job_plans'
export const jobPlansOn = (flags: Pick<AppDeps['flags'], 'isEnabled'>, orgId: string, userId: string): boolean => flags.isEnabled(JOB_PLANS_FLAG, { orgId, userId })
export const jobPlansOff = () => new ApiError('feature_disabled', 'Plans of batch jobs are turned off for now in this organisation.', { details: { flag: JOB_PLANS_FLAG } })

/** The jobs of a plan, in the order of its file. */
export async function jobsOf(tx: OrgTx, table: Pick<TableRow, 'id' | 'columns' | 'key'>): Promise<PlannedJob[]> {
  const { columns, rows } = await contentOf(tx, table)
  return plannedJobs(columns, rows)
}

/** The document that was written of a plan, while it is there. */
export async function mapOf(tx: OrgTx, table: Pick<TableRow, 'documentId'>): Promise<BatchJobs['document']> {
  if (!table.documentId) return null
  const [document] = await tx.named('specs.config_tables.job_map')<{ id: string; name: string; title: string }>`
    select id, coalesce(name, '') as name, title from spec_documents where org_id = ${tx.orgId} and id = ${table.documentId} and deleted_at is null`
  return document ?? null
}

/** The connection whose code the map names at its head, so that the next suggestions are asked of the same code. */
async function mapCode(tx: OrgTx, document: BatchJobs['document']): Promise<string | null> {
  if (!document) return null
  const [connection] = await tx.named('specs.config_tables.job_map_code')<{ id: string }>`
    select c.id from spec_documents d
    join spec_project_repositories c on c.org_id = d.org_id and c.project_id = d.project_id
    join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id and r.removed_at is null
    where d.org_id = ${tx.orgId} and d.id = ${document.id}
      and position(chr(96) || r.full_name || chr(96) in split_part(d.markdown, E'\n## ', 1)) > 0
    order by c.id limit 1`
  return connection?.id ?? null
}

/** When a job ends by the usual durations. Without its own duration and those before it nothing is known of that. */
function endOf(plan: JobPlan, job: JobInPlan): string | null {
  if (job.minutes === null && job.ends === 0) return null
  const chain: Pick<JobChain, 'begins'> | undefined = job.chain === null ? { begins: job.starts[0] ?? null } : plan.chains[job.chain - 1]
  return clockIn(chain, job.ends)
}

export interface Look {
  view: NonNullable<ListBatchJobsQuery['view']>
  chain: number | undefined
  search: string
  offset: number
}

/** One page of the jobs of a plan in their order, with its chains and circles. */
export async function jobsPage(tx: OrgTx, table: TableRow, { view, chain, search, offset }: Look, may: { write: boolean; measure: boolean }): Promise<BatchJobs> {
  const jobs = await jobsOf(tx, table)
  const plan = planOf(jobs)
  const late = new Map(lateJobs(plan).map(({ job, minutes }) => [job.place, minutes]))
  const toLookAt = plan.jobs.filter((job) => job.inCircle || job.unknownJobs.length > 0 || late.has(job.place))
  const words = search.trim().toLowerCase()
  const holds = (job: JobInPlan) => [job.name, job.runs, job.group, job.owner, job.remarks, ...job.waitsForJobs, ...job.waitsForFiles].some((text) => text.toLowerCase().includes(words))
  const document = await mapOf(tx, table)
  const found = (view === 'look' ? toLookAt : plan.jobs).filter((job) => (chain === undefined || job.chain === chain) && (words === '' || holds(job)))
  return {
    version: table.version,
    items: found.slice(offset, offset + L.jobsPage).map((job) => ({
      place: job.place,
      name: job.name,
      starts: job.starts,
      waitsForJobs: job.waitsForJobs.map((name) => ({ name, known: !job.unknownJobs.includes(name) })),
      waitsForFiles: job.waitsForFiles,
      calendar: job.calendar,
      minutes: job.minutes,
      latestEnd: job.latestEnd,
      owner: job.owner,
      runs: job.runs,
      group: job.group,
      remarks: job.remarks,
      chain: job.chain,
      inCircle: job.inCircle,
      ends: endOf(plan, job),
      lateBy: late.get(job.place) ?? null,
    })),
    total: found.length,
    counts: { all: plan.jobs.length, look: toLookAt.length },
    chains: plan.chains.slice(0, L.jobChains).map(({ number, jobs: names, begins, longest }) => ({
      number,
      jobs: names.length,
      first: names[0]!,
      last: names.at(-1)!,
      begins,
      longest: { jobs: longest.jobs.slice(0, NAMED), jobsTotal: longest.jobs.length, minutes: longest.minutes, unknown: longest.unknown },
    })),
    chainsTotal: plan.chains.length,
    circles: plan.circles.slice(0, L.jobCircles).map((way) => way.slice(0, NAMED)),
    circlesTotal: plan.circles.length,
    document,
    documentCode: await mapCode(tx, document),
    measurable: may.measure ? measuredJobs(plan.jobs, table).total : 0,
    mayWrite: may.write,
  }
}
