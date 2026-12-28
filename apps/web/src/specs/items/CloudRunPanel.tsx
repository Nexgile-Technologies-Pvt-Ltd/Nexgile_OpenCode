/**
 * The run panel on a work item (HND-02 step 8): the latest cloud run's status (announced with `aria-live="polite"`
 * when it changes), workspace, repository and branch, cost so far against the budget, pull request, **Open thread**
 * (WEB-05's workspace page, which opens the project of the main repository where the thread's card is) and **Stop**
 * (the person who asked, and an Admin or owner of the project; the workspace's owner may too, the route decides), with
 * "Status is now set by people" once someone changed the item's status during the run, why a run ended (with the way to
 * trust the repository when that was missing), and the history of earlier runs.
 *
 * `useCloudRuns` reads the item's runs (`specs.cloudRuns.list`), again every 5 s while one is active, or finished a
 * moment ago with its pull request still to come (`awaitsPullRequest`), or finished and its thread goes on
 * (`threadGoesOn`), and the tab is visible, and when the page's project events say something changed.
 */
import { forwardRef, useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CloudRun } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { Notice, PRIMARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { formatList } from '../../format'
import { nameProps } from '../../shell/display'
import { AnswerMarkdown } from '../agent/chat/AnswerMarkdown'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { workItemPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { activeRunOf, awaitsPullRequest, canStop, CLOUD_RUN_POLL_MS, costValues, HELD_KEYS, openThreadHref, resumeHref, runEndKey, runStatusKey, threadGoesOn, trustHref, waitsForRoom, waitsForTurn, waitsForWork } from './cloud-run-model'
import { serverNow } from '../../server-clock'

/** Who started a run, in words. */
function requesterWords(run: CloudRun, t: (key: string) => string): string {
  if (run.source === 'automation' && !run.requestedBy) return t('specs.cloudRun.panel.automation')
  return run.requestedBy ? (run.requestedByName ?? t('specs.cloudRun.panel.deletedUser')) : t('specs.cloudRun.panel.deletedUser')
}

function PullRequestLink({ url }: { url: string }) {
  const number = /\/pull\/(\d+)\/?$/.exec(url)?.[1]
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="break-all underline underline-offset-2" data-run-pr={url}>
      {number ? `#${number}` : url}
    </a>
  )
}

export interface CloudRunPanelViewProps {
  orgSlug: string
  projectKey: string
  /** Newest first. */
  runs: readonly CloudRun[]
  me: string
  /** The item waits for a review: the latest run's pull request is what to open. */
  inReview?: boolean
  /** The person's project actions (`members.manage`: an Admin or owner may stop any run). */
  allowed: readonly string[]
  now: number
  locale?: string
  stopping?: boolean
  /** A refused or failed Stop, or a failed read. */
  problem?: SpecsProblem | null
  onStop(run: CloudRun): void
  onRetry?(): void
}

/** The panel as data (unit tests render it with `react-dom/server`). */
export const CloudRunPanelView = forwardRef<HTMLHeadingElement, CloudRunPanelViewProps>(function CloudRunPanelView(props, heading) {
  const { orgSlug, projectKey, runs, me, allowed, now, locale = 'en', stopping = false, problem = null } = props
  const { t } = useTranslation()
  const id = useId()
  const run = runs[0]
  if (!run) return null
  const earlier = runs.slice(1)
  const end = runEndKey(run)
  const thread = openThreadHref(orgSlug, run)
  const trust = trustHref(orgSlug, projectKey, run)
  const resume = resumeHref(orgSlug, run)
  const stop = canStop(run, me, allowed)
  const started = run.startedAt ?? run.createdAt
  const lookingForPr = awaitsPullRequest(run, now)
  const held = waitsForRoom(run)
  // nothing moves until someone answers: the way to the question is the one thing to press
  const goesOn = threadGoesOn(run)
  const asks = (run.status === 'needs_you' || goesOn === 'asks') && thread !== null
  const review = props.inReview && run.status === 'finished' ? run.prUrl : null
  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-3 rounded-lg border border-border p-4" data-cloud-run={run.id} data-run-status={run.status}>
      <h2 ref={heading} id={`${id}-h`} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('specs.cloudRun.panel.title')}</h2>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1.5 text-label-sm max-md:grid-cols-1">
        <dt className="font-medium text-foreground/70">{t('specs.cloudRun.panel.status')}</dt>
        <dd>
          <span aria-live="polite" aria-atomic="true" className="inline-flex items-center rounded-full border border-border px-2 py-0.5" data-run-status-text="">
            {t(runStatusKey(run))}
          </span>
          {run.mode === 'chat' && <span className="ml-2 text-foreground/70">{t('specs.cloudRun.panel.readOnly')}</span>}
        </dd>
        {run.story && (
          <>
            <dt className="font-medium text-foreground/70">{t('specs.cloudRun.panel.story')}</dt>
            <dd data-run-story={run.story.id}>
              <span {...nameProps(run.story.title, 200)} />
              {run.itemKeys.length > 1 && (
                <span className="block text-foreground/70">
                  {t('specs.cloudRun.panel.storyTasks', { count: run.itemKeys.length })}{' '}
                  {run.itemKeys.map((key, n) => <span key={key}>{n > 0 && ', '}<ShellLink href={workItemPath(orgSlug, projectKey, key)} className="font-mono underline underline-offset-2">{key}</ShellLink></span>)}
                </span>
              )}
            </dd>
          </>
        )}
        <dt className="font-medium text-foreground/70">{t('specs.cloudRun.panel.workspace')}</dt>
        <dd>{run.workspaceName !== null ? <span {...nameProps(run.workspaceName)} /> : <span className="text-foreground/70">{t('specs.cloudRun.panel.workspaceGone')}</span>}</dd>
        <dt className="font-medium text-foreground/70">{t('specs.cloudRun.panel.repository')}</dt>
        <dd className="break-all font-mono">{run.repository ?? t('specs.cloudRun.panel.none')}</dd>
        {run.mode !== 'chat' && (
          <>
            <dt className="font-medium text-foreground/70">{t('specs.cloudRun.panel.branch')}</dt>
            <dd className="break-all font-mono" data-run-branch="">{run.branch ?? t('specs.cloudRun.panel.none')}</dd>
          </>
        )}
        {run.seesCosts && (
          <>
            <dt className="font-medium text-foreground/70">{t('specs.cloudRun.panel.cost')}</dt>
            <dd data-run-cost="">{t('specs.cloudRun.panel.costValue', costValues(run))}</dd>
          </>
        )}
        {/* A run that only reads makes neither a branch nor a pull request: "None yet" would promise one */}
        {run.mode !== 'chat' && (
          <>
            <dt className="font-medium text-foreground/70">{t('specs.cloudRun.panel.pullRequest')}</dt>
            <dd>
              {run.prUrl
                ? <PullRequestLink url={run.prUrl} />
                : <span className="text-foreground/70" data-run-pr-pending={lookingForPr || undefined}>{t(lookingForPr ? 'specs.cloudRun.panel.pullRequestPending' : 'specs.cloudRun.panel.none')}</span>}
            </dd>
          </>
        )}
        <dt className="font-medium text-foreground/70">{t('specs.cloudRun.panel.startedBy')}</dt>
        <dd>
          <span {...nameProps(requesterWords(run, t))} />{' '}
          <time dateTime={started} className="text-foreground/70">{relativeTime(started, now, locale) ?? ''}</time>
        </dd>
      </dl>
      {run.statusSync === 'off' && <p className="text-label-sm" data-run-status-by-people="">{t('specs.cloudRun.panel.statusByPeople')}</p>}
      {end && (
        <div className="flex flex-col gap-1 text-label-sm" data-run-end={run.errorCode ?? 'other'}>
          <p className="font-medium">{t(end)}</p>
          {trust ? <p className="text-foreground/70">{t('specs.cloudRun.panel.trustHint')}</p> : run.errorMessage && run.errorMessage !== t(end) && <p className="whitespace-pre-line break-words text-foreground/70">{run.errorMessage}</p>}
          {resume && <p className="text-foreground/70">{t('specs.cloudRun.panel.resumeHint')}</p>}
        </div>
      )}
      {run.status === 'finished' && run.mode === 'chat' && <p className="text-label-sm" data-run-answered="">{t('specs.cloudRun.panel.answered')}</p>}
      {run.status === 'finished' && run.mode !== 'chat' && !run.prUrl && !lookingForPr && run.errorMessage && (
        <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-run-no-pr="">
          <p>{t('specs.cloudRun.panel.noPullRequest')}</p>
          <AnswerMarkdown text={run.errorMessage} citations={[]} place={null} />
        </div>
      )}
      {waitsForWork(run) && <p className="text-label-sm" data-run-waits-for-work="">{t('specs.cloudRun.panel.waitsForWork', { keys: formatList(run.waitsFor.slice(0, 5)), count: run.waitsFor.length })}</p>}
      {held && <p className="text-label-sm" data-run-held={held}>{t(HELD_KEYS[held])}</p>}
      {waitsForTurn(run) && <p className="text-label-sm" data-run-waits="">{t('specs.cloudRun.panel.waitsForTurn')}</p>}
      {goesOn === 'works' && <p className="text-label-sm" data-run-works-again="">{t('specs.cloudRun.panel.worksAgain')}</p>}
      {asks && <p className="text-label-sm" data-run-asks="">{t('specs.cloudRun.panel.needsYou')}</p>}
      {(thread || stop || trust || resume || review) && (
        <div className="flex flex-wrap gap-2">
          {review && (
            <a href={review} target="_blank" rel="noopener noreferrer" className={asks ? 'inline-flex h-8 items-center rounded-md border border-border px-3 text-label-sm hover:bg-foreground/5' : `${PRIMARY_BUTTON_CLASS} h-8 px-3 text-label-sm`} data-run-review="">
              {t('specs.cloudRun.panel.reviewPullRequest')}
            </a>
          )}
          {trust && <ShellLink href={trust} className="inline-flex h-8 items-center rounded-md border border-border px-3 text-label-sm hover:bg-foreground/5" data-run-trust="">{t('specs.cloudRun.panel.trust')}</ShellLink>}
          {resume && <ShellLink href={resume} className="inline-flex h-8 items-center rounded-md border border-border px-3 text-label-sm hover:bg-foreground/5" data-run-resume="">{t('specs.cloudRun.panel.openWorkspace')}</ShellLink>}
          {thread && <ShellLink href={thread} className={asks ? `${PRIMARY_BUTTON_CLASS} h-8 px-3 text-label-sm` : 'inline-flex h-8 items-center rounded-md border border-border px-3 text-label-sm hover:bg-foreground/5'} data-run-open-thread="">{t('specs.cloudRun.panel.openThread')}</ShellLink>}
          {stop && (
            <SecondaryButton onClick={() => props.onStop(run)} disabled={stopping} aria-disabled={stopping} data-run-stop="">
              {stopping ? t('specs.cloudRun.panel.stopping') : t('specs.cloudRun.panel.stop')}
            </SecondaryButton>
          )}
        </div>
      )}
      {problem && <SpecsProblemNotice problem={problem} onRetry={props.onRetry} />}
      {earlier.length > 0 && (
        <details className="text-label-sm" data-run-history="">
          <summary className="cursor-pointer font-medium">{t('specs.cloudRun.panel.history', { count: earlier.length })}</summary>
          <ol className="mt-2 flex flex-col gap-1.5">
            {earlier.map(r => {
              const why = runEndKey(r)
              return (
                <li key={r.id} className="flex flex-wrap items-baseline gap-x-2" data-run-history-row={r.id} data-run-status={r.status}>
                  <span className="font-medium">{t(runStatusKey(r))}</span>
                  {why && <span>{t(why)}</span>}
                  <span {...nameProps(requesterWords(r, t))} />
                  <time dateTime={r.createdAt} className="text-foreground/70">{relativeTime(r.createdAt, now, locale) ?? ''}</time>
                  {r.seesCosts && <span>{t('specs.cloudRun.panel.costValue', costValues(r))}</span>}
                  {r.prUrl && <PullRequestLink url={r.prUrl} />}
                </li>
              )
            })}
          </ol>
        </details>
      )}
    </section>
  )
})

export interface CloudRunsState {
  runs: CloudRun[]
  loaded: boolean
  problem: SpecsProblem | null
  stopping: boolean
  reload(): Promise<void>
  stop(run: CloudRun): Promise<void>
}

/** The item's runs: read when the page opens, every 5 s while one is active, its pull request is on its way or its thread goes on (tab visible), and on `reload()`. */
export function useCloudRuns(client: SpecsClient, orgId: string, itemKey: string, on = true): CloudRunsState {
  const [runs, setRuns] = useState<CloudRun[]>([])
  const [loaded, setLoaded] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [stopping, setStopping] = useState(false)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])

  const reload = useCallback(async () => {
    if (!on) return
    try {
      const answer = await client.call('specs.cloudRuns.list', { params: { orgId, key: itemKey }, query: { limit: 20 } })
      if (!live.current) return
      setRuns(answer.runs)
      setLoaded(true)
      setProblem(p => (p?.retryable ? null : p))
    } catch (error) {
      if (!live.current) return
      const found = specsProblem(error)
      setLoaded(true)
      if (!found.silent) setProblem({ ...found, retryable: true })
    }
  }, [client, orgId, itemKey, on])

  useEffect(() => {
    void reload()
  }, [reload])

  const active = activeRunOf(runs) !== null || (runs[0] !== undefined && (awaitsPullRequest(runs[0], serverNow()) || threadGoesOn(runs[0]) !== null))
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') void reload()
    }, CLOUD_RUN_POLL_MS)
    return () => clearInterval(timer)
  }, [active, reload])

  const stop = useCallback(async (run: CloudRun) => {
    setStopping(true)
    setProblem(null)
    try {
      const answer = await client.call('specs.cloudRuns.stop', { params: { orgId, runId: run.id } })
      if (!live.current) return
      setRuns(list => list.map(r => (r.id === answer.run.id ? answer.run : r)))
    } catch (error) {
      if (!live.current) return
      const found = specsProblem(error)
      if (!found.silent) setProblem(found)
    } finally {
      if (live.current) setStopping(false)
    }
  }, [client, orgId])

  return { runs, loaded, problem, stopping, reload, stop }
}

/** A notice for a run the dialog just started (read out once). */
export function RunStartedNotice({ itemKey }: { itemKey: string }) {
  const { t } = useTranslation()
  return <Notice tone="info"><span data-run-started="">{t('specs.cloudRun.panel.started', { key: itemKey })}</span></Notice>
}
