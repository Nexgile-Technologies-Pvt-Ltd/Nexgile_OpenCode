/**
 * The jobs of a plan in the order that their waits make (DBR-6), chain by chain: when each one starts or what it waits for,
 * how long it usually takes and until when it must have ended. **To look at** holds the jobs that wait for themselves, for a
 * job that the plan does not have, or that end too late by the usual durations.
 */
import { useCallback, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BATCH_JOB_VIEWS, CONFIG_TABLE_LIMITS, type BatchJobChain, type BatchJobs, type PlannedBatchJob } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { useChoicesInAddress, useTyped } from '../hooks/useInAddress'
import { Circles } from './JobFacts'
import { byChain, chainWords, JOB_VIEW_KEYS, minutesWords, type JobsView } from './jobs-model'
import { tablesProblem } from './model'
import { usePages } from './usePages'

const L = CONFIG_TABLE_LIMITS
/** Names of one cell that are listed at first. */
const NAMES = 12

interface JobsQuery {
  view: JobsView
  chain: number | null
  search: string
}
const ALL_JOBS = { view: 'all', chain: '', search: '' } as const
export type ReadJobs = (query: { view: JobsView; chain?: number; search?: string; offset?: number }) => Promise<BatchJobs>

interface JobListProps {
  orgId: string
  projectId: string
  /** The import that is shown. */
  version: number
  readPage: ReadJobs
  /** What the page says of the whole plan, whenever it was read. */
  onRead(plan: BatchJobs): void
  /** Has the agent write the rules of a chain; null while this person or this organisation cannot. */
  onAskAgent: ((chain: BatchJobChain, from: Element) => void) | null
  onNewer(): void
}

const nameOf = (job: PlannedBatchJob): string => job.name
const problemOf = (error: unknown) => tablesProblem(error, 'jobs')

export function JobList({ orgId, projectId, version, readPage, onRead, onAskAgent, onNewer }: JobListProps) {
  const { t } = useTranslation()
  const id = useId()
  const [asked, setAsked] = useChoicesInAddress<{ view: JobsView; chain: string; search: string }>(ALL_JOBS, { view: BATCH_JOB_VIEWS })
  const [typed, setTyped] = useTyped(asked.search)
  const query = useMemo<JobsQuery>(() => ({ ...asked, chain: /^\d{1,6}$/.test(asked.chain) ? Number(asked.chain) : null }), [asked])
  const onQuery = ({ chain, ...next }: JobsQuery) => setAsked({ ...next, chain: chain === null ? '' : String(chain) })
  /** The plan as it was read last: its numbers and chains stay while another view loads. */
  const [plan, setPlan] = useState<BatchJobs | null>(null)
  const read = useCallback(
    async ({ view, chain, search, offset }: JobsQuery & { offset?: number }) => {
      const page = await readPage({ view, ...(chain === null ? {} : { chain }), ...(search ? { search } : {}), ...(offset ? { offset } : {}) })
      setPlan(page)
      onRead(page)
      return page
    },
    [readPage, onRead],
  )
  const { state, found, items, busy, problem, count, show, loadMore, reload } = usePages({ orgId, projectId, version, query, onQuery, readPage: read, keyOf: nameOf, problemOf, onNewer })
  const look = (event: FormEvent) => {
    event.preventDefault()
    show({ search: typed.trim() })
  }
  return (
    <section aria-labelledby={`${id}-title`} aria-busy={busy || state.status === 'loading'} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-config-jobs={found?.total} data-config-jobs-view={query.view}>
      <div className="max-w-3xl min-w-0">
        <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.configTables.jobs.listTitle')}</h2>
        <p className="text-label-sm text-foreground/70">{t('specs.configTables.jobs.listIntro')}</p>
      </div>
      {plan && plan.circlesTotal > 0 && (
        <Notice tone="info">
          <div className="min-w-0" data-config-jobs-circles={plan.circlesTotal}><Circles circles={plan.circles} total={plan.circlesTotal} /></div>
        </Notice>
      )}
      <div className="flex min-w-0 flex-wrap gap-1" role="group" aria-label={t('specs.configTables.jobs.view.label')}>
        {BATCH_JOB_VIEWS.map((one) => (
          <button
            key={one}
            type="button"
            aria-pressed={query.view === one}
            onClick={() => show({ view: one })}
            className={`min-h-9 rounded-lg px-3 py-1.5 text-left text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${query.view === one ? 'bg-accent-tint text-accent' : 'hover:bg-foreground/5'}`}
            data-config-view={one}
          >
            {t(JOB_VIEW_KEYS[one])}{plan && <span className="tabular-nums"> ({formatNumber(plan.counts[one])})</span>}
          </button>
        ))}
      </div>
      <form onSubmit={look} role="search" className="grid min-w-0 max-w-3xl grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-chain`} className="text-label-sm font-medium">{t('specs.configTables.jobs.chainLabel')}</label>
          <select id={`${id}-chain`} value={query.chain ?? ''} onChange={(event) => show({ chain: event.target.value === '' ? null : Number(event.target.value) })} className={SPECS_FIELD} data-config-chain="">
            <option value="">{t('specs.configTables.jobs.allChains')}</option>
            {plan?.chains.map((chain) => {
              const words = chainWords(chain.number, plan.chains)
              return <option key={chain.number} value={chain.number}>{t(words.key, words.values)}</option>
            })}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('specs.configTables.jobs.search')}</label>
          <input id={`${id}-search`} type="search" value={typed} maxLength={L.searchChars} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(event) => setTyped(event.target.value)} className={SPECS_FIELD} data-config-search="" />
        </div>
        <SecondaryButton type="submit" className="min-h-11">{t('specs.configTables.rowsOf.find')}</SecondaryButton>
      </form>
      {state.status === 'error' && <SpecsProblemNotice problem={problemOf(state.error)} onRetry={reload} />}
      {found && (
        <p ref={count} role="status" tabIndex={-1} className="text-label-sm text-foreground/70 outline-none" data-config-jobs-shown="">
          {found.total === 0 ? t(query.view === 'look' && query.search === '' ? 'specs.configTables.jobs.nothingToLookAt' : 'specs.configTables.jobs.none') : t('specs.configTables.jobs.shown', { count: found.total, shown: formatNumber(items.length), total: formatNumber(found.total) })}
        </p>
      )}
      {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.configTables.loading')} />}
      {items.length > 0 && <JobTable jobs={items} chains={plan?.chains ?? []} onAskAgent={onAskAgent} />}
      <SpecsProblemNotice problem={problem} />
      {found && items.length < found.total && <SecondaryButton className="self-start" disabled={busy} aria-disabled={busy} onClick={() => void loadMore()} data-config-jobs-more="">{t('specs.configTables.jobs.more', { jobs: formatNumber(Math.min(L.jobsPage, found.total - items.length)) })}</SecondaryButton>}
    </section>
  )
}

const HEADINGS = ['place', 'job', 'starts', 'waits', 'duration', 'ends', 'latest', 'days', 'runs', 'owner'] as const
const HEADING_KEYS: Readonly<Record<(typeof HEADINGS)[number], string>> = {
  place: 'specs.configTables.jobs.column.place',
  job: 'specs.configTables.jobs.column.job',
  starts: 'specs.configTables.jobs.column.starts',
  waits: 'specs.configTables.jobs.column.waits',
  duration: 'specs.configTables.jobs.column.duration',
  ends: 'specs.configTables.jobs.column.ends',
  latest: 'specs.configTables.jobs.column.latest',
  days: 'specs.configTables.jobs.column.days',
  runs: 'specs.configTables.jobs.column.runs',
  owner: 'specs.configTables.jobs.column.owner',
}
const CELL = 'px-3 py-2 align-top'

export function JobTable({ jobs, chains, onAskAgent }: { jobs: readonly PlannedBatchJob[]; chains: readonly BatchJobChain[]; onAskAgent: JobListProps['onAskAgent'] }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div data-keeps-place="jobs" className="max-h-[70vh] min-w-0 overflow-auto rounded-md border border-border [container-type:inline-size]" tabIndex={0} role="region" aria-label={t('specs.configTables.jobs.region')}>
      <table className="w-full border-collapse text-left text-label-sm">
        <thead className="sticky top-0 z-10 bg-background">
          <tr className="border-b border-border">
            {HEADINGS.map((heading) => <th key={heading} scope="col" className="px-3 py-2 align-bottom font-medium">{t(HEADING_KEYS[heading])}</th>)}
          </tr>
        </thead>
        {byChain(jobs).map(({ chain: number, jobs: ofChain }, at) => {
          const words = chainWords(number, chains)
          const chain = chains.find((one) => one.number === number)
          return (
            <tbody key={`${number ?? 'alone'}/${at}`} className="divide-y divide-border border-b border-border" aria-labelledby={`${id}-${at}`} data-config-chain-jobs={number ?? 'alone'}>
              <tr className="bg-foreground/[0.04]">
                <th id={`${id}-${at}`} scope="rowgroup" colSpan={HEADINGS.length} className="px-3 py-2 font-medium">
                  <span className="sticky left-3 flex w-fit max-w-[calc(100cqw-1.5rem)] min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="min-w-0 wrap-anywhere">{t(words.key, words.values)}</span>
                    {chain && chain.longest.jobs.length > 1 && <Longest chain={chain} />}
                    {chain && onAskAgent && <button type="button" className="rounded-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={(event) => onAskAgent(chain, event.currentTarget)} aria-label={t('specs.configTables.jobs.askOf', { number: formatNumber(chain.number) })} data-config-ask-agent={chain.number}>{t('specs.configTables.jobs.ask')}</button>}
                  </span>
                </th>
              </tr>
              {ofChain.map((job) => <JobRow key={job.name} job={job} />)}
            </tbody>
          )
        })}
      </table>
    </div>
  )
}

/** The way from job to job that takes the longest: nothing makes the chain end earlier. */
function Longest({ chain: { longest } }: { chain: BatchJobChain }) {
  const { t } = useTranslation()
  const time = longest.minutes === null ? null : minutesWords(longest.minutes)
  const way = `${longest.jobs.join(', ')}${longest.jobsTotal > longest.jobs.length ? ', …' : ''}`
  return (
    <span className="min-w-0 font-normal text-foreground/70 wrap-anywhere" data-config-longest={longest.minutes ?? ''}>
      {time ? t('specs.configTables.jobs.longest', { way, time: t(time.key, time.values) }) : t('specs.configTables.jobs.longestOnly', { way })}
      {time && longest.unknown > 0 && <> {t('specs.configTables.jobs.longestUnknown', { count: longest.unknown, jobs: formatNumber(longest.unknown) })}</>}
    </span>
  )
}

function JobRow({ job }: { job: PlannedBatchJob }) {
  const { t } = useTranslation()
  const words = (minutes: number) => {
    const { key, values } = minutesWords(minutes)
    return t(key, values)
  }
  const look = job.inCircle || job.lateBy !== null || job.waitsForJobs.some((wait) => !wait.known)
  return (
    <tr data-config-job={job.name} data-config-job-place={job.place} data-config-job-look={look || undefined}>
      <td className={`${CELL} tabular-nums text-foreground/70`}>{formatNumber(job.place)}</td>
      <th scope="row" className={`${CELL} max-w-xs min-w-28 font-normal`}>
        <bdi className="font-mono font-medium wrap-anywhere">{job.name}</bdi>
        {job.inCircle && <strong className="block font-medium" data-config-in-circle="">{t('specs.configTables.jobs.inCircle')}</strong>}
        {job.group && <span className="block text-foreground/70 wrap-anywhere">{job.group}</span>}
      </th>
      <td className={`${CELL} tabular-nums`}>{job.starts.length > 0 && <Names names={job.starts.map((time) => ({ key: time, words: <span className="whitespace-nowrap">{time}</span> }))} />}</td>
      <td className={`${CELL} max-w-md min-w-40`}>
        {job.waitsForJobs.length > 0 && <Names mono names={job.waitsForJobs.map(({ name, known }) => ({ key: name, words: <><bdi>{name}</bdi>{!known && <strong className="font-sans font-medium" data-config-unknown-job={name}> {t('specs.configTables.jobs.unknownJob')}</strong>}</> }))} />}
        {job.waitsForFiles.length > 0 && <div className="flex min-w-0 flex-wrap gap-x-1"><span className="text-foreground/70">{t('specs.configTables.jobs.files')}</span> <Names mono names={job.waitsForFiles.map((name) => ({ key: name, words: <bdi>{name}</bdi> }))} /></div>}
      </td>
      <td className={`${CELL} whitespace-nowrap tabular-nums`}>{job.minutes !== null && words(job.minutes)}</td>
      <td className={`${CELL} tabular-nums`}>{job.ends}</td>
      <td className={`${CELL} min-w-24 tabular-nums`}>
        {job.latestEnd}
        {job.lateBy !== null && <strong className="block font-medium" data-config-late={job.lateBy}>{t('specs.configTables.jobs.late', { time: words(job.lateBy) })}</strong>}
      </td>
      <td className={`${CELL} min-w-24 wrap-anywhere`}><bdi>{job.calendar}</bdi></td>
      <td className={`${CELL} min-w-24 font-mono wrap-anywhere`}>{job.runs === '-' ? <span className="font-sans text-foreground/70">{t('specs.configTables.jobs.runsNothing')}</span> : <bdi>{job.runs}</bdi>}</td>
      <td className={`${CELL} min-w-28 wrap-anywhere`}><bdi>{job.owner}</bdi>{job.remarks && <span className="block text-foreground/70"><bdi>{job.remarks}</bdi></span>}</td>
    </tr>
  )
}

/** The names of one cell: a job can wait for a hundred others. */
function Names({ names, mono = false }: { names: ReadonlyArray<{ key: string; words: ReactNode }>; mono?: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const shown = open ? names : names.slice(0, NAMES)
  return (
    <span className={`wrap-anywhere ${mono ? 'font-mono' : ''}`}>
      {shown.map(({ key, words }, i) => <span key={key}>{i > 0 && ', '}{words}</span>)}
      {shown.length < names.length && (
        <> <button type="button" className="rounded-sm font-sans text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => setOpen(true)} data-config-names-more="">{t('specs.configTables.jobs.moreNames', { count: names.length - shown.length, names: formatNumber(names.length - shown.length) })}</button></>
      )}
    </span>
  )
}
