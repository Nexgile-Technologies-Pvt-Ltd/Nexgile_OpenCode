/**
 * The start-up view (WEB-04 step 4): what WEB-05's workspace page shows before it mounts the shared app. Its steps are
 * announced in order: the platform starts the workspace, and the runner checks out its repositories (RUN-03). The rules
 * are in `startup-phases.ts`.
 *
 * WEB-05 passes the runner connection once it is open (`runner`), `onOpen` to open the workspace although a checkout
 * failed, and `onReady` for when every repository is there. Whether one is trusted (RUN-05) is asked in the app, where a
 * chat or a thread waits for it. With `goesBack` the person is only here to trust the repositories (HND-02's Run in
 * cloud): that is a third step, the view says that they go back then, and does not offer to open the workspace. Everything the runner or other people wrote (names, paths, Git's message, hook commands) is React text.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { LoadingScreen } from '../../shell/LoadingScreen'
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Check, FolderGit2, GitFork, LoaderCircle, Power, ShieldCheck } from 'lucide-react'
import type { MemberStanding, Workspace } from '@nexgile/platform-client'
import type { CloudRepositoryStatus, TrustSummary } from '@nexgile/shared/protocol'
import { formatList } from '../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { navigateShell, useWayFromHere } from '../../shell/router'
import { webCrashReporter } from '../../host/shell-host'
import { platform as platformClient } from '../../shell/platform'
import { WorkInLine } from '../line/WorkInLine'
import { agentsPath, managesWorkspace, mayInWorkspace, workspaceActions } from './agents-model'
import type { AgentsProblem } from './agents-errors'
import { ProblemNotice } from './ProblemNotice'
import { CopyLinkButton } from './CopyLinkButton'
import { DeleteWorkspaceDialog } from './DeleteWorkspaceDialog'
import { RunsOn } from './RunsOn'
import { allCheckedOut, allReady, needsTrust, openedAsItIs, rememberOpened, WorkspaceStartup as StartupModel, type StartupBreadcrumbs, type StartupRunner, type TrustView } from './startup-phases'
import { hasLostItsPlace, REPOSITORY_STATE_KEYS, repositoryProblemKeys, shownState, WORKSPACE_STATE_KEYS, workspaceErrorKey, workspaceReasonKey } from './state-labels'
import { workspacesStoreFor, type AgentsClient } from './workspaces-store'

const STARTUP_CARD = 'flex min-w-0 flex-col gap-5 rounded-2xl border border-border bg-raised p-4 shadow-lift-1 sm:gap-6 sm:p-6'

export interface WorkspaceStartupProps {
  orgId: string
  orgSlug: string
  /** Who the person is in the organisation: whoever looks after its workspaces may delete the workspace too. */
  who?: MemberStanding
  workspaceId: string
  /** WEB-05's runner connection, once open. */
  runner?: StartupRunner | null
  /** Opens the workspace (WEB-05); shown once it is running. */
  onOpen?: () => void
  /** Every repository is checked out; with `goesBack`, trusted too. */
  onReady?: (personalReady: boolean) => void
  /** The workspace runs (a page that waits behind this view connects again). */
  onRunning?: () => void
  /** The person came from another page and goes back to it then: the view says so. */
  goesBack?: boolean
  /**
   * Why the start the page asked for when it opened was refused (OPS-13's `capacity_full`): shown where this view's own
   * refusals show, until the person presses Start or Try again here.
   */
  startProblem?: AgentsProblem | null
  /** The workspace as the page's connector last read it: opening a stopped one starts it. */
  seen?: Workspace | null
  client?: AgentsClient
  crash?: StartupBreadcrumbs
  /** For tests: the clock of the elapsed time. */
  now?: () => number
}

/** The tab's own storage, or null where the browser refuses it. */
function tabStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

function elapsedText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function Elapsed({ since, now }: { since: number; now: () => number }) {
  const { t } = useTranslation()
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick(n => n + 1), 1_000)
    return () => clearInterval(timer)
  }, [])
  return <span className="text-label-sm text-secondary tabular-nums">{t('cloud.workspace.startup.elapsed', { time: elapsedText(now() - since) })}</span>
}

function ProgressStatus({ label, detail, children }: { label: string; detail?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-sunken p-4">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent-tint text-accent">
        <LoaderCircle className="size-5 motion-safe:animate-spin" />
      </span>
      <div role="status" className="min-w-0 flex-1">
        <p className="text-label font-semibold">{label}</p>
        {detail && <p className="text-label-sm text-secondary">{detail}</p>}
      </div>
      {children}
    </div>
  )
}

/** From here on the wait for the runner is shown as what it is: the clone or fetch of the repositories. */
const CHECKOUT_SHOWN_AFTER_MS = 5_000

/** The runner takes connections once every repository is there, so nobody but the clock can say how far it is. */
function Connecting({ since, now }: { since: number; now: () => number }) {
  const { t } = useTranslation()
  const [checkingOut, setCheckingOut] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setCheckingOut(true), CHECKOUT_SHOWN_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])
  if (!checkingOut) return <ProgressStatus label={t('cloud.workspace.startup.connecting')} />
  return (
    <ProgressStatus label={t('cloud.workspace.startup.checkingOutAll')} detail={t('cloud.workspace.startup.checkoutTime')}>
      <Elapsed since={since} now={now} />
    </ProgressStatus>
  )
}

function FileList({ title, files }: { title: string; files: readonly string[] }) {
  if (files.length === 0) return null
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-label-sm font-medium">{title}</h4>
      <ul className="flex flex-col gap-0.5 pl-4">
        {files.map(file => <li key={file} className="list-disc break-all font-mono text-label-sm">{file}</li>)}
      </ul>
    </div>
  )
}

/** The files that a repository brings with it, each once. */
const filesOf = ({ wouldLoad: load }: TrustSummary): string[] =>
  [...new Set([...load.hooks.map(hook => hook.file), ...load.agents, ...load.steering, ...load.skills, ...load.contextFiles, ...load.other])]

/** So many are named in the question to a colleague. */
const ASKED_FILES = 10

/** The words with which somebody who reads no code asks who does (QAL-1). */
export function trustQuestion(repository: string, summary: TrustSummary, t: TFunction, language: string): string {
  const files = filesOf(summary)
  if (files.length === 0) return t('cloud.trust.askNothing', { repository })
  const named = files.slice(0, ASKED_FILES)
  const more = files.length - named.length
  return t(summary.wouldLoad.hooks.length > 0 ? 'cloud.trust.askHooks' : 'cloud.trust.ask', { repository, files: formatList(more > 0 ? [...named, t('cloud.trust.askMore', { count: more })] : named, { locale: language }) })
}

function TrustDetails({ summary }: { summary: TrustSummary }) {
  const { t } = useTranslation()
  const load = summary.wouldLoad
  const nothing = filesOf(summary).length === 0
  return (
    <div className="flex flex-col gap-2">
      {nothing && <p className="text-label-sm text-foreground/70">{t('cloud.trust.loadsNothing')}</p>}
      {load.hooks.length > 0 && (
        <div className="flex flex-col gap-1">
          <h4 className="text-label-sm font-medium">{t('cloud.trust.hooks')}</h4>
          <ul className="flex flex-col gap-1 pl-4">
            {load.hooks.map(hook => (
              <li key={hook.file} className="list-disc text-label-sm">
                <span className="break-all font-mono">{hook.file}</span>
                {hook.events.length > 0 && <span className="text-foreground/70"> ({hook.events.join(', ')})</span>}
                {hook.commands.length > 0 && (
                  <ul className="flex flex-col gap-0.5 pl-4">
                    {hook.commands.map((command, index) => <li key={index} className="break-all font-mono text-foreground/80">{command}</li>)}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <FileList title={t('cloud.trust.agents')} files={load.agents} />
      <FileList title={t('cloud.trust.steering')} files={load.steering} />
      <FileList title={t('cloud.trust.skills')} files={load.skills} />
      <FileList title={t('cloud.trust.contextFiles')} files={load.contextFiles} />
      <FileList title={t('cloud.trust.other')} files={load.other} />
      {summary.truncated && <p className="text-label-sm text-foreground/70">{t('cloud.trust.truncated')}</p>}
      {summary.searchLimited && <p className="text-label-sm text-foreground/70">{t('cloud.trust.searchLimited')}</p>}
    </div>
  )
}

export function TrustCard({ repo, view, isOwner, mayTrust = isOwner, onTrust, onRetry }: { repo: CloudRepositoryStatus; view: TrustView | undefined; isOwner: boolean; /** The owner whose roles let them (CTL-3). */ mayTrust?: boolean; onTrust(): void; onRetry(): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const summary = view?.summary ?? null
  const blocked = summary !== null && summary.outsideLinks.length > 0
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4" data-trust={repo.path}>
      <h3 id={id} className="text-label font-semibold">
        {t('cloud.trust.title')} <span className="break-all font-mono" {...nameProps(repo.nameWithOwner)} />
      </h3>
      {view?.changed && <Notice tone="info">{t('cloud.trust.changed')}</Notice>}
      {view?.loading && <LoadingStatus>{t('cloud.trust.loading')}</LoadingStatus>}
      {view?.problem && (
        <div className="flex flex-col items-start gap-2">
          <Notice>{t(view.problem.key)}</Notice>
          {!summary && <SecondaryButton aria-describedby={id} onClick={onRetry}>{t('cloud.common.retry')}</SecondaryButton>}
        </div>
      )}
      {summary && (
        <>
          {filesOf(summary).length > 0 && <p className="text-label-sm" data-trust-explain="">{t(summary.wouldLoad.hooks.length > 0 ? 'cloud.trust.explainHooks' : 'cloud.trust.explain')}</p>}
          <TrustDetails summary={summary} />
          {blocked && (
            <Notice>
              {t('cloud.trust.outsideLinks')}
              <ul className="mt-1 pl-4">{summary.outsideLinks.map(file => <li key={file} className="list-disc break-all font-mono">{file}</li>)}</ul>
            </Notice>
          )}
          {mayTrust && !blocked && (
            <PrimaryButton aria-describedby={id} className="min-h-11 self-start rounded-lg" disabled={view?.trusting || view?.loading} onClick={onTrust}>
              {view?.trusting ? t('cloud.trust.trusting') : t('cloud.trust.trust')}
            </PrimaryButton>
          )}
          {mayTrust && !blocked && (
            <div role="group" aria-labelledby={id} className="flex flex-wrap items-center gap-x-3 gap-y-2" data-trust-ask="">
              <p className="text-label-sm text-foreground/70">{t('cloud.trust.unsure')}</p>
              <CopyLinkButton url={() => trustQuestion(repo.nameWithOwner, summary, t, i18n.language || 'en')} label={t('cloud.trust.copyQuestion')} failedKey="cloud.trust.copyFailed" />
            </div>
          )}
          {isOwner && !mayTrust && <p className="text-label-sm" data-trust-right-missing="">{t('cloud.trust.rightMissing')}</p>}
          {!isOwner && (
            <div role="group" aria-labelledby={id} className="flex flex-col items-start gap-2">
              <p className="text-label-sm" data-waiting-owner>
                {t('cloud.trust.waiting')} <span className="break-all font-mono" {...nameProps(repo.nameWithOwner)} />
              </p>
              <CopyLinkButton />
            </div>
          )}
        </>
      )}
    </li>
  )
}

/** One repository's checkout. A viewer cannot ask for it again: the runner takes that from the owner and editors only. */
export function RepositoryRow({ repo, syncing, mayRetry, onSync }: { repo: CloudRepositoryStatus; syncing: boolean; mayRetry: boolean; onSync(): void }) {
  const { t } = useTranslation()
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-border bg-background px-3 py-3 sm:px-4" data-repository={repo.nameWithOwner} data-state={repo.state}>
      <div className="flex flex-wrap items-center gap-2.5 text-label-sm">
        {repo.state === 'cloning' ? (
          <span role="status" className="flex items-center gap-2">
            <LoaderCircle aria-hidden="true" className="size-4 shrink-0 text-accent motion-safe:animate-spin" />
            <span>{t('cloud.workspace.startup.checkingOut')} <span className="break-all font-mono" {...nameProps(repo.nameWithOwner)} /></span>
          </span>
        ) : (
          <>
            <GitFork aria-hidden="true" className="size-4 shrink-0 text-accent" />
            <span className="min-w-0 break-all font-medium" {...nameProps(repo.nameWithOwner)} />
            <span className="rounded-md bg-sunken px-2 py-0.5 text-caption font-medium text-secondary">{t(REPOSITORY_STATE_KEYS[repo.state] ?? 'cloud.workspace.repository.error.unknown')}</span>
            {repo.state === 'ready' && repo.trusted && <span className="text-secondary">{t('cloud.trust.trusted')}</span>}
          </>
        )}
      </div>
      {repo.state === 'disconnected' && !repo.error && <p className="text-label-sm text-foreground/70">{t('cloud.workspace.startup.disconnected')}</p>}
      {repo.error && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-label-sm text-destructive">{repositoryProblemKeys(repo).map(key => t(key)).join(' ')}</p>
          {repo.error.message && <p className="break-all font-mono text-caption text-foreground/70">{repo.error.message}</p>}
          {(repo.state === 'failed' || repo.state === 'ready') && !mayRetry && <p className="text-label-sm text-foreground/70">{t('cloud.workspace.startup.retryOthers')}</p>}
          {(repo.state === 'failed' || repo.state === 'ready') && mayRetry && (
            <SecondaryButton disabled={syncing} onClick={onSync}>{syncing ? t('cloud.workspace.startup.retrying') : t('cloud.common.tryAgain')}</SecondaryButton>
          )}
        </div>
      )}
    </li>
  )
}

export function WorkspaceStartup({ orgId, orgSlug, who, workspaceId, runner = null, onOpen, onReady, onRunning, goesBack = false, startProblem = null, seen = null, client = platformClient, crash = webCrashReporter, now = Date.now }: WorkspaceStartupProps) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const id = useId()
  const [model] = useState(() => new StartupModel({ client, orgId, workspaceId, now, crash, onWorkspace: ws => workspacesStoreFor(orgId).upsert(ws) }))
  const snap = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot)
  const [deleting, setDeleting] = useState(false)
  const [startPressed, setStartPressed] = useState(false)
  const startWorkspace = () => {
    setStartPressed(true)
    void model.startWorkspace()
  }
  const actionProblem = snap.actionProblem ?? (startPressed ? null : startProblem)

  useEffect(() => () => model.dispose(), [model])

  useEffect(() => {
    if (seen) model.seen(seen)
    else void model.start()
  }, [model, seen])

  useEffect(() => {
    void model.attachRunner(runner)
  }, [model, runner])

  const running = snap.platform === 'running'
  useEffect(() => {
    if (running) onRunning?.()
  }, [running, onRunning])

  // With `returnTo` the view waits for the trust the person came for
  // Only a marked personal workspace with no checkouts on either side can skip trust.
  const personal = !!snap.workspace?.cowork && snap.workspace.repositories.length === 0 && !snap.repositories?.length
  const personalReady = running && personal && snap.repositories?.length === 0
  const ready = personalReady || (goesBack ? allReady(snap.repositories) : allCheckedOut(snap.repositories)) || (!goesBack && openedAsItIs(tabStorage(), workspaceId, snap.repositories))
  useEffect(() => {
    if (ready) onReady?.(personalReady)
  }, [ready, personalReady, onReady])

  const openAsItIs = () => {
    rememberOpened(tabStorage(), workspaceId, snap.repositories)
    onOpen?.()
  }

  const ws = snap.workspace
  const stoppedReason = ws ? workspaceReasonKey(ws.state, ws.stateReason, ws.owner) : null
  const isOwner = ws?.myAccess === 'owner'
  // Its disk was on a machine that the organisation removed (MCH-9), or it waited for a pool that was (MCH-10). Nothing starts it again
  const isPlaceGone = ws !== null && ws !== undefined && hasLostItsPlace(ws)
  const step = snap.platform !== 'running' ? 1 : snap.repositories === null || snap.repositories.some(r => r.state !== 'ready') ? 2 : 3
  const steps = [
    { label: t('cloud.workspace.startup.step.platform'), icon: Power },
    { label: t('cloud.workspace.startup.step.checkout'), icon: GitFork },
    ...(goesBack ? [{ label: t('cloud.workspace.startup.step.trust'), icon: ShieldCheck }] : []),
  ]
  const waitingTrust = (snap.repositories ?? []).filter(needsTrust)

  if (seen && snap.platform === 'loading') return null
  if (personal && !snap.runnerProblem && !actionProblem && !snap.platformProblem) {
    if (running) return <LoadingScreen label={t('cloud.cowork.opening')} />
    if (snap.platform === 'starting' && ws?.desiredState === 'running' && ws.state !== 'stopping') {
      return <ProgressStatus label={t('cloud.cowork.starting')} />
    }
  }

  if (snap.platform === 'gone') {
    return (
      <div className={STARTUP_CARD} data-startup="gone">
        <Notice>{t('cloud.workspace.gone')}</Notice>
        <SecondaryButton className="self-start" onClick={() => navigateShell(agentsPath(orgSlug))}>{t('cloud.workspace.startup.allWorkspaces')}</SecondaryButton>
      </div>
    )
  }

  return (
    <div className={STARTUP_CARD} data-startup={snap.platform}>
      <header className="flex min-w-0 items-center gap-3 sm:gap-4">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl border border-accent/15 bg-accent-tint text-accent">
          <FolderGit2 className="size-5" strokeWidth={1.75} />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="min-w-0 text-xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-2xl">
            {ws ? <span {...nameProps(ws.name)} /> : t('cloud.workspace.startup.title')}
          </h2>
          {ws && <RunsOn ws={ws} />}
        </div>
      </header>
      {/* Two of the three steps are about repositories: Cowork's own workspace has none */}
      {!personal && (
        <ol className="grid gap-2 md:grid-cols-3" aria-label={t('cloud.workspace.startup.stepsLabel')}>
          {steps.map(({ label, icon }, index) => {
            const number = index + 1
            const current = number === step
            const complete = number < step
            const Icon = complete ? Check : icon
            return (
              <li
                key={label}
                aria-current={current ? 'step' : undefined}
                className={`flex min-w-0 items-center gap-2.5 rounded-xl border px-3 py-2.5 text-label-sm ${current ? 'border-accent/35 bg-accent-tint font-semibold text-foreground' : 'border-border bg-background text-secondary'}`}
              >
                <span aria-hidden="true" className={`grid size-8 shrink-0 place-items-center rounded-lg ${current ? 'bg-accent-solid text-on-accent' : complete ? 'bg-success-tint text-[color:var(--success-text)]' : 'bg-sunken text-secondary'}`}>
                  <Icon className="size-4" strokeWidth={1.75} />
                </span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{t('cloud.workspace.startup.stepOf', { step: number, total: steps.length, label })}</span>
              </li>
            )
          })}
        </ol>
      )}

      {goesBack && <p className="text-label-sm" data-startup-goes-back="">{t('cloud.workspace.startup.goesBack')}</p>}

      {snap.platformProblem && <ProblemNotice problem={snap.platformProblem} orgSlug={orgSlug} />}
      {actionProblem && <ProblemNotice problem={actionProblem} orgSlug={orgSlug} />}

      {snap.platform === 'loading' && !snap.platformProblem && <ProgressStatus label={t('cloud.workspace.startup.loading')} />}

      {snap.platform === 'waits' && ws && (
        <WorkInLine
          place={{ client, orgId, projectId: null }}
          of="workspace"
          work={{ type: 'workspace', workspaceId: ws.id }}
          at={ws.line!}
          canStop={workspaceActions(ws, who).includes('stop')}
          onOut={() => model.leaveLine()}
        />
      )}

      {snap.platform === 'starting' && ws && (
        <ProgressStatus label={t(ws.desiredState === 'stopped' ? 'cloud.workspace.startup.stopping' : 'cloud.workspace.startup.starting')} detail={ws.desiredState === 'stopped' ? undefined : t(WORKSPACE_STATE_KEYS[shownState(ws)])}>
          <Elapsed since={snap.openedAt} now={now} />
        </ProgressStatus>
      )}

      {snap.platform === 'failed' && ws && (
        <div className="flex flex-col items-start gap-3">
          <Notice>{t(workspaceErrorKey(ws.stateReason))}</Notice>
          <div className="flex flex-wrap gap-2">
            {!isPlaceGone && <PrimaryButton disabled={snap.acting} onClick={startWorkspace}>{t('cloud.common.tryAgain')}</PrimaryButton>}
            {managesWorkspace(ws, who) && <DangerButton onClick={() => setDeleting(true)}>{t('cloud.agents.action.delete')}</DangerButton>}
          </div>
        </div>
      )}

      {snap.platform === 'stopped' && ws && (
        <div className="flex flex-col items-start gap-3">
          <p className="text-label-sm">{t('cloud.workspace.startup.stopped')}</p>
          {stoppedReason && <p className="text-label-sm">{t(stoppedReason)}.</p>}
          {isPlaceGone ? (
            <>
              <Notice>{t(ws.runsOn?.state === 'no_pool' ? 'cloud.workspace.rule.poolRemoved' : 'cloud.workspace.error.machine_removed')}</Notice>
              {managesWorkspace(ws, who) && <DangerButton onClick={() => setDeleting(true)}>{t('cloud.agents.action.delete')}</DangerButton>}
            </>
          ) : ws.owner.left
            ? <p className="text-label-sm">{t('cloud.workspace.startup.ownerLeft')}</p>
            : <PrimaryButton disabled={snap.acting} onClick={startWorkspace}>{t('cloud.agents.action.start')}</PrimaryButton>}
        </div>
      )}

      {snap.platform === 'running' && (
        <section className="flex flex-col gap-3" aria-labelledby={`${id}-repos`}>
          <h3 id={`${id}-repos`} className="text-label-lg font-semibold">{t('cloud.workspace.startup.repositories')}</h3>
          {!runner && <Connecting since={snap.openedAt} now={now} />}
          {snap.runnerProblem && <Notice>{t(snap.runnerProblem.key)}</Notice>}
          {runner && snap.repositories === null && !snap.runnerProblem && <ProgressStatus label={t('cloud.workspace.startup.readingRepositories')} />}
          {snap.repositories && (
            <ul className="flex flex-col gap-2">
              {snap.repositories.map(repo => <RepositoryRow key={repo.path} repo={repo} syncing={snap.syncing} mayRetry={mayInWorkspace(ws, 'cowork.files.change')} onSync={() => void model.syncRepositories()} />)}
            </ul>
          )}
        </section>
      )}

      {snap.platform === 'running' && waitingTrust.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby={`${id}-trust`}>
          <h3 id={`${id}-trust`} className="text-label-lg font-semibold">{t('cloud.workspace.startup.step.trust')}</h3>
          <ul className="flex flex-col gap-3">
            {waitingTrust.map(repo => (
              <TrustCard
                key={repo.path}
                repo={repo}
                view={snap.trust[repo.path]}
                isOwner={isOwner}
                mayTrust={isOwner && mayInWorkspace(ws, 'cowork.settings') && mayInWorkspace(ws, 'cowork.approve')}
                onTrust={() => void model.trust(repo.path)}
                onRetry={() => void model.reloadSummary(repo.path)}
              />
            ))}
          </ul>
          {!goesBack && <p className="text-label-sm text-foreground/70">{t('cloud.trust.openBefore')}</p>}
        </section>
      )}

      {snap.platform === 'running' && onOpen && !goesBack && (
        <PrimaryButton className="self-start" onClick={openAsItIs}>{t('cloud.workspace.startup.open')}</PrimaryButton>
      )}

      {deleting && ws && (
        <DeleteWorkspaceDialog
          workspace={ws}
          orgId={orgId}
          client={client}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            setDeleting(false)
            workspacesStoreFor(orgId).remove(ws.id)
            leadOn(agentsPath(orgSlug))
          }}
        />
      )}
    </div>
  )
}

export default WorkspaceStartup
