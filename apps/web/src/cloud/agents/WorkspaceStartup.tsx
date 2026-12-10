/**
 * The start-up view (WEB-04 step 4): what WEB-05's workspace page shows before it mounts the shared app. Three steps,
 * announced in order: the platform starts the workspace, the runner checks out its repositories (RUN-03), and the
 * workspace's owner trusts each one (RUN-05). The rules are in `startup-phases.ts`.
 *
 * WEB-05 passes the runner connection once it is open (`runner`), `onOpen` to open the workspace before every
 * repository is trusted (RUN-05 queues threads until then), and `onReady` for when every repository is ready and
 * trusted. Everything the runner or other people wrote (names, paths, Git's message, hook commands) is React text.
 */
import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { CloudRepositoryStatus, TrustSummary } from '@nexgile/shared/protocol'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { navigateShell } from '../../shell/router'
import { webCrashReporter } from '../../host/shell-host'
import { platform as platformClient } from '../../shell/platform'
import { agentsPath } from './agents-model'
import type { AgentsProblem } from './agents-errors'
import { ProblemNotice } from './AgentsHomePage'
import { CopyLinkButton } from './CopyLinkButton'
import { DeleteWorkspaceDialog } from './DeleteWorkspaceDialog'
import { allReady, needsTrust, WorkspaceStartup as StartupModel, type StartupBreadcrumbs, type StartupRunner, type TrustView } from './startup-phases'
import { REPOSITORY_STATE_KEYS, repositoryErrorKey, WORKSPACE_STATE_KEYS, workspaceErrorKey } from './state-labels'
import { workspacesStoreFor, type AgentsClient } from './workspaces-store'

export interface WorkspaceStartupProps {
  orgId: string
  orgSlug: string
  workspaceId: string
  /** WEB-05's runner connection, once open. */
  runner?: StartupRunner | null
  /** Opens the workspace (WEB-05); shown once it is running. */
  onOpen?: () => void
  /** Every repository is ready and trusted. */
  onReady?: () => void
  /**
   * Why the start the page asked for when it opened was refused (OPS-13's `capacity_full`): shown where this view's own
   * refusals show, until the person presses Start or Try again here.
   */
  startProblem?: AgentsProblem | null
  client?: AgentsClient
  crash?: StartupBreadcrumbs
  /** For tests: the clock of the elapsed time. */
  now?: () => number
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
  return <span className="text-label-sm text-foreground/70">{t('cloud.workspace.startup.elapsed', { time: elapsedText(now() - since) })}</span>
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

function TrustDetails({ summary }: { summary: TrustSummary }) {
  const { t } = useTranslation()
  const load = summary.wouldLoad
  const nothing = load.hooks.length + load.agents.length + load.steering.length + load.skills.length + load.contextFiles.length + load.other.length === 0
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
    </div>
  )
}

function TrustCard({ repo, view, isOwner, onTrust, onRetry }: { repo: CloudRepositoryStatus; view: TrustView | undefined; isOwner: boolean; onTrust(): void; onRetry(): void }) {
  const { t } = useTranslation()
  const summary = view?.summary ?? null
  const blocked = summary !== null && summary.outsideLinks.length > 0
  return (
    <li className="flex flex-col gap-3 rounded-md border border-border p-4" data-trust={repo.path}>
      <h3 className="text-label font-semibold">
        {t('cloud.trust.title')} <span className="break-all font-mono" {...nameProps(repo.nameWithOwner)} />
      </h3>
      {view?.changed && <Notice tone="info">{t('cloud.trust.changed')}</Notice>}
      {view?.loading && <p role="status" className="text-label-sm text-foreground/70">{t('cloud.trust.loading')}</p>}
      {view?.problem && (
        <div className="flex flex-col items-start gap-2">
          <Notice>{t(view.problem.key)}</Notice>
          {!summary && <SecondaryButton onClick={onRetry}>{t('cloud.common.retry')}</SecondaryButton>}
        </div>
      )}
      {summary && (
        <>
          <p className="text-label-sm">{t('cloud.trust.explain')}</p>
          <TrustDetails summary={summary} />
          {blocked && (
            <Notice>
              {t('cloud.trust.outsideLinks')}
              <ul className="mt-1 pl-4">{summary.outsideLinks.map(file => <li key={file} className="list-disc break-all font-mono">{file}</li>)}</ul>
            </Notice>
          )}
          {isOwner && !blocked && (
            <PrimaryButton className="self-start" disabled={view?.trusting || view?.loading} onClick={onTrust}>
              {view?.trusting ? t('cloud.trust.trusting') : t('cloud.trust.trust')}
            </PrimaryButton>
          )}
          {!isOwner && (
            <div className="flex flex-col items-start gap-2">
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

function RepositoryRow({ repo, syncing, onSync }: { repo: CloudRepositoryStatus; syncing: boolean; onSync(): void }) {
  const { t } = useTranslation()
  return (
    <li className="flex flex-col gap-1 rounded-md border border-border px-3 py-2" data-repository={repo.nameWithOwner} data-state={repo.state}>
      <div className="flex flex-wrap items-center gap-2 text-label-sm">
        {repo.state === 'cloning' ? (
          <span role="status">{t('cloud.workspace.startup.checkingOut')} <span className="break-all font-mono" {...nameProps(repo.nameWithOwner)} /></span>
        ) : (
          <>
            <span className="break-all font-mono" {...nameProps(repo.nameWithOwner)} />
            <span className="rounded-full border border-border px-2 py-0.5">{t(REPOSITORY_STATE_KEYS[repo.state] ?? 'cloud.workspace.repository.error.unknown')}</span>
            {repo.state === 'ready' && repo.trusted && <span className="text-foreground/70">{t('cloud.trust.trusted')}</span>}
          </>
        )}
      </div>
      {repo.error && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-label-sm text-destructive">{t(repositoryErrorKey(repo.error.code))}</p>
          {repo.error.message && <p className="break-all font-mono text-caption text-foreground/70">{repo.error.message}</p>}
          {repo.state === 'failed' && (
            <SecondaryButton disabled={syncing} onClick={onSync}>{syncing ? t('cloud.workspace.startup.retrying') : t('cloud.common.tryAgain')}</SecondaryButton>
          )}
        </div>
      )}
    </li>
  )
}

export function WorkspaceStartup({ orgId, orgSlug, workspaceId, runner = null, onOpen, onReady, startProblem = null, client = platformClient, crash = webCrashReporter, now = Date.now }: WorkspaceStartupProps) {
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

  useEffect(() => {
    void model.start()
    return () => model.dispose()
  }, [model])

  useEffect(() => {
    void model.attachRunner(runner)
  }, [model, runner])

  const ready = allReady(snap.repositories)
  useEffect(() => {
    if (ready) onReady?.()
  }, [ready, onReady])

  const ws = snap.workspace
  const isOwner = ws?.myAccess === 'owner'
  const step = snap.platform !== 'running' ? 1 : snap.repositories === null || snap.repositories.some(r => r.state !== 'ready') ? 2 : 3
  const steps = [t('cloud.workspace.startup.step.platform'), t('cloud.workspace.startup.step.checkout'), t('cloud.workspace.startup.step.trust')]
  const waitingTrust = (snap.repositories ?? []).filter(needsTrust)

  if (snap.platform === 'gone') {
    return (
      <div className="flex flex-col gap-3" data-startup="gone">
        <Notice>{t('cloud.workspace.gone')}</Notice>
        <SecondaryButton className="self-start" onClick={() => navigateShell(agentsPath(orgSlug))}>{t('cloud.workspace.startup.allWorkspaces')}</SecondaryButton>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4" data-startup={snap.platform}>
      <h2 className="text-label-lg font-semibold">
        {ws ? <span className="break-words" {...nameProps(ws.name)} /> : t('cloud.workspace.startup.title')}
      </h2>
      <ol className="flex flex-wrap gap-x-4 gap-y-1 text-label-sm" aria-label={t('cloud.workspace.startup.stepsLabel')}>
        {steps.map((label, index) => (
          <li key={label} aria-current={index + 1 === step ? 'step' : undefined} className={index + 1 === step ? 'font-semibold' : 'text-foreground/60'}>
            {t('cloud.workspace.startup.stepOf', { step: index + 1, total: steps.length, label })}
          </li>
        ))}
      </ol>

      {snap.platformProblem && <ProblemNotice problem={snap.platformProblem} orgSlug={orgSlug} />}
      {actionProblem && <ProblemNotice problem={actionProblem} orgSlug={orgSlug} />}

      {snap.platform === 'loading' && !snap.platformProblem && <p role="status" className="text-label-sm text-foreground/70">{t('cloud.workspace.startup.loading')}</p>}

      {snap.platform === 'starting' && ws && (
        <div className="flex flex-col gap-1" role="status">
          <p className="text-label">{t('cloud.workspace.startup.starting')}</p>
          <p className="flex flex-wrap items-center gap-2 text-label-sm text-foreground/70">
            <span>{t(WORKSPACE_STATE_KEYS[ws.state])}</span>
            <Elapsed since={snap.openedAt} now={now} />
          </p>
        </div>
      )}

      {snap.platform === 'failed' && ws && (
        <div className="flex flex-col items-start gap-3">
          <Notice>{t(workspaceErrorKey(ws.stateReason))}</Notice>
          <div className="flex flex-wrap gap-2">
            <PrimaryButton disabled={snap.acting} onClick={startWorkspace}>{t('cloud.common.tryAgain')}</PrimaryButton>
            {(ws.myAccess === 'owner' || ws.myAccess === 'manage') && <DangerButton onClick={() => setDeleting(true)}>{t('cloud.agents.action.delete')}</DangerButton>}
          </div>
        </div>
      )}

      {snap.platform === 'stopped' && ws && (
        <div className="flex flex-col items-start gap-3">
          <p className="text-label-sm">{t('cloud.workspace.startup.stopped')}</p>
          <PrimaryButton disabled={snap.acting} onClick={startWorkspace}>{t('cloud.agents.action.start')}</PrimaryButton>
        </div>
      )}

      {snap.platform === 'running' && (
        <section className="flex flex-col gap-3" aria-labelledby={`${id}-repos`}>
          <h3 id={`${id}-repos`} className="text-label font-semibold">{t('cloud.workspace.startup.repositories')}</h3>
          {!runner && <p role="status" className="text-label-sm text-foreground/70">{t('cloud.workspace.startup.connecting')}</p>}
          {snap.runnerProblem && <Notice>{t(snap.runnerProblem.key)}</Notice>}
          {runner && snap.repositories === null && !snap.runnerProblem && <p role="status" className="text-label-sm text-foreground/70">{t('cloud.workspace.startup.readingRepositories')}</p>}
          {snap.repositories && (
            <ul className="flex flex-col gap-2">
              {snap.repositories.map(repo => <RepositoryRow key={repo.path} repo={repo} syncing={snap.syncing} onSync={() => void model.syncRepositories()} />)}
            </ul>
          )}
        </section>
      )}

      {snap.platform === 'running' && waitingTrust.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby={`${id}-trust`}>
          <h3 id={`${id}-trust`} className="text-label font-semibold">{t('cloud.workspace.startup.step.trust')}</h3>
          <ul className="flex flex-col gap-3">
            {waitingTrust.map(repo => (
              <TrustCard
                key={repo.path}
                repo={repo}
                view={snap.trust[repo.path]}
                isOwner={isOwner}
                onTrust={() => void model.trust(repo.path)}
                onRetry={() => void model.reloadSummary(repo.path)}
              />
            ))}
          </ul>
          <p className="text-label-sm text-foreground/70">{t('cloud.trust.openBefore')}</p>
        </section>
      )}

      {snap.platform === 'running' && onOpen && (
        <PrimaryButton className="self-start" onClick={onOpen}>{t('cloud.workspace.startup.open')}</PrimaryButton>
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
            navigateShell(agentsPath(orgSlug))
          }}
        />
      )}
    </div>
  )
}

export default WorkspaceStartup
