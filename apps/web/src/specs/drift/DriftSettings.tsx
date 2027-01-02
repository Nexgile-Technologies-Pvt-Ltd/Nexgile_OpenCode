/**
 * The "Drift checks" tab of a project's settings (SAG-06 step 7, `docs/specs/drift-checks.md`): the four settings
 * (check linked pull requests; the conclusion when the code and the spec differ; the pull request comment, with what it
 * sends to GitHub; pull requests from forks), who drift checks are attributed to, and the project's recent checks
 * (pull request, head commit, result or the reason nothing was compared, the counts with a link to the suggestions that
 * wait, the check run on GitHub, and Retry for a check whose GitHub writes failed). RPO-8's notices about new code stand between the two
 * (NewCodeNotices.tsx), and DFT-5's days until others are asked about a difference too (NobodyAnswers.tsx). A check run's or GitLab commit status's "Details" link
 * (`?check=<id>`) marks its check (`aria-current`) and scrolls to it.
 *
 * Everyone who can see the project sees the tab (`specs.project.view`); the settings and Retry need `project.manage`
 * (shown read-only otherwise). A setting saves when it is changed and goes back if the save fails; saving makes the
 * person the one drift checks are attributed to, which the tab says before they change anything.
 */
import { Fragment, useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DriftCheck, DriftSettings as DriftSettingsAnswer, DriftSettingValues, SpecProjectDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useMoreAgain } from '../../shell/kept-place'
import { JobTrouble } from '../agent/JobTrouble'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { useAnswerOrder } from '../hooks/answer-order'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { driftSuggestionsPath } from '../paths'
import { projectAllows } from '../permissions'
import { reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { AfterMerges } from './AfterMerges'
import { NewCodeNotices } from './NewCodeNotices'
import { NobodyAnswers } from './NobodyAnswers'
import { countsWords, linkedCheckOf, pullRequestLabel, reasonWords, RETRY_LABEL_KEYS, safeGitHubUrl, shortSha, stateTone, stateWords, SUGGESTIONS_TO_REVIEW } from './model'

const CONCLUSION_OPTIONS = [
  { value: 'neutral', key: 'specs.drift.settings.conclusion_neutral' },
  { value: 'failure', key: 'specs.drift.settings.conclusion_failure' },
] as const

/** Checks read per page of the list. */
export const DRIFT_PAGE_SIZE = 25

export interface DriftSettingsViewProps {
  projectId: string
  settings: DriftSettingsAnswer
  checks: readonly DriftCheck[]
  /** More checks to read ("Show more"). */
  hasMore: boolean
  canManage: boolean
  now: number
  busy?: boolean
  /** The check a check run's or commit status's "Details" link named (`?check=<id>`): marked and scrolled to. */
  linked?: string | null
  /** The check whose Retry was just accepted. */
  retried?: string | null
  problem?: SpecsProblem | null
  /** The page with the suggestions of a check that wait for a decision. */
  reviewHref(driftCheckId: string, toReview: NonNullable<DriftCheck['toReview']>): string
  onChange(change: Partial<DriftSettingValues>): void
  onRetry(driftCheckId: string): void
  onMore(): void
  /** Between the settings and the list of checks: the check after a merge (DFT-6), when nobody answers a difference (DFT-5), and the notices about new code (RPO-8). */
  children?: ReactNode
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
          data-drift-setting={name}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 ${on ? 'border-accent-solid bg-accent-solid' : 'border-[color:var(--border-control)]'}`}
        >
          <span aria-hidden="true" className={`inline-block size-3.5 rounded-full shadow transition-transform ${on ? 'translate-x-4 bg-background' : 'translate-x-0.5 bg-[color:var(--border-control)]'}`} />
        </button>
        <span id={`${id}-label`} className="text-label-sm font-medium">{label}</span>
      </div>
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>
      {note && <p className="text-label-sm text-foreground/70" data-drift-note={name}>{note}</p>}
    </div>
  )
}

const TONES = {
  good: 'border-border bg-foreground/[0.03] text-foreground',
  attention: 'border-accent/50 bg-accent/10 text-foreground',
  muted: 'border-border text-foreground/70',
} as const

function CheckRow({ projectId, check, canManage, busy, retried, linked, now, locale, reviewHref, onRetry }: { /** Of the newest one that the agent stopped at: what the provider said is the same for all. */ projectId: string | null; check: DriftCheck; canManage: boolean; busy: boolean; retried: boolean; linked: boolean; now: number; locale: string; onRetry(id: string): void } & Pick<DriftSettingsViewProps, 'reviewHref'>) {
  const { t } = useTranslation()
  const row = useRef<HTMLLIElement>(null)
  // the check a "Details" link named: brought into view once, when the list shows it
  useEffect(() => {
    if (linked) row.current?.scrollIntoView?.({ block: 'nearest' })
  }, [linked])
  const state = stateWords(check)
  const reason = reasonWords(check.reason, check.repository.provider)
  const counts = countsWords(check.counts, check.toReview)
  const prUrl = safeGitHubUrl(check.pullRequest.url)
  const runUrl = safeGitHubUrl(check.checkRunUrl)
  const pr = pullRequestLabel(check)
  return (
    <li
      ref={row}
      className={`flex min-w-0 flex-col gap-2 rounded-lg border bg-raised p-3 text-label-sm ${linked ? 'border-accent bg-accent/5 ring-1 ring-accent' : 'border-border'}`}
      aria-current={linked ? 'true' : undefined}
      data-drift-check={check.id}
      data-drift-status={check.status}
      data-drift-conclusion={check.conclusion ?? ''}
      data-drift-linked={linked ? '' : undefined}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {prUrl ? (
          <a href={prUrl} target="_blank" rel="noreferrer noopener" className="font-mono text-foreground underline-offset-2 hover:underline" data-drift-pr="">
            {pr}
          </a>
        ) : (
          <span className="font-mono" data-drift-pr="">{pr}</span>
        )}
        <span className="font-mono text-foreground/70" title={check.headSha} data-drift-sha="">
          <span className="sr-only">{t('specs.drift.list.commit')} </span>
          {shortSha(check.headSha)}
        </span>
        <span className={`rounded border px-1.5 py-0.5 ${TONES[stateTone(check)]}`} data-drift-state="">{t(state.key, state.values)}</span>
        {/* a re-run starts the check of the same commit over: a result is as old as itself, not as the first check */}
        <span className="text-foreground/70" data-drift-time="">{relativeTime(check.completedAt ?? check.createdAt, now, locale)}</span>
        <span className="ml-auto flex items-center gap-2">
          {runUrl && (
            <a href={runUrl} target="_blank" rel="noreferrer noopener" className="text-foreground underline underline-offset-2" aria-label={t('specs.drift.list.checkRunLabel', { pullRequest: pr })} data-drift-run="">
              {t('specs.drift.list.checkRun')}
            </a>
          )}
          {check.retryable && canManage && (
            <SecondaryButton className="h-7 px-2 text-label-sm" disabled={busy || retried} onClick={() => onRetry(check.id)} aria-label={t(RETRY_LABEL_KEYS[check.repository.provider ?? 'github'], { pullRequest: pr })} data-drift-retry="">
              {t('specs.drift.list.retry')}
            </SecondaryButton>
          )}
        </span>
      </div>
      {reason && (
        <p className="text-foreground/70" data-drift-reason={check.reason ?? ''}>
          {t(reason.key, reason.values)}
        </p>
      )}
      {projectId && <JobTrouble projectId={projectId} errorCode="turn_failed" at={check.createdAt} />}
      {counts && (
        <p className="text-foreground/70" data-drift-counts="">
          {counts.map((w, i) => (
            <Fragment key={w.key}>
              {i > 0 && ' · '}
              {w.key === SUGGESTIONS_TO_REVIEW && check.toReview ? (
                <ShellLink href={reviewHref(check.id, check.toReview)} className="text-foreground underline underline-offset-2" data-drift-review="">
                  {t(w.key, w.values)}
                </ShellLink>
              ) : (
                t(w.key, w.values)
              )}
            </Fragment>
          ))}
        </p>
      )}
      {retried && <p role="status" className="text-foreground/70" data-drift-retried="">{t('specs.drift.list.retried')}</p>}
    </li>
  )
}

export function DriftSettingsView({ projectId, settings, checks, hasMore, canManage, now, busy = false, linked = null, retried = null, problem = null, reviewHref, onChange, onRetry, onMore, children }: DriftSettingsViewProps) {
  const { t, i18n } = useTranslation()
  const who = useWhoCan()
  const uid = useId()
  const locale = i18n.language || 'en'
  const disabled = !canManage || busy
  const stopped = checks.find((check) => check.reason === 'could_not_run:turn_failed')
  const responsible = settings.responsible
  return (
    <div className="flex flex-col gap-6" data-drift-settings="">
      <ProjectSettingsHeading title={t('specs.drift.settings.title')} description={t('specs.drift.settings.description')}>
        <p className="text-label-sm text-foreground/70" data-drift-gitlab="">{t('specs.drift.settings.gitlab')}</p>
        <p className="text-label-sm text-foreground/70" data-drift-azure-devops="">{t('specs.drift.settings.azureDevOps')}</p>
        <p className="text-label-sm text-foreground/70" data-drift-bitbucket="">{t('specs.drift.settings.bitbucket')}</p>
        <p className="text-label-sm text-foreground/70" data-drift-advice="">{t('specs.drift.settings.advice')}</p>
      </ProjectSettingsHeading>
      <SpecsProblemNotice problem={problem} />
      <section aria-label={t('specs.drift.settings.label')} className="grid min-w-0 gap-3 @2xl:grid-cols-2">
        <Switch
          id={`${uid}-checks`}
          name="checks"
          on={settings.checks === 'linked_prs'}
          label={t('specs.drift.settings.checks')}
          hint={t(settings.checks === 'linked_prs' ? 'specs.drift.settings.checksOn' : 'specs.drift.settings.checksOff')}
          disabled={disabled}
          onChange={on => onChange({ checks: on ? 'linked_prs' : 'off' })}
        />
        <fieldset className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised px-3 pb-3" disabled={disabled} data-drift-setting="conclusionOnDifference">
          <legend className="px-1 text-label-sm font-medium">{t('specs.drift.settings.conclusion')}</legend>
          {CONCLUSION_OPTIONS.map(({ value, key }) => (
            <label key={value} className="flex items-center gap-2 text-label-sm">
              <input
                type="radio"
                name={`${uid}-conclusion`}
                value={value}
                checked={settings.conclusionOnDifference === value}
                onChange={() => onChange({ conclusionOnDifference: value })}
                className="size-4 shrink-0 accent-accent-solid"
                data-drift-conclusion-option={value}
              />
              {t(key)}
            </label>
          ))}
          <p className="text-label-sm text-foreground/70">{t('specs.drift.settings.conclusionHint')}</p>
        </fieldset>
        <Switch
          id={`${uid}-comment`}
          name="comment"
          on={settings.comment}
          label={t('specs.drift.settings.comment')}
          hint={t('specs.drift.settings.commentHint')}
          disabled={disabled}
          onChange={on => onChange({ comment: on })}
          note={t('specs.drift.settings.commentPrivacy')}
        />
        <Switch
          id={`${uid}-forks`}
          name="forkPullRequests"
          on={settings.forkPullRequests}
          label={t('specs.drift.settings.forks')}
          hint={t(settings.forkPullRequests ? 'specs.drift.settings.forksOn' : 'specs.drift.settings.forksOff')}
          disabled={disabled}
          onChange={on => onChange({ forkPullRequests: on })}
        />
        <div className="col-span-full flex flex-col gap-1 rounded-lg border border-border bg-sunken p-3" data-drift-responsible={responsible?.userId ?? ''}>
          <p className="text-label-sm">
            {responsible ? t('specs.drift.settings.responsible', { name: responsible.displayName ?? t('specs.drift.settings.someone') }) : t('specs.drift.settings.noResponsible')}
          </p>
          {canManage && <p className="text-label-sm text-foreground/70">{t('specs.drift.settings.responsibleHint')}</p>}
        </div>
        {(!responsible || !responsible.canSuggest) && (
          <div className="col-span-full"><Notice tone="info">
            <span data-drift-responsible-missing="">{who('specs.drift.responsibleMissing')}</span>
          </Notice></div>
        )}
        {!canManage && <p className="col-span-full text-label-sm text-muted-foreground" data-drift-read-only="">{who('specs.drift.settings.readOnly')}</p>}
      </section>
      {children}
      <section aria-labelledby={`${uid}-list`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-3`}>
        <h3 id={`${uid}-list`} className="text-label font-semibold">{t('specs.drift.list.title')}</h3>
        {checks.length === 0 ? (
          <p className="text-label-sm text-foreground/70" data-drift-empty="">{t('specs.drift.list.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-2" data-drift-list="">
            {checks.map(check => (
              <CheckRow key={check.id} projectId={check.id === stopped?.id ? projectId : null} check={check} canManage={canManage} busy={busy} retried={retried === check.id} linked={linked === check.id} now={now} locale={locale} reviewHref={reviewHref} onRetry={onRetry} />
            ))}
          </ul>
        )}
        {hasMore && (
          <SecondaryButton className="self-start" disabled={busy} onClick={onMore} data-drift-more="">
            {t('specs.drift.list.more')}
          </SecondaryButton>
        )}
      </section>
    </div>
  )
}

interface Checks {
  checks: DriftCheck[]
  nextCursor: string | null
}

/** The first page of the checks read again: older ones that this person had asked for with "Show more" stay under it. */
export function checksWith(shown: Checks | null, page: { items: DriftCheck[]; nextCursor: string | null }): Checks {
  const isIn = new Set(page.items.map(check => check.id))
  const last = shown ? shown.checks.findLastIndex(check => isIn.has(check.id)) : -1
  const older = shown && last !== -1 ? shown.checks.slice(last + 1) : []
  return older.length > 0 ? { checks: [...page.items, ...older], nextCursor: shown!.nextCursor } : { checks: page.items, nextCursor: page.nextCursor }
}

type State = { status: 'loading' } | ({ status: 'ready'; settings: DriftSettingsAnswer } & Checks) | { status: 'error'; error: unknown }

export function DriftSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed?: () => void }) {
  const { t } = useTranslation()
  const [state, setState] = useState<State>({ status: 'loading' })
  const order = useAnswerOrder()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [retried, setRetried] = useState<string | null>(null)
  const [linked] = useState(() => (typeof window === 'undefined' ? null : linkedCheckOf(window.location.search)))
  const params = { orgId: org.orgId, projectId: project.id }
  // in a personal space there is nobody else to ask
  const hasOthers = useFlag('specs.drift_differences', org.orgId) && !org.personal

  const load = useCallback(async () => {
    const counts = order.ask()
    try {
      const p = { orgId: org.orgId, projectId: project.id }
      const [settings, page] = await Promise.all([client.call('specs.drift.settings', { params: p }), client.call('specs.drift.checks', { params: p, query: { limit: DRIFT_PAGE_SIZE } })])
      if (counts()) setState(s => ({ status: 'ready', settings, ...checksWith(s.status === 'ready' ? s : null, page) }))
    } catch (error) {
      // what is on the screen stays when only a later read fails
      setState(s => (s.status === 'ready' ? s : { status: 'error', error }))
    }
  }, [client, order, org.orgId, project.id])

  useEffect(() => {
    void load()
  }, [load])
  useChangedSettings(org.orgId, project.id, ['specs.drift.'], () => void load())

  const run = async (op: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await op()
    } catch (error) {
      const found = specsProblem(error)
      setProblem(found)
      if (found.notAllowed) onNotAllowed?.()
    } finally {
      setBusy(false)
    }
  }

  const cursor = state.status === 'ready' ? state.nextCursor : null
  const more = () => void run(async () => {
    if (!cursor) return
    const page = await client.call('specs.drift.checks', { params, query: { limit: DRIFT_PAGE_SIZE, cursor } })
    setState(s => (s.status === 'ready' ? { ...s, checks: [...s.checks, ...page.items.filter(c => !s.checks.some(o => o.id === c.id))], nextCursor: page.nextCursor } : s))
  })
  useMoreAgain('drift-checks', state.status === 'ready' ? state.checks.length : null, cursor && !busy && problem === null ? more : null)

  if (state.status === 'loading') return <SkeletonRows rows={4} label={t('specs.drift.settings.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load()} />
  const ready = state
  return (
    <DriftSettingsView
      projectId={project.id}
      settings={ready.settings}
      checks={ready.checks}
      hasMore={ready.nextCursor !== null}
      canManage={projectAllows(project, 'project.manage')}
      now={serverNow()}
      busy={busy}
      linked={linked}
      retried={retried}
      problem={problem}
      reviewHref={(driftCheckId, toReview) => driftSuggestionsPath(org.slug, project.key, driftCheckId, toReview)}
      onChange={change => void run(async () => {
        // shown at once; the answer (or the old settings after a failure) is what the server holds
        setState({ ...ready, settings: { ...ready.settings, ...change } })
        try {
          const settings = await client.call('specs.drift.updateSettings', { params, body: change })
          order.changed()
          setState(s => (s.status === 'ready' ? { ...s, settings } : s))
        } catch (error) {
          setState(s => (s.status === 'ready' ? { ...s, settings: ready.settings } : s))
          throw error
        }
      })}
      onRetry={driftCheckId => void run(async () => {
        setRetried(null)
        const answer = await client.call('specs.drift.retry', { params: { orgId: org.orgId, driftCheckId } }).catch((error: unknown) => {
          // somebody else pressed it a moment before, and it is done by now
          if (reasonOf(error) !== 'not_stale') throw error
          return null
        })
        if (answer === null) return load()
        const { check } = answer
        setRetried(check.id)
        order.changed()
        setState(s => (s.status === 'ready' ? { ...s, checks: s.checks.map(c => (c.id === check.id ? check : c)) } : s))
      })}
      onMore={more}
    >
      <AfterMerges client={client} org={org} project={project} />
      {hasOthers && (
        <NobodyAnswers
          settings={ready.settings}
          canManage={projectAllows(project, 'project.manage')}
          onSave={async change => {
            try {
              const settings = await client.call('specs.drift.updateSettings', { params, body: change })
              order.changed()
              setState(s => (s.status === 'ready' ? { ...s, settings } : s))
              return settings
            } catch (error) {
              if (specsProblem(error).notAllowed) onNotAllowed?.()
              throw error
            }
          }}
        />
      )}
      <NewCodeNotices org={org} project={project} client={client} {...(onNotAllowed ? { onNotAllowed } : {})} />
    </DriftSettingsView>
  )
}
