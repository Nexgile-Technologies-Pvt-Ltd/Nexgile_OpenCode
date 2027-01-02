/**
 * A skill of the organisation's Skills Library, `/o/:orgSlug/specs/skills-library/:skillId` (SAG-03 step 7):
 *
 * - its versions, newest first: review state (the approved one in use), who published it from where, size, files,
 *   SHA-256, the tar to download (a 302 to a 5-minute link), and the scan report with its findings;
 * - Approve and Reject on a pending version, Deprecate and "For everyone" on the skill, for Admins and Owners (the
 *   person who published a version cannot approve it while another Admin or Owner can: the server says so);
 * - installs: for the person's own desktop apps, and in each cloud workspace the person may change (more than a
 *   Viewer's access); a deprecated skill is installed nowhere new.
 *
 * Each change reads the skill again; desktop apps and cloud workspaces load the change at their next sync (running
 * workspaces at once, through `skills:syncLibrary`).
 *
 * SSK-4: a skill for the Specs agent (`target: specs_agent`, published from a spec project) says so: spec projects add
 * it from their Skills tab, so the page has no installs and no "For everyone" (the server refuses both).
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { SPECS_BADGE as BADGE } from '../components/specs-styles'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LibrarySkillDetail, LibrarySkillVersion, MemberStanding, Workspace } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { formatShortDateTime } from '../../settings/format'
import { useCurrentOrg } from '../../shell/OrgRoute'
import NotFoundPage from '../../shell/NotFoundPage'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { useShellTitle } from '../../shell/titles'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { sizeWords } from '../knowledge/model'
import { ORG_PAGE_REFRESH_MS } from '../org-pages'
import { loadOrgPeople, personLabel } from '../org-people'
import { skillsLibraryPath, specsHomePath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { bundleHref, findingPlace, isActive, libraryProblem, mayInstallIn, mayReview, publishedFromWords, REVIEW_KEYS, SEVERITY_KEYS, shortSha, sortedFindings, SOURCE_KEYS } from './model'
import { LibraryBadges, type LibraryClient } from './SkillsLibraryPage'

/** Most pages of cloud workspaces read for the install list (100 each). */
export const WORKSPACE_PAGES_MAX = 5

const REVIEW_TONES = {
  pending: 'border-accent/50 bg-accent/10 text-foreground',
  approved: 'border-success/40 text-success',
  rejected: 'border-destructive/40 text-destructive',
} as const

/** An action in flight, so its button says so and the others wait. */
export type LibraryAction =
  | { kind: 'approve' | 'reject'; version: number }
  | { kind: 'deprecate' | 'forEveryone' | 'installForMe' }
  | { kind: 'workspace'; workspaceId: string }

export interface LibrarySkillViewProps {
  orgId: string
  orgSlug: string
  who: MemberStanding
  /** The signed-in person (their own versions say so next to Approve). */
  userId: string | null
  detail: LibrarySkillDetail
  /** Display names by user id (the organisation's people). */
  people: ReadonlyMap<string, string>
  /** The cloud workspaces the person can see; null while they load, `failed` when they could not be read. */
  workspaces: readonly Workspace[] | 'failed' | null
  busy: LibraryAction | null
  problem: SpecsProblem | null
  confirmingDeprecate: boolean
  locale: string
  onApprove(version: number): void
  onReject(version: number): void
  onDeprecate(): void
  onConfirmDeprecate(open: boolean): void
  onForEveryone(value: boolean): void
  onInstallForMe(value: boolean): void
  onWorkspaceInstall(workspaceId: string, value: boolean): void
}

const workspacesOf = (p: Pick<LibrarySkillViewProps, 'workspaces'>) => (p.workspaces === 'failed' ? null : p.workspaces)

function Version({ v, p }: { v: LibrarySkillVersion; p: LibrarySkillViewProps }) {
  const { t } = useTranslation()
  const id = useId()
  const reviewer = mayReview(p.who)
  // A skill Nexgile ships (CAG-2) has no person: Nexgile published and approved it
  const shipped = v.publishedFrom.kind === 'nexgile'
  const person = (userId: string | null) =>
    userId ? p.people.get(userId) ?? t('specs.skillsLibrary.person.unknown') : shipped ? t('specs.skillsLibrary.person.nexgile') : t('specs.skillsLibrary.person.deleted')
  const workspaceName = (workspaceId: string) => workspacesOf(p)?.find((w) => w.id === workspaceId)?.name ?? null
  const from = publishedFromWords(v.publishedFrom, workspaceName)
  const inUse = p.detail.skill.approvedVersion === v.version && isActive(p.detail.skill)
  const findings = sortedFindings(v.scan.findings)
  const busy = p.busy !== null
  const own = p.userId !== null && v.publishedBy === p.userId
  const bringsBack = !isActive(p.detail.skill)
  const deciding = p.busy && (p.busy.kind === 'approve' || p.busy.kind === 'reject') && p.busy.version === v.version ? p.busy.kind : null
  return (
    <li className="flex flex-col gap-3 px-4 py-4" data-library-version={v.version} data-library-review={v.review}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`${id}-title`} className="text-label font-semibold tabular-nums">{t('specs.skillsLibrary.version.title', { version: v.version })}</h3>
        <span className={`${BADGE} ${REVIEW_TONES[v.review]}`} data-library-review-badge={v.review}>{t(REVIEW_KEYS[v.review])}</span>
        {inUse && <span className={`${BADGE} border-border text-foreground/80`} data-library-in-use="">{t('specs.skillsLibrary.version.inUse')}</span>}
      </div>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-label-sm sm:grid-cols-[max-content_1fr]">
        <dt className="text-foreground/70">{t('specs.skillsLibrary.version.publishedBy')}</dt>
        <dd data-library-published-by="">{t('specs.skillsLibrary.version.publishedByValue', { person: person(v.publishedBy), when: formatShortDateTime(v.publishedAt, p.locale) ?? v.publishedAt })}</dd>
        <dt className="text-foreground/70">{t('specs.skillsLibrary.version.from')}</dt>
        <dd data-library-from={v.publishedFrom.kind}>{shipped ? t(from.key, from.values) : `${t(from.key, from.values)} · ${t(SOURCE_KEYS[v.publishedFrom.source])}`}</dd>
        <dt className="text-foreground/70">{t('specs.skillsLibrary.version.size')}</dt>
        <dd>{t('specs.skillsLibrary.version.sizeValue', { size: sizeWords(v.sizeBytes, p.locale), count: v.fileCount })}</dd>
        <dt className="text-foreground/70">{t('specs.skillsLibrary.version.sha256')}</dt>
        <dd>
          <code className="break-all font-mono" title={v.sha256} data-library-sha={v.sha256}>{shortSha(v.sha256)}</code>
        </dd>
        {v.review !== 'pending' && (
          <>
            <dt className="text-foreground/70">{t('specs.skillsLibrary.version.reviewed')}</dt>
            <dd data-library-reviewed-by="">
              {shipped && !v.reviewedBy && v.reviewedAt
                ? t('specs.skillsLibrary.version.approvedByNexgile', { when: formatShortDateTime(v.reviewedAt, p.locale) ?? v.reviewedAt })
                : v.reviewedBy || v.reviewedAt
                ? t('specs.skillsLibrary.version.reviewedValue', { person: person(v.reviewedBy), when: v.reviewedAt ? formatShortDateTime(v.reviewedAt, p.locale) ?? v.reviewedAt : '' })
                : t('specs.skillsLibrary.version.reviewedAutomatically')}
            </dd>
          </>
        )}
      </dl>

      <section aria-labelledby={`${id}-scan`} className="flex flex-col gap-2" data-library-scan={v.version}>
        <h4 id={`${id}-scan`} className="text-label-sm font-semibold">{t('specs.skillsLibrary.scan.title')}</h4>
        <p className="text-label-sm" data-library-scan-counts={`${v.scan.counts.high}/${v.scan.counts.medium}/${v.scan.counts.low}`}>
          {v.scan.counts.high + v.scan.counts.medium + v.scan.counts.low === 0
            ? t('specs.skillsLibrary.scan.clean', { count: v.scan.files })
            : t('specs.skillsLibrary.scan.counts', { high: v.scan.counts.high, medium: v.scan.counts.medium, low: v.scan.counts.low, count: v.scan.files })}{' '}
          <span className="text-foreground/70">{t(v.scan.level === 'warn' ? 'specs.skillsLibrary.scan.levelWarn' : 'specs.skillsLibrary.scan.levelBlockHigh')}</span>
        </p>
        {findings.length > 0 && (
          <div className="overflow-x-auto rounded-md border border-border" tabIndex={0} role="region" aria-labelledby={`${id}-scan`}>
            <table className="w-full text-left text-label-sm" data-library-findings="">
              <thead className="bg-foreground/[0.03] text-foreground/80">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">{t('specs.skillsLibrary.scan.column.severity')}</th>
                  <th scope="col" className="px-3 py-2 font-medium">{t('specs.skillsLibrary.scan.column.rule')}</th>
                  <th scope="col" className="px-3 py-2 font-medium">{t('specs.skillsLibrary.scan.column.where')}</th>
                  <th scope="col" className="px-3 py-2 font-medium">{t('specs.skillsLibrary.scan.column.why')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {findings.map((f, index) => (
                  <tr key={`${f.ruleId}:${f.file}:${f.line}:${index}`} data-library-finding={f.severity}>
                    <td className="px-3 py-2">{t(SEVERITY_KEYS[f.severity])}</td>
                    <td className="px-3 py-2 font-mono">{f.ruleId}</td>
                    <td className="break-all px-3 py-2 font-mono">{findingPlace(f)}</td>
                    <td className="px-3 py-2">
                      {f.reason}
                      {f.match && <code className="mt-1 block break-all font-mono text-foreground/70">{f.match}</code>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {v.scan.truncated && <p className="text-label-sm text-foreground/70">{t('specs.skillsLibrary.scan.truncated', { count: findings.length })}</p>}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <a
          href={bundleHref(p.orgId, v.skillId, v.version)}
          className="text-label-sm underline underline-offset-2"
          aria-label={t('specs.skillsLibrary.version.downloadOf', { name: p.detail.skill.name, version: v.version })}
          data-library-download={v.version}
        >
          {t('specs.skillsLibrary.version.download')}
        </a>
        {/* A deprecated skill too: approving a newer version is what brings it back. */}
        {reviewer && v.review === 'pending' && (
          <>
            <PrimaryButton onClick={() => p.onApprove(v.version)} disabled={busy} aria-disabled={busy} aria-describedby={[own ? `${id}-own` : '', bringsBack ? `${id}-back` : ''].filter(Boolean).join(' ') || undefined} data-library-approve={v.version}>
              {deciding === 'approve' ? t('specs.skillsLibrary.review.approving') : t('specs.skillsLibrary.review.approve')}
            </PrimaryButton>
            <DangerButton onClick={() => p.onReject(v.version)} disabled={busy} aria-disabled={busy} data-library-reject={v.version}>
              {deciding === 'reject' ? t('specs.skillsLibrary.review.rejecting') : t('specs.skillsLibrary.review.reject')}
            </DangerButton>
            {own && <span id={`${id}-own`} className="text-label-sm text-foreground/70" data-library-own="">{t('specs.skillsLibrary.review.own')}</span>}
            {bringsBack && <span id={`${id}-back`} className="text-label-sm text-foreground/70" data-library-brings-back="">{t('specs.skillsLibrary.review.bringsBack')}</span>}
          </>
        )}
      </div>
    </li>
  )
}

/** Install for the person's desktop apps, and in each cloud workspace they may change. */
function Installs({ p }: { p: LibrarySkillViewProps }) {
  const { t } = useTranslation()
  const id = useId()
  const { skill, installs } = p.detail
  if (p.detail.target === 'specs_agent') return null
  const active = isActive(skill)
  const busy = p.busy !== null
  const installed = new Set(installs.workspaces.map((i) => i.workspaceId))
  const shown = workspacesOf(p) ?? []
  const elsewhere = installs.workspaces.filter((i) => !shown.some((w) => w.id === i.workspaceId)).length
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4" data-library-installs="">
      <h2 id={`${id}-heading`} className="text-label font-semibold">{t('specs.skillsLibrary.installs.title')}</h2>
      {skill.forEveryone && active && <p className="text-label-sm" data-library-for-everyone-note="">{t('specs.skillsLibrary.installs.forEveryoneNote')}</p>}
      {skill.approvedVersion === null && active && <p className="text-label-sm text-foreground/70" data-library-not-approved-note="">{t('specs.skillsLibrary.installs.notApprovedNote')}</p>}

      <div className="flex flex-col gap-2" data-library-install-me={skill.installedForMe ? 'yes' : 'no'}>
        <h3 className="text-label-sm font-semibold">{t('specs.skillsLibrary.installs.me.title')}</h3>
        <p className="text-label-sm text-foreground/70">{t(skill.installedForMe ? 'specs.skillsLibrary.installs.me.installed' : 'specs.skillsLibrary.installs.me.notInstalled')}</p>
        {(active || skill.installedForMe) && (
          <div>
            <SecondaryButton onClick={() => p.onInstallForMe(!skill.installedForMe)} disabled={busy} aria-disabled={busy} data-library-install-me-button="">
              {p.busy?.kind === 'installForMe' ? t('specs.skillsLibrary.installs.saving') : t(skill.installedForMe ? 'specs.skillsLibrary.installs.me.uninstall' : 'specs.skillsLibrary.installs.me.install')}
            </SecondaryButton>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-label-sm font-semibold">{t('specs.skillsLibrary.installs.workspaces.title')}</h3>
        {p.workspaces === null ? (
          <LoadingStatus>{t('specs.skillsLibrary.installs.workspaces.loading')}</LoadingStatus>
        ) : p.workspaces === 'failed' ? (
          <p className="text-label-sm text-foreground/70" data-library-workspaces-failed="">{t('specs.skillsLibrary.installs.workspaces.failed')}</p>
        ) : shown.length === 0 ? (
          <p className="text-label-sm text-foreground/70" data-library-no-workspaces="">{t('specs.skillsLibrary.installs.workspaces.none')}</p>
        ) : (
          <ul aria-label={t('specs.skillsLibrary.installs.workspaces.title')} className="divide-y divide-border rounded-md border border-border" data-library-workspaces="">
            {shown.map((w) => {
              const here = installed.has(w.id)
              const may = mayInstallIn(w, p.who)
              const working = p.busy?.kind === 'workspace' && p.busy.workspaceId === w.id
              return (
                <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-library-workspace={w.id} data-library-installed={here ? 'yes' : 'no'}>
                  <span className="min-w-0 break-words text-label-sm">
                    <span className="font-medium">{w.name}</span>{' '}
                    <span className="text-foreground/70">{t(here ? 'specs.skillsLibrary.installs.workspaces.installed' : 'specs.skillsLibrary.installs.workspaces.notInstalled')}</span>
                  </span>
                  {may && (active || here) ? (
                    <SecondaryButton
                      onClick={() => p.onWorkspaceInstall(w.id, !here)}
                      disabled={busy}
                      aria-disabled={busy}
                      aria-label={t(here ? 'specs.skillsLibrary.installs.workspaces.uninstallFrom' : 'specs.skillsLibrary.installs.workspaces.installIn', { workspace: w.name })}
                      data-library-workspace-button={here ? 'uninstall' : 'install'}
                    >
                      {working ? t('specs.skillsLibrary.installs.saving') : t(here ? 'specs.skillsLibrary.installs.workspaces.uninstall' : 'specs.skillsLibrary.installs.workspaces.install')}
                    </SecondaryButton>
                  ) : !may ? (
                    <span className="text-label-sm text-foreground/70">{t('specs.skillsLibrary.installs.workspaces.viewOnly')}</span>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
        {elsewhere > 0 && <p className="text-label-sm text-foreground/70" data-library-elsewhere={elsewhere}>{t('specs.skillsLibrary.installs.workspaces.elsewhere', { count: elsewhere })}</p>}
        {installs.people > 0 && <p className="text-label-sm text-foreground/70" data-library-people={installs.people}>{t('specs.skillsLibrary.installs.people', { count: installs.people })}</p>}
      </div>
    </section>
  )
}

/** Deprecate and For everyone (Admins and Owners). */
function ReviewControls({ p }: { p: LibrarySkillViewProps }) {
  const { t } = useTranslation()
  const id = useId()
  const { skill } = p.detail
  const busy = p.busy !== null
  if (!mayReview(p.who) || !isActive(skill)) return null
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-3 rounded-md border border-border p-4" data-library-review-controls="">
      <h2 id={`${id}-heading`} className="text-label font-semibold">{t('specs.skillsLibrary.manage.title')}</h2>
      {p.detail.target !== 'specs_agent' && (
        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-2 text-label-sm">
            <input
              type="checkbox"
              role="switch"
              checked={skill.forEveryone}
              disabled={busy}
              aria-describedby={`${id}-everyone-hint`}
              onChange={(event) => p.onForEveryone(event.target.checked)}
              className="h-4 w-4 accent-accent"
              data-library-for-everyone=""
            />
            <span className="font-medium">{t('specs.skillsLibrary.manage.forEveryone')}</span>
          </label>
          <p id={`${id}-everyone-hint`} className="pl-6 text-label-sm text-foreground/70">{t('specs.skillsLibrary.manage.forEveryoneHint')}</p>
        </div>
      )}
      {p.confirmingDeprecate ? (
        <div role="group" aria-labelledby={`${id}-deprecate-question`} className="flex flex-col gap-2 rounded-md border border-destructive/40 p-3" data-library-deprecate-confirm="">
          <p id={`${id}-deprecate-question`} className="text-label-sm">{t(p.detail.target === 'specs_agent' ? 'specs.skillsLibrary.manage.deprecateQuestionSpecs' : 'specs.skillsLibrary.manage.deprecateQuestion', { name: skill.name })}</p>
          <div className="flex flex-wrap gap-2">
            <DangerButton onClick={p.onDeprecate} disabled={busy} aria-disabled={busy} data-library-deprecate-yes="">
              {p.busy?.kind === 'deprecate' ? t('specs.skillsLibrary.manage.deprecating') : t('specs.skillsLibrary.manage.deprecateConfirm')}
            </DangerButton>
            <SecondaryButton onClick={() => p.onConfirmDeprecate(false)} disabled={busy} data-library-deprecate-no="">{t('specs.skillsLibrary.manage.cancel')}</SecondaryButton>
          </div>
        </div>
      ) : (
        <div>
          <DangerButton onClick={() => p.onConfirmDeprecate(true)} disabled={busy} aria-disabled={busy} data-library-deprecate="">{t('specs.skillsLibrary.manage.deprecate')}</DangerButton>
        </div>
      )}
    </section>
  )
}

/** The page without its data hooks (unit tests render it with `react-dom/server`). */
export function LibrarySkillView(p: LibrarySkillViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const heading = usePageHeadingFocus()
  const { skill, versions } = p.detail
  return (
    <div className="flex w-full min-w-0 max-w-full flex-col gap-6 px-4 pt-3 pb-6 font-sans text-foreground sm:px-8 sm:pt-6 sm:pb-10" data-library-skill-page={skill.name}>
      <header className="flex flex-col gap-2">
        <nav aria-label={t('specs.project.breadcrumb')} className="flex flex-wrap items-center gap-x-1 gap-y-2 text-label-sm text-foreground/70">
          <ShellLink href={specsHomePath(p.orgSlug)} className="hover:text-accent">{t('specs.project.home.title')}</ShellLink>
          <span aria-hidden="true">/</span>
          <ShellLink href={skillsLibraryPath(p.orgSlug, p.detail.target)} className="hover:text-accent" data-library-back="">{t('specs.skillsLibrary.title')}</ShellLink>
        </nav>
        <div className="flex flex-wrap items-center gap-2">
          <h1 ref={heading} tabIndex={-1} className="break-all font-mono text-title font-semibold outline-none">{skill.name}</h1>
          <LibraryBadges skill={skill} />
        </div>
        <p className="break-words text-label-sm text-foreground/80">{skill.description || t('specs.skillsLibrary.noDescription')}</p>
        {skill.state === 'deprecated' && (
          <p role="note" className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-library-deprecated-note="">{t(p.detail.target === 'specs_agent' ? 'specs.skillsLibrary.deprecatedNoteSpecs' : 'specs.skillsLibrary.deprecatedNote')}</p>
        )}
        {p.detail.target === 'specs_agent' && (
          <p className="text-label-sm text-foreground/70" data-library-specs-agent-note="">{t('specs.skillsLibrary.target.specsAgentSkillNote')}</p>
        )}
      </header>

      <div aria-live="polite">
        <SpecsProblemNotice problem={p.problem} />
      </div>

      <ReviewControls p={p} />
      <Installs p={p} />

      <section aria-labelledby={`${id}-versions`} className="flex flex-col gap-3" data-library-versions="">
        <h2 id={`${id}-versions`} className="text-label font-semibold">{t('specs.skillsLibrary.versions.title')}</h2>
        {versions.length === 0 ? (
          <p className="text-label-sm text-foreground/70" data-library-no-versions="">{t('specs.skillsLibrary.versions.none')}</p>
        ) : (
          <ul aria-labelledby={`${id}-versions`} className="divide-y divide-border rounded-md border border-border">
            {versions.map((v) => (
              <Version key={v.version} v={v} p={p} />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

/** The cloud workspaces the person can see (at most `WORKSPACE_PAGES_MAX` pages; interactive ones only). */
async function loadWorkspaces(client: LibraryClient, orgId: string): Promise<Workspace[]> {
  const out: Workspace[] = []
  let cursor: string | undefined
  for (let page = 0; page < WORKSPACE_PAGES_MAX; page += 1) {
    const answer = await client.call('workspaces.list', { params: { orgId }, query: { kind: 'interactive', limit: 100, ...(cursor ? { cursor } : {}) } })
    out.push(...answer.items)
    if (!answer.nextCursor || answer.nextCursor === cursor) break
    cursor = answer.nextCursor
  }
  return out
}

type State = { status: 'loading' } | { status: 'ready'; detail: LibrarySkillDetail } | { status: 'error'; problem: SpecsProblem }

export default function LibrarySkillPage({ skillId, client = platform }: { skillId: string; client?: LibraryClient }) {
  const org = useCurrentOrg()
  const { t, i18n } = useTranslation()
  const userId = useSession().session?.user.id ?? null
  const [state, setState] = useState<State>({ status: 'loading' })
  const [people, setPeople] = useState<ReadonlyMap<string, string>>(new Map())
  const [workspaces, setWorkspaces] = useState<Workspace[] | 'failed' | null>(null)
  const [busy, setBusy] = useState<LibraryAction | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [confirmingDeprecate, setConfirmingDeprecate] = useState(false)
  useShellTitle(state.status === 'ready' ? 'specs.skillsLibrary.skill.pageTitle' : 'specs.skillsLibrary.title', state.status === 'ready' ? { name: state.detail.skill.name } : undefined)

  const reads = useRef(0)
  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const detail = await client.call('skills.library.get', { params: { orgId: org.orgId, skillId } })
      if (mine === reads.current) setState({ status: 'ready', detail })
    } catch (error) {
      const found = libraryProblem(error)
      // what stands there stays when the server does not answer this time
      if (mine === reads.current) setState((now) => (now.status === 'ready' && found.retryable ? now : { status: 'error', problem: found }))
    }
  }, [client, org.orgId, skillId])

  useEffect(() => {
    void load()
  }, [load])
  // another Admin decides about the same version, or the person who published it adds a newer one
  usePeriodicRefresh(() => {
    if (busy === null) void load()
  }, ORG_PAGE_REFRESH_MS)

  // Names and workspaces only add words: a failure leaves them out
  useEffect(() => {
    let live = true
    const unnamed = t('specs.skillsLibrary.person.unknown')
    loadOrgPeople(client, org.orgId).then(
      ({ people: list }) => live && setPeople(new Map(list.map((m) => [m.userId, personLabel(m, unnamed)]))),
      () => undefined,
    )
    loadWorkspaces(client, org.orgId).then(
      (list) => live && setWorkspaces(list),
      (error: unknown) => live && setWorkspaces(specsProblem(error).retryable ? 'failed' : []),
    )
    return () => {
      live = false
    }
  }, [client, org.orgId, t])

  const run = useMemo(
    () => async (action: LibraryAction, call: () => Promise<unknown>) => {
      setBusy(action)
      setProblem(null)
      try {
        await call()
        await load()
      } catch (error) {
        setProblem(libraryProblem(error))
        await load()
      } finally {
        setBusy(null)
      }
    },
    [load],
  )

  if (state.status === 'loading') {
    return (
      <div className="w-full min-w-0 max-w-full px-4 py-8">
        <SkeletonRows rows={4} label={t('specs.skillsLibrary.skill.loading')} />
      </div>
    )
  }
  if (state.status === 'error') {
    if (state.problem.gone) return <NotFoundPage />
    return (
      <div className="flex w-full min-w-0 max-w-full flex-col gap-4 px-4 py-8">
        <h1 className="text-title font-semibold"><ShellLink href={skillsLibraryPath(org.slug)} className="underline-offset-4 hover:underline">{t('specs.skillsLibrary.title')}</ShellLink></h1>
        <SpecsProblemNotice problem={state.problem} onRetry={() => void load()} />
      </div>
    )
  }

  const params = { orgId: org.orgId, skillId }
  return (
    <LibrarySkillView
      orgId={org.orgId}
      orgSlug={org.slug}
      who={org}
      userId={userId}
      detail={state.detail}
      people={people}
      workspaces={workspaces}
      busy={busy}
      problem={problem}
      confirmingDeprecate={confirmingDeprecate}
      locale={i18n.language || 'en'}
      onApprove={(version) => void run({ kind: 'approve', version }, () => client.call('skills.library.approve', { params: { ...params, version } }))}
      onReject={(version) => void run({ kind: 'reject', version }, () => client.call('skills.library.reject', { params: { ...params, version } }))}
      onConfirmDeprecate={setConfirmingDeprecate}
      onDeprecate={() => void run({ kind: 'deprecate' }, async () => {
        await client.call('skills.library.deprecate', { params })
        setConfirmingDeprecate(false)
      })}
      onForEveryone={(forEveryone) => void run({ kind: 'forEveryone' }, () => client.call('skills.library.update', { params, body: { forEveryone } }))}
      onInstallForMe={(install) => void run({ kind: 'installForMe' }, () => (install ? client.call('skills.library.meInstall', { params }) : client.call('skills.library.meUninstall', { params })))}
      onWorkspaceInstall={(workspaceId, install) => {
        const target = { params: { ...params, workspaceId } }
        void run({ kind: 'workspace', workspaceId }, () => (install ? client.call('skills.library.workspaceInstall', target) : client.call('skills.library.workspaceUninstall', target)))
      }}
    />
  )
}
