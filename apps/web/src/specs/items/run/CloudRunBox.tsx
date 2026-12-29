/**
 * "Cowork builds this" in a work item (CWK-2): the newest cloud run as six bars, what goes on now in one line, the time and the money, **Watch**
 * (the run's page) and **Stop**. What it waits for, why it ended and what a person has to do stand in the place of that line. Under it
 * are the film of how it was tried out (`TriedOut.tsx`) and the runs before it, each with a link to its page.
 *
 * It is on the new screens and only for a run that has steps; `CloudRunPanel.tsx` shows every other.
 */
import { forwardRef, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, CircleCheck, CircleStop, Clock, LoaderCircle, MessageCircleQuestion, type LucideIcon } from 'lucide-react'
import { cloudRunAiWait, isActiveCloudRunStatus, type CloudRun } from '@nexgile/platform-client'
import { relativeTime } from '../../../cloud/agents/relative-time'
import { formatNumber } from '../../../format'
import { PRIMARY_BUTTON_CLASS, SecondaryButton } from '../../../pages/page-parts'
import { nameProps } from '../../../shell/display'
import { ShellLink, SpecsProblemNotice } from '../../components/parts'
import { cloudRunPath, workItemPath } from '../../paths'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import type { SpecsProblem } from '../../specs-errors'
import { awaitsPullRequest, canStop, runEndKey, runStatusKey } from '../cloud-run-model'
import { useSectionHeading } from '../ItemFold'
import { barWords, dollars, effortWords, nowWords, reasonWords, STAGE_TITLES, stageOf, startedWords, STEP_NAMES, STEP_STATES, stepNow, stepsOf, uncheckedSteps, withoutPrice, type PullRequestState, type RunStage } from './run-model'
import { asksInThread, OlderRuns, RUN_LINK, RunNotes, RunWays } from './RunNotes'
import { RunAiTrouble } from './RunAiTrouble'
import { RunBars } from './RunSteps'
import { TriedInBox } from './TriedOut'
import './run.css'

const STAGE_ICONS: Readonly<Record<RunStage, LucideIcon>> = {
  waits: Clock, starting: LoaderCircle, works: LoaderCircle, asks: MessageCircleQuestion,
  ready: CircleCheck, merged: CircleCheck, closed: CircleCheck, finished: CircleCheck, stopped: CircleStop, failed: CircleAlert,
}

export interface CloudRunBoxProps {
  orgId: string
  orgSlug: string
  projectKey: string
  itemKey: string
  client: SpecsClient
  /** Newest first; the first one has steps. */
  runs: readonly CloudRun[]
  me: string
  /** The person's project actions (`members.manage`: an Admin or owner may stop any run). */
  allowed: readonly string[]
  /** The first run's pull request, as the item knows it. */
  pullRequest: PullRequestState
  now: number
  isStopping?: boolean
  problem?: SpecsProblem | null
  onStop(run: CloudRun): void
  /** Reads the runs again. */
  onRetry(): void
  /** Reads older runs too; absent when all are listed. */
  onOlder?: (() => void) | undefined
}

export const CloudRunBox = forwardRef<HTMLHeadingElement, CloudRunBoxProps>(function CloudRunBox(props, heading) {
  const { orgId, orgSlug, projectKey, itemKey, client, runs, me, allowed, pullRequest, now, isStopping = false, problem = null } = props
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const Heading = useSectionHeading()
  const run = runs[0]
  if (!run) return null
  const stage = stageOf(run, now, pullRequest)
  const steps = stepsOf(run, run.round)
  const atWork = stepNow(run)
  const effort = effortWords(run, now, t, locale)
  const isOver = !isActiveCloudRunStatus(run.status)
  // A run that came to its end can still have tests that fail: the box says so, and has no tick
  const failed = isOver ? steps.filter((step) => step.state === 'failed') : []
  // Built, and still something that nobody could look at: said in words, the bar alone has only a sign for it
  const toldSteps = [...failed, ...(stage === 'ready' || stage === 'merged' || stage === 'closed' ? uncheckedSteps(steps) : [])]
  const Icon = failed.length > 0 && STAGE_ICONS[stage] === CircleCheck ? CircleAlert : STAGE_ICONS[stage]
  return (
    <section aria-labelledby={`${id}-h`} className="run-box" data-cloud-run={run.id} data-run-status={run.status} data-stage={stage} data-trouble={failed.length > 0 ? '' : undefined}>
      <header>
        <Heading ref={heading} id={`${id}-h`} tabIndex={-1} className="flex min-w-0 items-center gap-2 text-label font-semibold outline-none">
          <Icon aria-hidden="true" className="run-box-icon size-4 shrink-0" />
          {t(STAGE_TITLES[stage])}
        </Heading>
        {effort && <span className="run-box-effort" data-run-effort="">{effort}</span>}
      </header>
      {run.story && (
        <p className="text-label-sm" data-run-story={run.story.id}>
          {t('specs.cloudRun.panel.story')}: <span {...nameProps(run.story.title, 200)} />
          {run.itemKeys.length > 1 && (
            <>
              {', '}{t('specs.cloudRun.panel.storyTasks', { count: run.itemKeys.length })}{' '}
              {run.itemKeys.map((key, n) => <span key={key}>{n > 0 && ', '}<ShellLink href={workItemPath(orgSlug, projectKey, key)} className="font-mono underline underline-offset-2">{key}</ShellLink></span>)}
            </>
          )}
        </p>
      )}
      <RunBars steps={steps} />
      {/* The numbers change every few seconds: read aloud is only which step it is at */}
      <p aria-live="polite" aria-atomic="true" className="sr-only" data-run-aloud="">{t(STAGE_TITLES[stage])}{atWork ? `. ${barWords(steps, steps.indexOf(atWork), t)}` : ''}</p>
      {awaitsPullRequest(run, now) && <p className="text-label-sm" data-run-pr-pending="">{t('specs.cloudRun.steps.reason.awaitsPullRequest')}</p>}
      <RunNotes client={client} orgId={orgId} orgSlug={orgSlug} projectKey={projectKey} run={run} now={now} />
      <RunAiTrouble client={client} orgId={orgId} orgSlug={orgSlug} run={run} />
      {toldSteps.map((step) => (
        <p key={step.step} className="text-label-sm" data-run-failed={step.state === 'failed' ? step.step : undefined} data-run-unchecked={step.state === 'failed' ? undefined : step.step}>
          {t('specs.cloudRun.box.stepFailed', { step: t(STEP_NAMES[step.step]), why: reasonWords({ ...step, summary: null }, t, locale) ?? t(STEP_STATES[step.state]) })}
        </p>
      ))}
      <div className="run-box-foot">
        {stage === 'works' && run.status === 'running' && !cloudRunAiWait(run) && <p data-run-now="">{t('specs.cloudRun.now.line', { what: nowWords(atWork, t, locale, steps) })}</p>}
        {stage === 'starting' && <p data-run-starting="">{t('specs.cloudRun.now.starting')}</p>}
        <ShellLink href={cloudRunPath(orgSlug, projectKey, itemKey, run.id)} className={isOver && !asksInThread(orgSlug, run) ? `${PRIMARY_BUTTON_CLASS} h-8 px-3 text-label-sm` : RUN_LINK} data-run-watch="">
          {t(isOver ? 'specs.cloudRun.box.look' : 'specs.cloudRun.box.watch')}
        </ShellLink>
        {(asksInThread(orgSlug, run) || runEndKey(run) !== null) && <RunWays orgSlug={orgSlug} projectKey={projectKey} run={run} />}
        {canStop(run, me, allowed) && (
          <SecondaryButton onClick={() => props.onStop(run)} disabled={isStopping} aria-disabled={isStopping} className="h-8 !px-3 text-label-sm !text-destructive" data-run-stop="">
            {t(isStopping ? 'specs.cloudRun.panel.stopping' : 'specs.cloudRun.panel.stop')}
          </SecondaryButton>
        )}
      </div>
      <TriedInBox key={run.id} orgId={orgId} run={run} client={client} onReload={props.onRetry} />
      {problem && <SpecsProblemNotice problem={problem} onRetry={props.onRetry} />}
      {runs.length > 1 && (
        <details className="text-label-sm" data-run-history="">
          <summary className="cursor-pointer font-medium">{t('specs.cloudRun.panel.history', { runs: props.onOlder ? `${formatNumber(runs.length - 1)}+` : formatNumber(runs.length - 1) })}</summary>
          <ol className="mt-2 flex flex-col gap-1.5">
            {runs.slice(1).map((before) => (
              <li key={before.id} className="flex flex-wrap items-baseline gap-x-2" data-run-history-row={before.id} data-run-status={before.status}>
                <ShellLink href={cloudRunPath(orgSlug, projectKey, itemKey, before.id)} className="font-medium underline underline-offset-2">{t(runStatusKey(before))}</ShellLink>
                {runEndKey(before) && <span>{t(runEndKey(before)!)}</span>}
                <span className="text-foreground/70">{startedWords(before, t)}</span>
                <time dateTime={before.createdAt} className="text-foreground/70">{relativeTime(before.createdAt, now, locale) ?? ''}</time>
                {before.seesCosts && before.spentUsd !== null && !withoutPrice(before) && <span>{dollars(before.spentUsd, locale)}</span>}
              </li>
            ))}
          </ol>
          <OlderRuns onOlder={props.onOlder} />
        </details>
      )}
    </section>
  )
})
