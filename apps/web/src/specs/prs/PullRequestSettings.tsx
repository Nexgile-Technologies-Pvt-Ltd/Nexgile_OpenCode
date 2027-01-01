/**
 * The "Pull requests" tab of a project's settings (SPC-12 step 8): the three switches (items move with their pull
 * requests; Done on merge; the PR comment, with the note that it puts item keys and titles there), when a Git host last
 * sent something, and each connected repository with whether the comment can be posted there and Re-scan (its open pull
 * requests and those merged in the last 30 days read again, once per 10 minutes). A Git server that Nexgile only
 * clones from has no pull requests to follow, and says so. How long the videos of runs are kept is RunVideos.tsx.
 *
 * The switches need `project.manage` (shown read-only otherwise); Re-scan needs `repositories.manage`. A switch saves
 * when it is pressed and goes back if the save fails.
 */
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectSettings, PrSyncRepository, PrSyncSettings, SpecProjectDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { codeOf, retryAfterOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { useAnswerOrder } from '../hooks/answer-order'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectAllows } from '../permissions'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { isPullRequestHost, rescanWaitMinutes } from './model'
import { RunVideos } from './RunVideos'
import { serverNow } from '../../server-clock'

const SWITCHES = [
  { key: 'moveItems', label: 'specs.prs.settings.moveItems', hint: 'specs.prs.settings.moveItemsHint' },
  { key: 'doneOnMerge', label: 'specs.prs.settings.doneOnMerge', hint: 'specs.prs.settings.doneOnMergeHint' },
  { key: 'commentOnPr', label: 'specs.prs.settings.commentOnPr', hint: 'specs.prs.settings.commentOnPrHint' },
] as const satisfies readonly { key: keyof PrSyncSettings; label: string; hint: string }[]

/** The words of a failed settings or re-scan call. */
export function prSettingsProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'rescan_too_soon') return { key: 'specs.prs.errors.rescanTooSoon', values: { minutes: rescanWaitMinutes(retryAfterOf(error, 600)) } }
  return specsProblem(error)
}

export interface PullRequestSettingsViewProps {
  settings: ProjectSettings
  canManage: boolean
  canRescan: boolean
  now: number
  busy?: boolean
  /** The repository whose re-scan was just queued. */
  rescanned?: string | null
  problem?: SpecsProblem | null
  /** CWK-5's card about the videos of runs. */
  videos?: ReactNode
  onToggle(key: keyof PrSyncSettings, on: boolean): void
  onRescan(repositoryId: string): void
}

function Switch({ id, name, on, label, hint, disabled, onChange, note }: { id: string; name: string; on: boolean; label: string; hint: string; disabled: boolean; onChange(on: boolean): void; note?: string | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised p-3">
      <div className="flex items-center gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-hint`}
          disabled={disabled}
          onClick={() => onChange(!on)}
          data-pr-setting={name}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 ${on ? 'border-accent-solid bg-accent-solid' : 'border-[color:var(--border-control)] bg-foreground/10'}`}
        >
          <span aria-hidden="true" className={`inline-block size-3.5 rounded-full bg-background shadow transition-transform ${on ? 'translate-x-4' : 'translate-x-0.5'}`} />
        </button>
        <span id={`${id}-label`} className="text-label-sm font-medium">{label}</span>
      </div>
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>
      {note && <p className="text-label-sm text-foreground/70" data-pr-privacy-note="">{note}</p>}
    </div>
  )
}

export function PullRequestSettingsView({ settings, canManage, canRescan, now, busy = false, rescanned = null, problem = null, videos = null, onToggle, onRescan }: PullRequestSettingsViewProps) {
  const { t, i18n } = useTranslation()
  const uid = useId()
  const locale = i18n.language || 'en'
  const { prSync, pullRequests } = settings
  const last = pullRequests.lastDeliveryAt ? relativeTime(pullRequests.lastDeliveryAt, now, locale) : null
  // `provider` is absent from an older server, whose repositories here are GitHub's
  const hostOf = (r: PrSyncRepository) => r.provider ?? 'github'
  const linked = pullRequests.repositories.filter(r => isPullRequestHost(hostOf(r)))
  const hasLinked = linked.length > 0 || pullRequests.repositories.length === 0
  const noComment = linked.filter(r => !r.removed && !r.canComment)
  const noAppPermission = noComment.filter(r => hostOf(r) === 'github')
  const noTokenPermission = noComment.filter(r => hostOf(r) !== 'github')
  const isAsked = linked.some(r => !r.removed && hostOf(r) !== 'github')
  return (
    <div className="flex flex-col gap-6" data-pr-settings="">
      <ProjectSettingsHeading title={t('specs.prs.settings.title')} description={t('specs.prs.settings.description')} />
      <SpecsProblemNotice problem={problem} />
      <section aria-label={t('specs.prs.settings.switches')} className="grid min-w-0 gap-3 @3xl:grid-cols-3">
        {SWITCHES.map(s => (
          <Switch
            key={s.key}
            id={`${uid}-${s.key}`}
            name={s.key}
            on={prSync[s.key]}
            label={t(s.label)}
            hint={t(s.hint)}
            disabled={!canManage || busy}
            onChange={on => onToggle(s.key, on)}
            note={s.key === 'commentOnPr' ? t('specs.prs.settings.commentPrivacy') : null}
          />
        ))}
        {prSync.commentOnPr && noAppPermission.length > 0 && (
          <div className="col-span-full"><Notice tone="info">
            <span className="wrap-anywhere" data-pr-no-comment="">{t('specs.prs.settings.noCommentPermission', { repositories: noAppPermission.map(r => r.fullName).join(', ') })}</span>
          </Notice></div>
        )}
        {prSync.commentOnPr && noTokenPermission.length > 0 && (
          <div className="col-span-full"><Notice tone="info">
            <span className="wrap-anywhere" data-pr-no-comment-token="">{t('specs.prs.settings.noCommentToken', { repositories: noTokenPermission.map(r => r.fullName).join(', ') })}</span>
          </Notice></div>
        )}
        {!canManage && <p className="col-span-full text-label-sm text-muted-foreground" data-pr-read-only="">{t('specs.prs.settings.readOnly')}</p>}
      </section>
      {videos}
      <section aria-labelledby={`${uid}-repos`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-3`}>
        <h3 id={`${uid}-repos`} className="text-label font-semibold">{t('specs.prs.settings.repositories')}</h3>
        {hasLinked && (
          <p className="text-label-sm text-foreground/70" data-pr-last-delivery={pullRequests.lastDeliveryAt ?? ''}>
            {last && pullRequests.lastDeliveryAt ? t('specs.prs.settings.lastDelivery', { when: last }) : t('specs.prs.settings.noDelivery')}
          </p>
        )}
        {isAsked && <p className="text-label-sm text-foreground/70" data-pr-asked="">{t('specs.prs.settings.asked')}</p>}
        {pullRequests.repositories.length === 0 ? (
          <p className="text-label-sm text-foreground/70" data-pr-no-repositories="">{t('specs.prs.settings.noRepositories')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {pullRequests.repositories.map(r => {
              const waiting = r.rescanAvailableAt !== null && Date.parse(r.rescanAvailableAt) > now
              const scanned = r.rescannedAt ?? r.backfilledAt
              const when = scanned ? relativeTime(scanned, now, locale) : null
              if (!linked.includes(r)) {
                return (
                  <li key={r.id} className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-border bg-raised p-3 text-label-sm" data-pr-repository={r.fullName}>
                    <span className="min-w-0 font-mono wrap-anywhere">{r.fullName}</span>
                    <span className="text-foreground/70" data-pr-repository-not-linked="">{t('specs.prs.settings.noPullRequests')}</span>
                  </li>
                )
              }
              return (
                <li key={r.id} className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-border bg-raised p-3 text-label-sm" data-pr-repository={r.fullName}>
                  <span className="min-w-0 font-mono wrap-anywhere">{r.fullName}</span>
                  {r.removed && <span className="text-foreground/70" data-pr-repository-removed="">{t(hostOf(r) === 'github' ? 'specs.prs.settings.repositoryRemoved' : 'specs.prs.settings.repositoryUnreachable')}</span>}
                  {!r.removed && !r.canComment && <span className="text-foreground/70" data-pr-repository-no-comment="">{t(hostOf(r) === 'github' ? 'specs.prs.settings.cannotComment' : 'specs.prs.settings.tokenCannotComment')}</span>}
                  <span className="text-foreground/70">{when ? t('specs.prs.settings.scanned', { when }) : t('specs.prs.settings.notScanned')}</span>
                  {rescanned === r.id && <span role="status" className="text-foreground/70" data-pr-rescan-queued="">{t('specs.prs.settings.rescanQueued')}</span>}
                  {canRescan && (
                    <SecondaryButton
                      className="ml-auto"
                      onClick={() => onRescan(r.id)}
                      disabled={busy || r.removed || waiting}
                      aria-label={t('specs.prs.settings.rescanLabel', { repository: r.fullName })}
                      data-pr-rescan=""
                    >
                      {t('specs.prs.settings.rescan')}
                    </SecondaryButton>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {canRescan && hasLinked && <p className="text-label-sm text-foreground/70">{t('specs.prs.settings.rescanHint')}</p>}
      </section>
    </div>
  )
}

type State = { status: 'loading' } | { status: 'ready'; settings: ProjectSettings } | { status: 'error'; error: unknown }

export function PullRequestSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed?: () => void }) {
  const { t } = useTranslation()
  const [state, setState] = useState<State>({ status: 'loading' })
  const order = useAnswerOrder()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [rescanned, setRescanned] = useState<string | null>(null)
  const usesAi = useFlag('cloud.ai', org.orgId)
  const params = { orgId: org.orgId, projectId: project.id }

  const load = useCallback(async () => {
    const counts = order.ask()
    try {
      const settings = await client.call('specs.projects.settings', { params: { orgId: org.orgId, projectId: project.id } })
      if (counts()) setState({ status: 'ready', settings })
    } catch (error) {
      // what is on the screen stays when only a later read fails
      setState((s) => (s.status === 'ready' ? s : { status: 'error', error }))
    }
  }, [client, order, org.orgId, project.id])

  useEffect(() => {
    void load()
  }, [load])
  useChangedSettings(org.orgId, project.id, ['specs.pr_sync.', 'specs.run_videos.', 'specs.repository.'], () => void load())

  const run = async (op: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await op()
    } catch (error) {
      const found = prSettingsProblem(error)
      setProblem(found)
      if (found.notAllowed) onNotAllowed?.()
    } finally {
      setBusy(false)
    }
  }

  if (state.status === 'loading') return <SkeletonRows rows={4} label={t('specs.prs.settings.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load()} />
  const settings = state.settings
  return (
    <PullRequestSettingsView
      settings={settings}
      canManage={projectAllows(project, 'project.manage')}
      canRescan={projectAllows(project, 'repositories.manage')}
      now={serverNow()}
      busy={busy}
      rescanned={rescanned}
      problem={problem}
      videos={usesAi && settings.runVideos && (
        <RunVideos
          settings={settings.runVideos}
          canManage={projectAllows(project, 'project.manage')}
          onSave={async (runVideos) => {
            const saved = await client.call('specs.projects.updateSettings', { params, body: { runVideos } })
            order.changed()
            setState({ status: 'ready', settings: saved })
            return saved.runVideos ?? { ...settings.runVideos!, ...runVideos }
          }}
        />
      )}
      onToggle={(key, on) => void run(async () => {
        // shown at once; the answer (or a reload after a failure) sets what the server holds
        setState({ status: 'ready', settings: { ...settings, prSync: { ...settings.prSync, [key]: on } } })
        try {
          const saved = await client.call('specs.projects.updateSettings', { params, body: { prSync: { [key]: on } } })
          order.changed()
          setState({ status: 'ready', settings: saved })
        } catch (error) {
          setState((s) => (s.status === 'ready' ? { status: 'ready', settings: { ...s.settings, prSync: { ...s.settings.prSync, [key]: settings.prSync[key] } } } : s))
          throw error
        }
      })}
      onRescan={repositoryId => void run(async () => {
        setRescanned(null)
        const out = await client.call('specs.repositories.rescan', { params: { ...params, repositoryId } })
        setRescanned(out.repositoryId)
        order.changed()
        setState((s) => (s.status !== 'ready' ? s : {
          status: 'ready',
          settings: { ...s.settings, pullRequests: { ...s.settings.pullRequests, repositories: s.settings.pullRequests.repositories.map(r => (r.id === repositoryId ? { ...r, rescannedAt: out.rescannedAt, rescanAvailableAt: out.rescanAvailableAt } : r)) } },
        }))
      })}
    />
  )
}
