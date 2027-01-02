/**
 * One urgent fix, `/o/:orgSlug/specs/:projectKey/urgent-fixes/:fixId` (IMP-5): what went live before its spec, and the
 * debt that is left.
 *
 * - **What the agent wrote** once the pull request was merged: what is different for the people who use the product, the
 *   rules it touches with their words before and after, and the test files. Its edits of the feature documents are
 *   suggestions there; the page links to them and says how many wait. Why there is no draft shows with **Try again**.
 * - **Finish** (`FinishForm.tsx`), **Change** and **It was no urgent fix** for people who may change work items; a
 *   closed fix says how it was paid and can be opened again.
 *
 * The page reads the fix again on each event of the project (an accepted suggestion, a merge) and after its own changes.
 * A fix that is gone, or of another project, is WEB-01's not-found page.
 */
import { serverNow } from '../../server-clock'
import { SPECS_SECTION, SPECS_SIDE as SIDE } from '../components/specs-styles'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CloseUrgentFixBody, SpecProjectDetail, UrgentFix, UrgentFixRuleChange } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDateTime } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { JobTrouble } from '../agent/JobTrouble'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { sendUnlessSo } from '../hooks/already-so'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { featurePath, testCasePath, urgentFixesPath, workItemPath } from '../paths'
import { EditUrgentFixDialog, WithdrawUrgentFixDialog } from './EditUrgentFix'
import { FinishForm } from './FinishForm'
import { CHANGE_KEYS, dayWords, draftPartKey, draftPartOf, draftSaid, PULL_REQUEST_STATE_KEYS, reasonWords, urgentFixProblem, withoutAgent, type OwnerChoice, type UrgentFixProblem } from './model'
import { PullRequestLink, StateBadge } from './parts'
import { useOwners } from './useOwners'


function RuleChange({ change, orgSlug, projectKey }: { change: UrgentFixRuleChange; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  const words = (text: string, removed: boolean) => (
    <blockquote className={`rounded-md border-s-2 px-3 py-1.5 whitespace-pre-line wrap-anywhere ${removed ? 'border-destructive bg-destructive/5' : 'border-success bg-success/5'}`}>
      <span className="sr-only">{t(removed ? 'specs.urgentFixes.report.before' : 'specs.urgentFixes.report.after')} </span>
      {removed ? <del className="no-underline">{text}</del> : <ins className="no-underline">{text}</ins>}
    </blockquote>
  )
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3 text-label-sm" data-urgent-change={change.action}>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <strong className="font-semibold">{t(CHANGE_KEYS[change.action])}</strong>
        {change.ref && <code className="font-mono">{change.ref}</code>}
        {change.feature.documentId
          ? <ShellLink href={featurePath(orgSlug, projectKey, change.feature.name)} className="underline underline-offset-2 wrap-anywhere"><span {...nameProps(change.feature.title, 200)} /></ShellLink>
          : <span {...nameProps(change.feature.title, 200)} />}
      </p>
      {change.before !== null && words(change.before, true)}
      {change.after !== null && words(change.after, false)}
      {change.why && <p className="text-foreground/70 wrap-anywhere">{change.why}</p>}
      {!change.suggested && <p className="text-foreground/70" data-urgent-not-suggested="">{t('specs.urgentFixes.report.notSuggested')}</p>}
    </li>
  )
}

/** What the agent wrote, or why it wrote nothing yet. */
export function DraftSection({ projectId, fix: found, orgSlug, projectKey, busy, usesAi = true, onDraft }: { projectId: string; fix: UrgentFix; orgSlug: string; projectKey: string; busy: boolean; usesAi?: boolean; onDraft(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const fix = usesAi ? found : withoutAgent(found)
  const part = draftPartOf(fix)
  const sentence = draftPartKey(fix)
  // a second try that failed leaves what the first one wrote
  const report = part === 'ready' || part === 'failed' ? fix.report : null
  const reason = part === 'failed' && fix.draft ? reasonWords(fix.draft) : null
  const again = fix.allowed.includes('draft') && <div><SecondaryButton onClick={onDraft} disabled={busy} data-urgent-draft="">{t(fix.draft ? 'specs.urgentFixes.draft.again' : 'specs.urgentFixes.draft.start')}</SecondaryButton></div>
  return (
    <section aria-labelledby={`${id}-h`} className={SPECS_SECTION} data-urgent-draft-part={part}>
      <h2 id={`${id}-h`} className="text-label-lg font-semibold">{t('specs.urgentFixes.report.title')}</h2>
      {sentence && <p className="text-label-sm" role={part === 'writing' ? 'status' : undefined}>{t(sentence)}</p>}
      {reason && <p className="text-label-sm">{t('specs.urgentFixes.draft.failed')} {t(reason.key, reason.values)}</p>}
      {reason && fix.draft!.reason && <JobTrouble projectId={projectId} errorCode={fix.draft!.reason} at={fix.draft!.at} />}
      {report && (
        <>
          {report.behaviour.length > 0 && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <h3 className="text-label font-semibold">{t('specs.urgentFixes.report.behaviour')}</h3>
              <ul className="flex list-disc flex-col gap-1 ps-5 text-label-sm" data-urgent-behaviour="">
                {report.behaviour.map((line, i) => <li key={i} className="wrap-anywhere">{line}</li>)}
              </ul>
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-2">
            <h3 className="text-label font-semibold">{t('specs.urgentFixes.report.rules')}</h3>
            {report.changes.length === 0 && <p className="text-label-sm text-foreground/70" data-urgent-no-rules="">{t('specs.urgentFixes.report.noRules')}</p>}
            {report.changes.length > 0 && <ul className="flex min-w-0 flex-col gap-2" data-urgent-changes="">{report.changes.map((c, i) => <RuleChange key={i} change={c} orgSlug={orgSlug} projectKey={projectKey} />)}</ul>}
            {fix.draft && fix.draft.pending + fix.draft.accepted + fix.draft.rejected > 0 && (
              <p className="text-label-sm text-foreground/70" data-urgent-decided={`${fix.draft.pending}/${fix.draft.accepted}/${fix.draft.rejected}`}>
                {t('specs.urgentFixes.report.decided', { pending: fix.draft.pending, accepted: fix.draft.accepted, rejected: fix.draft.rejected })}
              </p>
            )}
          </div>
          {report.tests.length > 0 && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <h3 className="text-label font-semibold">{t('specs.urgentFixes.report.tests')}</h3>
              <ul className="flex flex-col gap-1 text-label-sm">{report.tests.map(path => <li key={path}><code className="font-mono wrap-anywhere">{path}</code></li>)}</ul>
            </div>
          )}
        </>
      )}
      {again}
    </section>
  )
}

/** How a closed fix was paid, or why it was withdrawn. */
export function ClosedSection({ fix, orgSlug, projectKey, now, busy, onReopen }: { fix: UrgentFix; orgSlug: string; projectKey: string; now: number; busy: boolean; onReopen(): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const when = fix.closedAt ? (relativeTime(fix.closedAt, now, i18n.language) ?? '') : ''
  const name = fix.closedBy?.displayName ?? t('specs.members.unnamed')
  return (
    <section aria-labelledby={`${id}-h`} className={`${SPECS_SECTION} text-label-sm`} data-urgent-closed={fix.state}>
      <h2 id={`${id}-h`} className="text-label-lg font-semibold">{t(fix.state === 'withdrawn' ? 'specs.urgentFixes.closed.withdrawn' : 'specs.urgentFixes.closed.done')}</h2>
      <p>{t('specs.urgentFixes.closed.by', { name, when })}</p>
      {fix.test.case && <p>{t('specs.urgentFixes.finish.testCase')}: <ShellLink href={testCasePath(orgSlug, projectKey, Number(fix.test.case.key.slice(3)))} className="underline underline-offset-2 wrap-anywhere">{fix.test.case.key} <span {...nameProps(fix.test.case.title, 300)} /></ShellLink></p>}
      {fix.test.path && <p>{t('specs.urgentFixes.finish.testFile')}: <code className="font-mono wrap-anywhere">{fix.test.path}</code></p>}
      {fix.test.noTestReason && <p className="whitespace-pre-line wrap-anywhere" data-urgent-closed-no-test="">{t('specs.urgentFixes.finish.noTest')}: {fix.test.noTestReason}</p>}
      {fix.note && <p className="whitespace-pre-line wrap-anywhere" data-urgent-closed-note="">{fix.note}</p>}
      {fix.allowed.includes('reopen') && <div><SecondaryButton onClick={onReopen} disabled={busy} data-urgent-reopen="">{t('specs.urgentFixes.closed.reopen')}</SecondaryButton></div>}
    </section>
  )
}

export function FactsPanel({ fix, orgSlug, projectKey, now, busy, onEdit }: { fix: UrgentFix; orgSlug: string; projectKey: string; now: number; busy: boolean; onEdit(): void }) {
  const { t, i18n } = useTranslation()
  const unnamed = t('specs.members.unnamed')
  const fact = (label: string, value: ReactNode) => (
    <>
      <dt className="text-foreground/70">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{value}</dd>
    </>
  )
  const pr = fix.pullRequest
  return (
    <section aria-label={t('specs.urgentFixes.facts')} className={SIDE} data-urgent-due={fix.dueOn}>
      <div className="flex flex-wrap items-center gap-2">
        <StateBadge fix={fix} />
        {fix.state === 'open' && <span className="text-label-sm font-medium">{t('specs.urgentFixes.owedBy', { date: dayWords(fix.dueOn, i18n.language) })}</span>}
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-label-sm">
        {fact(t('specs.urgentFixes.field.owner'), fix.owner ? <span {...nameProps(fix.owner.displayName ?? unnamed, 80)} data-urgent-owner={fix.owner.userId} /> : <span data-urgent-owner="">{t('specs.urgentFixes.nobody')}</span>)}
        {fact(
          t('specs.urgentFixes.field.pullRequest'),
          pr ? (
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5"><PullRequestLink pullRequest={pr} />{pr.state && <span className="text-foreground/70" data-urgent-pr-state={pr.state}>{t(PULL_REQUEST_STATE_KEYS[pr.state])}</span>}</span>
          ) : t('specs.urgentFixes.pullRequest.none'),
        )}
        {fix.workItem && fact(t('specs.urgentFixes.field.workItem'), <ShellLink href={workItemPath(orgSlug, projectKey, fix.workItem.key)} className="font-mono underline underline-offset-2" data-urgent-item={fix.workItem.key}>{fix.workItem.key}</ShellLink>)}
        {fact(t('specs.urgentFixes.field.recorded'), <time dateTime={fix.recordedAt} title={formatDateTime(fix.recordedAt)}>{relativeTime(fix.recordedAt, now, i18n.language) ?? ''}</time>)}
        {fact(t('specs.urgentFixes.field.recordedBy'), fix.origin === 'label' ? t('specs.urgentFixes.byLabel', { author: pr?.author ?? '' }) : <span {...nameProps(fix.recordedBy?.displayName ?? unnamed, 80)} />)}
      </dl>
      {fix.allowed.includes('edit') && <div><SecondaryButton onClick={onEdit} disabled={busy} data-urgent-edit="">{t('specs.urgentFixes.edit.open')}</SecondaryButton></div>}
    </section>
  )
}

/** How often, and how many times, the page asks whether the pull request was read. */
const READING_LOOK_MS = 3_000
const READING_LOOKS = 20

function UrgentFixController({ org, project, fixId, client }: { org: CurrentOrg; project: SpecProjectDetail; fixId: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const me = session?.user.id ?? ''
  const testsOn = useFlag('specs.tests', org.orgId)
  const usesAi = useFlag('cloud.ai', org.orgId)
  const params = { orgId: org.orgId, fixId }
  const read = useCallback(() => client.call('specs.urgentFixes.get', { params: { orgId: org.orgId, fixId } }), [client, org.orgId, fixId])
  const { state, reload } = useQuietRead<UrgentFix>(read, org.orgId, project.id)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<UrgentFixProblem | null>(null)
  const [said, setSaid] = useState('')
  /** The fix as it was when Change opened: what somebody changes meanwhile is refused, never overwritten. */
  const [isEditing, setIsEditing] = useState(false)
  const [withdrawing, setWithdrawing] = useState(false)
  const running = useRef(false)
  // the pull request is read within seconds, and nothing of the project changes when it cannot be: look a few times
  const reading = state.status === 'ready' && state.value.state === 'open' && draftPartOf(state.value) === 'reading'
  useEffect(() => {
    if (!reading) return
    let left = READING_LOOKS
    const timer = setInterval(() => {
      if (left-- > 0) void reload(true)
      else clearInterval(timer)
    }, READING_LOOK_MS)
    return () => clearInterval(timer)
  }, [reading, reload])

  /** One change at a time; what somebody else changed meanwhile is read again. */
  async function run(change: () => Promise<unknown>, words: string): Promise<void> {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    setSaid('')
    try {
      await change()
      await reload(true)
      setSaid(words)
    } catch (error) {
      const found = urgentFixProblem(error)
      setProblem(found)
      if (found.changed || found.gone || found.notAllowed) await reload(true)
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  /** A change made in a dialog, which shows its own refusal and closes once it went through. */
  const inDialog = async (change: () => Promise<unknown>, words: string) => {
    try {
      await change()
    } catch (error) {
      if (urgentFixProblem(error).changed) await reload(true)
      throw error
    }
    setProblem(null)
    setIsEditing(false)
    setWithdrawing(false)
    await reload(true)
    setSaid(words)
  }

  const found = state.status === 'error' ? urgentFixProblem(state.error) : null
  const fix = state.status === 'ready' ? state.value : null
  useShownAs(fix?.id === fixId && fix.projectId === project.id ? fix.text : null)
  if (found?.gone || (fix && fix.projectId !== project.id)) return <NotFoundPage />
  const at = { orgSlug: org.slug, projectKey: project.key }
  const now = serverNow()
  const close = (body: CloseUrgentFixBody) => client.call('specs.urgentFixes.close', { params, body })
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="items" title={fix ? <span {...nameProps(fix.text, 300)} /> : t('specs.urgentFixes.title')}>
      <nav aria-label={t('specs.urgentFixes.backLabel')}>
        <ShellLink href={urgentFixesPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent" data-urgent-back="">{t('specs.urgentFixes.back')}</ShellLink>
      </nav>
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.urgentFixes.list.loading')} />}
      {found && <SpecsProblemNotice problem={found} onRetry={() => void reload(false)} />}
      {fix && (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]" data-urgent-fix={fix.id} data-urgent-version={fix.version}>
          <div className="flex min-w-0 flex-col gap-4 max-lg:order-2">
            {problem && <SpecsProblemNotice problem={problem} />}
            <DraftSection {...at} projectId={project.id} fix={fix} busy={busy} usesAi={usesAi} onDraft={() => void run(() => client.call('specs.urgentFixes.draft', { params, body: { version: fix.version } }), t(draftSaid(fix)))} />
            {fix.state !== 'open' && <ClosedSection {...at} fix={fix} now={now} busy={busy} onReopen={() => void run(() => client.call('specs.urgentFixes.reopen', { params, body: { version: fix.version } }), t('specs.urgentFixes.said.reopened'))} />}
            {fix.allowed.includes('close') && (
              <FinishForm {...at} fix={fix} busy={busy} client={client} orgId={org.orgId} projectId={project.id} testsOn={testsOn} onFinish={body => void run(() => close(body), t('specs.urgentFixes.said.done'))} onWithdraw={() => setWithdrawing(true)} />
            )}
          </div>
          <FactsPanel {...at} fix={fix} now={now} busy={busy} onEdit={() => setIsEditing(true)} />
          <p className="sr-only" role="status" data-urgent-said="">{said}</p>
        </div>
      )}
      {fix && isEditing && (
        <EditWithOwners client={client} orgId={org.orgId} project={project} me={me} render={owners => (
          <EditUrgentFixDialog fix={fix} owners={owners} today={new Date(now).toISOString().slice(0, 10)} onClose={() => setIsEditing(false)} onSave={change => inDialog(() => sendUnlessSo(change, () => client.call('specs.urgentFixes.update', { params, body: { version: fix.version, ...change } }), () => client.call('specs.urgentFixes.get', { params }), now => ({ ...now, ownerId: now.owner, pullRequestUrl: now.pullRequest?.url ?? null })), t('specs.urgentFixes.said.changed'))} />
        )} />
      )}
      {fix && withdrawing && <WithdrawUrgentFixDialog fix={fix} onClose={() => setWithdrawing(false)} onWithdraw={note => inDialog(() => close({ as: 'withdrawn', version: fix.version, note }), t('specs.urgentFixes.said.withdrawn'))} />}
    </ProjectFrame>
  )
}

/** The project's people are read when the dialog opens, not by everyone who looks at a fix. */
function EditWithOwners({ client, orgId, project, me, render }: { client: SpecsClient; orgId: string; project: SpecProjectDetail; me: string; render(owners: OwnerChoice[]): ReactNode }) {
  return render(useOwners(client, orgId, project, me))
}

export default function UrgentFixPage({ projectKey, fixId, client = platform }: { projectKey: string; fixId: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <UrgentFixController key={`${org.orgId}:${project.id}`} org={org} project={project} fixId={fixId} client={client} />} />
}
