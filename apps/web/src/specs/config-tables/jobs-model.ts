/** What a plan of batch jobs says (DBR-6, docs/specs/batch-jobs.md), in words. */
import type { BatchJobChain, BatchJobs, BatchJobsCode, BATCH_JOB_VIEWS, CheckedJobs, ConfigJobsFormat, JobMeasurementsImported, PlannedBatchJob, WrittenJobMap } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { codeOf, reasonOf } from '../../shell/errors'
import type { SpecsProblem } from '../specs-errors'
import { tablesProblem, type Words } from './model'

export type JobsView = (typeof BATCH_JOB_VIEWS)[number]

export const JOB_VIEW_KEYS: Readonly<Record<JobsView, string>> = {
  all: 'specs.configTables.jobs.view.all',
  look: 'specs.configTables.jobs.view.look',
}

/** From which program the plan is. */
export const FORMAT_KEYS: Readonly<Record<ConfigJobsFormat, string>> = {
  table: 'specs.configTables.jobs.format.table',
  json: 'specs.configTables.jobs.format.json',
  control_m_xml: 'specs.configTables.jobs.format.controlMXml',
  control_m_json: 'specs.configTables.jobs.format.controlMJson',
  cron: 'specs.configTables.jobs.format.cron',
  task_scheduler: 'specs.configTables.jobs.format.taskScheduler',
}

/** `35 min`, `1 h 40 min`; a part of a minute as the plan has it. */
export function minutesWords(minutes: number): Words {
  if (minutes < 60) return { key: 'specs.configTables.jobs.minutes', values: { minutes: formatNumber(minutes) } }
  const whole = Math.round(minutes)
  return { key: 'specs.configTables.jobs.hours', values: { hours: formatNumber(Math.floor(whole / 60)), minutes: formatNumber(whole % 60) } }
}

/** `A → B → A`: each waits for the next one. */
export const circleWords = (way: readonly string[]): string => [...way, way[0] ?? ''].join(' → ')

/** The head of a chain's jobs in the list. The first chains come with what is known of them. */
export function chainWords(number: number | null, chains: readonly BatchJobChain[]): Words {
  if (number === null) return { key: 'specs.configTables.jobs.alone' }
  const chain = chains.find((one) => one.number === number)
  if (!chain) return { key: 'specs.configTables.jobs.chainOnly', values: { number: formatNumber(number) } }
  return { key: 'specs.configTables.jobs.chain', values: { count: chain.jobs, number: formatNumber(number), jobs: formatNumber(chain.jobs), first: chain.first, last: chain.last } }
}

/** The jobs of a page, chain by chain. */
export function byChain(jobs: readonly PlannedBatchJob[]): Array<{ chain: number | null; jobs: PlannedBatchJob[] }> {
  const groups: Array<{ chain: number | null; jobs: PlannedBatchJob[] }> = []
  for (const job of jobs) {
    const last = groups.at(-1)
    if (last && last.chain === job.chain) last.jobs.push(job)
    else groups.push({ chain: job.chain, jobs: [job] })
  }
  return groups
}

/** The rows that are named, when more could not be read. */
export const unreadWords = ({ unread, unreadTotal }: Pick<CheckedJobs, 'unread' | 'unreadTotal'>): Words => ({ key: 'specs.configTables.jobs.unread', values: { count: unreadTotal, times: formatNumber(unreadTotal), rows: unread.join(', ') } })

/** The columns of the file that nothing is read from, so that a deadline under a name nobody knows is not missed. */
export const passedOverWords = ({ passedOver, passedOverTotal }: Pick<CheckedJobs, 'passedOver' | 'passedOverTotal'>): Words =>
  ({ key: 'specs.configTables.jobs.passedOver', values: { count: passedOverTotal, times: formatNumber(passedOverTotal), columns: formatList(passedOver) } })

export type AnsweredJobs = Extract<BatchJobsCode, { state: 'answered' }>
export const FINDING_KEYS: Readonly<Record<AnsweredJobs['findings'][number]['what'], string>> = {
  missing: 'specs.configTables.jobs.code.missing',
  both: 'specs.configTables.jobs.code.both',
  earlier: 'specs.configTables.jobs.code.earlier',
}
/** How many things of the plan and the code do not fit. */
export const misfits = (a: AnsweredJobs): number => a.findingsTotal + a.notInCodeTotal + a.noProgramTotal + a.notInPlanTotal + a.unknownFilesTotal

/** What the Uses page says of uses, said of jobs. */
export const JOB_MACHINE_WORDS: Readonly<Record<string, string>> = {
  'specs.codeUses.asleep': 'specs.configTables.jobs.machine.asleep',
  'specs.codeUses.startingUp': 'specs.configTables.jobs.machine.startingUp',
  'specs.codeUses.building': 'specs.configTables.jobs.machine.building',
  'specs.codeUses.buildingFirst': 'specs.configTables.jobs.machine.buildingFirst',
  'specs.codeUses.noGraph.notAvailable': 'specs.configTables.jobs.machine.notAvailable',
  'specs.codeUses.noGraph.off': 'specs.configTables.jobs.machine.off',
  'specs.codeUses.unavailable.oldVersion': 'specs.configTables.jobs.machine.oldVersion',
  'specs.codeUses.unavailable.tooMany': 'specs.configTables.jobs.machine.tooMany',
  'specs.codeUses.errors.notRead': 'specs.configTables.jobs.machine.notRead',
  'specs.codeUses.errors.noMachines': 'specs.configTables.jobs.machine.noMachines',
}

/**
 * The repository whose code the map is written with: the one the person chose ('' is none), otherwise the one that the map
 * names already, so that nobody replaces its programs with those of another. Without a map it is the project's first.
 */
export function mapRepository<R extends { id: string }>(plan: Pick<BatchJobs, 'document' | 'documentCode'>, repositories: readonly R[], chosen: string | null): R | null {
  const wanted = chosen ?? (plan.document ? (plan.documentCode ?? '') : null)
  if (wanted === '') return null
  return repositories.find((one) => one.id === wanted) ?? repositories[0] ?? null
}

/** What became of the map; its document stands beside it. */
export const writtenWords = ({ created, suggestions }: WrittenJobMap): Words =>
  created ? { key: 'specs.configTables.jobs.map.written' } : { key: 'specs.configTables.jobs.map.suggested', values: { count: suggestions, suggestions: formatNumber(suggestions) } }

/** Reasons that say how things stand; everything else is a problem. */
const MAP_STANDS: Readonly<Record<string, string>> = {
  nothing_new: 'specs.configTables.jobs.map.nothingNew',
  suggestions_open: 'specs.configTables.jobs.map.open',
}
const MAP_PROBLEMS: Readonly<Record<string, string>> = {
  document_locked: 'specs.configTables.jobs.map.locked',
  document_changed: 'specs.configTables.jobs.map.changing',
  code_not_answered: 'specs.configTables.jobs.map.codeSilent',
}
/** Why no map was written, or why nothing was suggested in the one that is there. */
export function mapRefusal(error: unknown): { stands: Words } | { problem: SpecsProblem } {
  const reason = codeOf(error) === 'conflict' ? (reasonOf(error) ?? '') : ''
  if (Object.hasOwn(MAP_STANDS, reason)) return { stands: { key: MAP_STANDS[reason]! } }
  if (codeOf(error) === 'limit_reached') return { problem: { key: 'specs.configTables.jobs.map.tooLong' } }
  return { problem: Object.hasOwn(MAP_PROBLEMS, reason) ? { key: MAP_PROBLEMS[reason]! } : tablesProblem(error, 'jobs') }
}

/** What was handed to the measurements. */
export function measuredWords({ names, left, already }: JobMeasurementsImported): Words {
  if (already) return { key: 'specs.configTables.jobs.measure.already' }
  if (left > 0) return { key: 'specs.configTables.jobs.measure.some', values: { count: left, names: formatNumber(names), left: formatNumber(left) } }
  return { key: 'specs.configTables.jobs.measure.done', values: { count: names, names: formatNumber(names) } }
}
