/**
 * The page of one cloud run, `/o/:orgSlug/specs/:projectKey/items/:itemKey/runs/:runId` (CWK-2): what was asked, what started it, what
 * each step did with its time and its numbers, what the second agent's checks left (`RunLeft`), and what a person does now: **Ask for a change**, **Read pull request 219**. Each round has steps of
 * its own; the one that a person asked for last stands open, with their words.
 *
 * A run that is over names the item that would be next, and asks whether to start it (CWK-8, `NextAfterRun`).
 *
 * It stays as new as the run (`run-live.ts`). A run without steps, made before they existed, is the panel as it always was.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Shield } from 'lucide-react'
import { isActiveCloudRunStatus, type CloudRun, type SpecProjectDetail, type WorkItemDetail } from '@nexgile/platform-client'
import { CopyLinkButton } from '../../../cloud/agents/CopyLinkButton'
import { relativeTime } from '../../../cloud/agents/relative-time'
import { formatDate } from '../../../format'
import { PRIMARY_BUTTON_CLASS, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { nameProps } from '../../../shell/display'
import NotFoundPage from '../../../shell/NotFoundPage'
import { useFlag } from '../../../shell/flags'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { useShellSearch } from '../../../shell/router'
import { useSession } from '../../../shell/session'
import { PageBar } from '../../components/PageBar'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { ProjectFrame } from '../../components/ProjectFrame'
import { useSearchAndAgent } from '../../components/useSearchAndAgent'
import { useProjectEvents, type SpecsClient } from '../../hooks/useSpecsProject'
import { WhatFollows } from '../../outside-actions/WhatFollows'
import { WithProject } from '../../pages/ProjectHomePage'
import { MODEL_WORD_NAMES } from '../../model-words/model-words'
import { cloudRunPath, workItemPath } from '../../paths'
import { awaitsPullRequest, canStop, mayTryAgain, openThreadHref, runInCloudHref } from '../cloud-run-model'
import { CloudRunPanelView } from '../CloudRunPanel'
import { itemRights } from '../model'
import { NextAfterRun } from '../next/NextAfterRun'
import { AskForChange } from './AskForChange'
import { filmPlaceOf, withFilmPlace } from './film-model'
import { useCloudRun } from './run-live'
import { barWords, dollars, effortWords, hasSteps, nowWords, pullRequestHost, pullRequestNumber, pullRequestStateOf, replacedWords, showsModel, STAGE_CHIPS, stageOf, startedWords, stepNow, stepsOf, withoutPrice } from './run-model'
import { RunAiTrouble } from './RunAiTrouble'
import { hasLeft, RunLeftCard } from './RunLeft'
import { shownTry } from './try-model'
import { RunNotes, RunWays } from './RunNotes'
import { RunStepList } from './RunSteps'
import { keepFilmPlace, TriedOnPage } from './TriedOut'
import '../item-screen.css'
import './run.css'

/** The item of the run, for its title and what became of the pull request; null until it is read, and when it cannot be. */
function useItemOf(client: SpecsClient, orgId: string, itemKey: string): { item: WorkItemDetail | null; reload(): void } {
  const [item, setItem] = useState<WorkItemDetail | null>(null)
  // the newest reading; none once the page is left
  const round = useRef(0)
  useEffect(() => () => { round.current++ }, [])
  const reload = useCallback(() => {
    const mine = ++round.current
    client.call('specs.workItems.get', { params: { orgId, key: itemKey } }).then(
      (read) => { if (mine === round.current) setItem(read) },
      () => {}, // the run says the rest, with the item's key for a title
    )
  }, [client, orgId, itemKey])
  useEffect(reload, [reload])
  return { item, reload }
}

function RunPage({ org, project, itemKey, runId, client }: { org: CurrentOrg; project: SpecProjectDetail; itemKey: string; runId: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const state = useCloudRun(client, org.orgId, runId)
  const { item, reload: reloadItem } = useItemOf(client, org.orgId, itemKey)
  const { run, reload } = state
  useProjectEvents(org.orgId, project.id, () => {
    void reload()
    reloadItem()
  })
  // The pull request is linked to the item a moment after the run ends
  const status = run?.status
  useEffect(() => {
    if (status) reloadItem()
  }, [status, run?.prUrl, reloadItem])
  const actions = useSearchAndAgent(org, project)
  const usesAi = useFlag('cloud.ai', org.orgId)
  const isOfItem = !run || run.itemKey === itemKey || run.itemKeys.includes(itemKey)
  if (state.is === 'missing' || !isOfItem || (run && run.projectId !== project.id)) return <NotFoundPage />
  const now = serverNow()
  const allowed = project.allowed
  const me = session?.user.id ?? ''
  const next = run && (
    <>
      {usesAi && <NextAfterRun client={client} org={org} project={project} run={run} seen={`${run.status} ${run.round} ${item?.status ?? ''} ${item?.version ?? ''}`} />}
      {run.status === 'finished' && <WhatFollows client={client} at={{ orgId: org.orgId, projectId: project.id, orgSlug: org.slug, projectKey: project.key }} of={{ from: 'run', runId: run.id }} />}
    </>
  )
  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="items"
      title={t('specs.cloudRun.page.title', { key: itemKey })}
      bar={<PageBar title={t('specs.cloudRun.page.title', { key: itemKey })} isHeading={!run} actions={actions} />}
    >
      <div className="run-page">
        {state.is === 'loading' && <SkeletonRows rows={6} label={t('specs.cloudRun.page.loading')} />}
        {run && (hasSteps(run)
          ? <RunOnPage org={org} project={project} itemKey={itemKey} item={item} run={run} me={me} now={now} client={client} isStopping={state.isStopping} onStop={() => void state.stop()} onAsk={state.askForChange} onReload={() => void reload()} next={next} />
          : (
            <>
              <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-3">
                <RunHeading org={org} project={project} itemKey={itemKey} item={item} run={run} now={now} />
                <ReadPullRequest run={run} />
              </div>
              <CloudRunPanelView client={client} orgId={org.orgId} orgSlug={org.slug} projectKey={project.key} runs={[run]} me={me} allowed={allowed} now={now} stopping={state.isStopping} onStop={() => void state.stop()} />
              {next}
            </>
          ))}
        {state.problem && <SpecsProblemNotice problem={state.problem} onRetry={state.problem.retryable ? () => void reload() : undefined} />}
      </div>
    </ProjectFrame>
  )
}

interface OfRun {
  org: CurrentOrg
  project: SpecProjectDetail
  itemKey: string
  item: WorkItemDetail | null
  run: CloudRun
  now: number
}

/** The item, or the story when the run builds the whole of it, and what started it. */
function RunHeading({ org, project, itemKey, item, run, now }: OfRun) {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const isStory = run.story !== null && run.itemKeys.length > 1
  const title = isStory ? run.story!.title : item?.title ?? run.taskTitle ?? itemKey
  return (
    <div className="min-w-0 flex-1 basis-80">
      <p className="text-label-sm text-foreground/70" data-run-started-by="">
        <ShellLink href={workItemPath(org.slug, project.key, itemKey)} className="font-mono underline underline-offset-2" data-run-item="">{itemKey}</ShellLink>
        {', '}{startedWords(run, t)} <time dateTime={run.createdAt}>{relativeTime(run.createdAt, now, i18n.language || 'en') ?? ''}</time>
      </p>
      <h1 ref={heading} tabIndex={-1} className="run-title" data-run-title="" {...nameProps(title, 300)} />
      {isStory && (
        <p className="text-label-sm text-foreground/70" data-run-story={run.story!.id}>
          {t('specs.cloudRun.page.wholeStory', { count: run.itemKeys.length })}{' '}
          {run.itemKeys.map((key, n) => <span key={key}>{n > 0 && ', '}<ShellLink href={workItemPath(org.slug, project.key, key)} className="font-mono underline underline-offset-2">{key}</ShellLink></span>)}
        </p>
      )}
    </div>
  )
}

function ReadPullRequest({ run }: { run: CloudRun }) {
  const { t } = useTranslation()
  if (!run.prUrl) return null
  const number = pullRequestNumber(run.prUrl)
  return (
    <a href={run.prUrl} target="_blank" rel="noopener noreferrer" className={`${PRIMARY_BUTTON_CLASS} h-8 !px-3 text-label-sm`} data-run-pr={run.prUrl}>
      {number ? t('specs.cloudRun.page.readPullRequest', { number }) : t('specs.cloudRun.page.readAPullRequest')}
    </a>
  )
}

/** The pages with the button that merges: the Git host's, and the thread's for who may open it. */
function WhereToMerge({ orgSlug, run }: { orgSlug: string; run: CloudRun }) {
  const { t } = useTranslation()
  const host = run.prUrl && pullRequestHost(run.prUrl)
  const thread = openThreadHref(orgSlug, run)
  const look = 'inline-flex min-h-6 items-center underline underline-offset-2 pointer-coarse:min-h-11'
  if (!host && !thread) return null
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1" data-run-merge="">
      {host && <a href={run.prUrl!} target="_blank" rel="noopener noreferrer" className={look} data-run-merge-host={host}>{t('specs.cloudRun.page.mergeOnHost', { host })}</a>}
      {thread && <ShellLink href={thread} className={look} data-run-merge-thread="">{t('specs.cloudRun.page.mergeInThread')}</ShellLink>}
      {/* the one who merges is often somebody else */}
      {host && <CopyLinkButton label={t('specs.cloudRun.page.copyForMerge')} url={() => run.prUrl!} failedKey="web.settings.members.copyFailed" />}
    </div>
  )
}

/** The page as data (unit tests render it with `react-dom/server`). */
export function RunOnPage({ org, project, itemKey, item, run, me, now, client, isStopping, onStop, onAsk, onReload, next }: OfRun & { me: string; client: SpecsClient; /** Which item would be next, once the run is over. */ next?: ReactNode; isStopping: boolean; onStop(): void; onAsk(text: string, key: string): Promise<void>; onReload(): void }) {
  const { t, i18n } = useTranslation()
  const usesAi = useFlag('cloud.ai', org.orgId)
  const locale = i18n.language || 'en'
  const [isAsking, setIsAsking] = useState(false)
  const [draft, setDraft] = useState('')
  const stage = stageOf(run, now, pullRequestStateOf(item, run))
  const steps = stepsOf(run, run.round)
  const atWork = stepNow(run)
  const effort = effortWords(run, now, t, locale)
  const chip = STAGE_CHIPS[stage]
  const place = filmPlaceOf(useShellSearch())
  const path = cloudRunPath(org.slug, project.key, itemKey, run.id)
  const replaced = replacedWords({ replacedModels: run.replacedModels, steps }, t)
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-3">
        <RunHeading org={org} project={project} itemKey={itemKey} item={item} run={run} now={now} />
        <div className="flex flex-wrap items-center gap-2">
          <span className="item-state" data-tone={chip.tone} data-run-stage={stage}>{t(chip.key)}</span>
          {run.mayAskForChange && <SecondaryButton onClick={() => setIsAsking(true)} className="h-8 !px-3 text-label-sm" data-run-ask-change="">{t('specs.cloudRun.change.title')}</SecondaryButton>}
          {canStop(run, me, project.allowed) && (
            <SecondaryButton onClick={onStop} disabled={isStopping} aria-disabled={isStopping} className="h-8 !px-3 text-label-sm !text-destructive" data-run-stop="">
              {t(isStopping ? 'specs.cloudRun.panel.stopping' : 'specs.cloudRun.panel.stop')}
            </SecondaryButton>
          )}
          <ReadPullRequest run={run} />
          {item && usesAi && mayTryAgain(run, item, itemRights(project.allowed).edit) && <ShellLink href={runInCloudHref(org.slug, project.key, itemKey)} className={`${PRIMARY_BUTTON_CLASS} h-8 !px-3 text-label-sm`} data-run-try-again="">{t('specs.cloudRun.page.tryAgain')}</ShellLink>}
        </div>
      </div>
      {/* above the steps: at their end it was out of sight, and whoever does not work with code took the pull request for their own part (QAL-1) */}
      {stage === 'ready' && (
        <div className="flex min-w-0 flex-col gap-1 text-label-sm">
          <p className="font-medium" data-run-left="">{t(run.mayAskForChange ? 'specs.cloudRun.page.leftOrChange' : 'specs.cloudRun.page.left')}</p>
          <WhereToMerge orgSlug={org.slug} run={run} />
        </div>
      )}
      <p aria-live="polite" aria-atomic="true" className="sr-only" data-run-aloud="">{t(chip.key)}{atWork ? `. ${barWords(steps, steps.indexOf(atWork), t)}` : ''}</p>
      <div className="run-columns">
        <section aria-labelledby="run-did" className="run-card" data-run-did="" data-stage={stage}>
          <header>
            <h2 id="run-did" className="text-body font-semibold">{t(isActiveCloudRunStatus(run.status) ? 'specs.cloudRun.page.doing' : 'specs.cloudRun.page.did')}</h2>
            {effort && <span className="text-label-sm text-foreground/70" data-run-effort="">{effort}</span>}
          </header>
          {stage === 'works' && run.status === 'running' && <p className="text-label-sm font-medium" data-run-now="">{t('specs.cloudRun.now.line', { what: nowWords(atWork, t, locale, steps) })}</p>}
          {stage === 'starting' && <p className="text-label-sm" data-run-starting="">{t('specs.cloudRun.now.starting')}</p>}
          {awaitsPullRequest(run, now) && <p className="text-label-sm" data-run-pr-pending="">{t('specs.cloudRun.steps.reason.awaitsPullRequest')}</p>}
          <RunNotes client={client} orgId={org.orgId} orgSlug={org.slug} projectKey={project.key} run={run} now={now} />
          <RunAiTrouble client={client} orgId={org.orgId} orgSlug={org.slug} run={run} />
          {replaced.length > 0 && <p className="text-label-sm" title={replaced.join('\n')} data-run-replaced="">{t('specs.cloudRun.models.notOffered')}</p>}
          <Rounds run={run} now={now} path={path} triedRound={shownTry(run, place.round)?.tried.round ?? null} />
          {stage === 'merged' && <p className="text-label-sm font-medium" data-run-in-code="">{t('specs.cloudRun.page.mergedNow')}</p>}
          {next}
          <p className="run-only-people"><Shield aria-hidden="true" className="size-3.5 shrink-0" /><span>{t('specs.cloudRun.page.onlyPeople')}</span></p>
        </section>
        <div className="run-side">
          <TriedOnPage orgId={org.orgId} run={run} client={client} place={place} onPlace={(at) => keepFilmPlace(path, at)} lastPath={path} onReload={onReload} />
          {hasLeft(run) && <RunLeftCard left={run.left!} />}
          <About org={org} project={project} run={run} />
        </div>
      </div>
      {isAsking && <AskForChange run={run} text={draft} onText={setDraft} onAsk={onAsk} onClose={() => setIsAsking(false)} />}
    </>
  )
}

function ChangeWords({ run, round }: { run: CloudRun; round: number }) {
  const change = run.changes.find((c) => c.round === round)
  return change ? <blockquote dir="auto" className="run-change" data-run-change={round}>{change.text}</blockquote> : null
}

/** The round that is at work or was the last, and under it the ones before, folded. `triedRound`: the one whose try is shown beside them. */
function Rounds({ run, now, path, triedRound }: { run: CloudRun; now: number; path: string; triedRound: number | null }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const asked = run.changes.find((change) => change.round === run.round)
  const before = Array.from({ length: run.round - 1 }, (_, i) => run.round - 1 - i).filter((round) => stepsOf(run, round).length > 0)
  return (
    <>
      {run.round > 1 && (
        <div className="flex flex-col gap-1">
          <h3 className="text-label-sm font-semibold [overflow-wrap:anywhere]" data-run-round={run.round}>
            {asked
              ? t('specs.cloudRun.page.roundAsked', { n: run.round, name: asked.askedByName ?? t('specs.cloudRun.panel.deletedUser'), when: relativeTime(asked.at, now, locale) ?? '' })
              : t('specs.cloudRun.page.round', { n: run.round })}
          </h3>
          <ChangeWords run={run} round={run.round} />
        </div>
      )}
      <RunStepList steps={stepsOf(run, run.round)} now={now} label={t(run.round > 1 ? 'specs.cloudRun.page.stepsOfRound' : 'specs.cloudRun.page.steps', { n: run.round })} />
      {before.map((round) => (
        <details key={round} data-run-round-before={round}>
          <summary className="cursor-pointer text-label-sm font-medium">{t('specs.cloudRun.page.round', { n: round })}</summary>
          <div className="mt-2 flex flex-col gap-1">
            <ChangeWords run={run} round={round} />
            <RunStepList steps={stepsOf(run, round)} now={now} label={t('specs.cloudRun.page.stepsOfRound', { n: round })} />
            {round !== triedRound && run.tries.some((tried) => tried.round === round && tried.lines.length > 0) && (
              <p className="text-label-sm"><ShellLink href={`${path}${withFilmPlace('', { round, at: null })}`} className="underline underline-offset-2" data-run-round-tried={round}>{t('specs.cloudRun.page.triedInRound', { n: round })}</ShellLink></p>
            )}
          </div>
        </details>
      ))}
    </>
  )
}

/** Where it worked: the workspace, the code and the limit, for who wants to look closer. */
function About({ org, project, run }: { org: CurrentOrg; project: SpecProjectDetail; run: CloudRun }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const none = <span className="text-foreground/70">{t('specs.cloudRun.panel.none')}</span>
  const video = shownTry(run)?.tried.film
  return (
    <section aria-labelledby="run-about" className="run-card" data-run-about="">
      <h2 id="run-about" className="text-body font-semibold">{t('specs.cloudRun.page.about')}</h2>
      <dl className="run-facts">
        <dt>{t('specs.cloudRun.panel.workspace')}</dt>
        <dd>{run.workspaceName !== null ? <span {...nameProps(run.workspaceName)} /> : <span className="text-foreground/70">{t('specs.cloudRun.panel.workspaceGone')}</span>}</dd>
        <dt>{t('specs.cloudRun.panel.repository')}</dt>
        <dd className="font-mono break-all">{run.repository ?? none}</dd>
        <dt>{t('specs.cloudRun.panel.branch')}</dt>
        <dd className="font-mono break-all" data-run-branch="">{run.branch ?? none}</dd>
        {video?.until && (
          <>
            <dt>{t('specs.cloudRun.film.video')}</dt>
            <dd data-run-video-until="">{t('specs.cloudRun.film.keptUntil', { date: formatDate(video.until, { locale }) })}</dd>
          </>
        )}
        {showsModel(run) && (
          <>
            <dt>{t('specs.modelWord.label')}</dt>
            <dd data-run-model={run.model}>{t(MODEL_WORD_NAMES[run.model])}</dd>
          </>
        )}
        {run.seesCosts && (
          <>
            <dt>{t('specs.cloudRun.panel.cost')}</dt>
            <dd data-run-cost={withoutPrice(run) ? 'unknown' : ''}>{withoutPrice(run) ? t('specs.cloudRun.panel.noPrice') : t('specs.cloudRun.page.costOf', { spent: dollars(run.spentUsd ?? 0, locale), limit: dollars(run.budgetUsd, locale) })}</dd>
          </>
        )}
      </dl>
      <div className="flex flex-wrap gap-2 empty:hidden"><RunWays orgSlug={org.slug} projectKey={project.key} run={run} /></div>
    </section>
  )
}

export default function CloudRunPage({ projectKey, itemKey, runId, client = platform }: { projectKey: string; itemKey: string; runId: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <RunPage key={`${org.orgId}:${runId}`} org={org} project={project} itemKey={itemKey} runId={runId} client={client} />} />
}
