/**
 * RPO-14: **Fixes on release branches** on the project's Releases page: the changes that were made on a release branch
 * and that the repository's default branch does not have (`specs.releaseFixes.list`), each once, with the files, what was
 * found on the default branch, and since when. For each, whoever may write work items has
 *
 * - **Make a work item**: "Bring fix abc1234 from release/5 to main", with what was found as its evidence;
 * - **Not needed**: takes the fix off the list, with a reason. **Closed fixes** lists it, with **Open again**.
 *
 * A fix leaves the list by itself when a push brings it to the default branch, or takes it back on its release branch.
 * Nothing is shown while no automation watches a release branch, no release names one and there is no fix; and with the
 * switch `specs.release_fixes` off. Read again on the project's events. The notice leads to `#release-fixes`.
 */
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { useKeptOpen } from '../../shell/kept-place'
import { SPECS_LINK as LINK, SPECS_LIST } from '../components/specs-styles'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { RELEASE_FIX_LIMITS, type ReleaseFix, type ReleaseFixes } from '@nexgile/platform-client'
import { ExternalLink, GitPullRequestArrow } from 'lucide-react'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useShellHash } from '../../shell/router'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { STATUS_KEYS } from '../items/model'
import { automationsPath, RELEASE_FIXES_ANCHOR, workItemPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { ANSWER_KEYS, FILE_KEYS, OUTCOME_KEYS, releaseFixProblem, shortCommit, showsReleaseFixes } from './release-fixes'

/** What the last action did, said where the focus goes when its button is gone. */
export type ReleaseFixDone = { kind: 'item'; commit: string; item: string | null } | { kind: 'closed' | 'opened'; commit: string }

const DONE_KEYS = {
  item: 'specs.releaseFixes.done.item',
  closed: 'specs.releaseFixes.done.closed',
  opened: 'specs.releaseFixes.done.opened',
} as const

const BUTTON = 'h-auto min-h-8 !px-2.5 whitespace-normal'

function HostLink({ href, children, ...rest }: { href: string | null; children: ReactNode } & Record<`data-${string}`, string>) {
  if (!href) return <span {...rest}>{children}</span>
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className={`${LINK} wrap-anywhere`} {...rest}>
      {children}
      <ExternalLink aria-hidden="true" className="ml-1 inline size-3 shrink-0" />
    </a>
  )
}

/** The default branch as the repository calls it, or words for it. */
function useMainBranch() {
  const { t } = useTranslation()
  return (fix: Pick<ReleaseFix, 'mainBranch'>): string => fix.mainBranch ?? t('specs.releaseFixes.defaultBranch')
}

/** The commit and its branch, the repository, what was found, and the files on demand. */
function FixFacts({ fix, children }: { fix: ReleaseFix; children?: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useKeptOpen(`fix.${fix.id}`)
  const main = useMainBranch()(fix)
  const commit = shortCommit(fix.commit)
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <h4 className="min-w-0 text-label font-medium wrap-anywhere">
          <HostLink href={fix.commitUrl} data-release-fix-commit={fix.commit}>{t('specs.releaseFixes.name', { commit, branch: fix.branch })}</HostLink>
        </h4>
        <span className="min-w-0 font-mono text-label-sm break-all text-foreground/70">{fix.repository}</span>
      </div>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-label-sm text-foreground/80">
        {!fix.closed && <span className="font-medium text-foreground wrap-anywhere" data-release-fix-answer={fix.answer}>{t(ANSWER_KEYS[fix.answer], { branch: main })}</span>}
        <time dateTime={fix.foundAt} title={formatDateTime(fix.foundAt)}>{t('specs.releaseFixes.found', { when: formatRelative(fix.foundAt) })}</time>
        {fix.releases.length > 0 && <span className="wrap-anywhere" data-release-fix-releases="">{t('specs.releaseFixes.releases', { names: fix.releases.join(', ') })}</span>}
        {fix.alsoOn.length > 0 && <span className="wrap-anywhere" data-release-fix-also="">{t('specs.releaseFixes.alsoOn', { branches: fix.alsoOn.join(', ') })}</span>}
        {fix.branchGone && <span data-release-fix-gone="">{t('specs.releaseFixes.branchGone')}</span>}
      </p>
      {children}
      {fix.files.length > 0 && (
        <div className="flex min-w-0 flex-col items-start gap-1">
          <button type="button" className={`text-label-sm ${LINK}`} aria-expanded={open} aria-controls={open ? id : undefined} aria-label={t('specs.releaseFixes.actionOf', { action: t(open ? 'specs.releaseFixes.hideFiles' : 'specs.releaseFixes.showFiles'), commit })} onClick={() => setOpen(!open)} data-release-fix-files={fix.files.length + fix.moreFiles}>
            {t(open ? 'specs.releaseFixes.hideFiles' : 'specs.releaseFixes.showFiles')}
          </button>
          {open && (
            <ul id={id} className="flex min-w-0 flex-col gap-1.5 pl-3 text-label-sm" data-release-fix-file-list="">
              {fix.files.map(file => (
                <li key={file.path} className="min-w-0" data-release-fix-file={file.answer}>
                  <span className="font-mono break-all"><HostLink href={file.url}>{file.path}</HostLink></span>{' '}
                  <span className="text-foreground/80">{file.line === null ? t(FILE_KEYS[file.answer], { branch: main }) : t('specs.releaseFixes.file.line', { line: formatNumber(file.line), answer: t(FILE_KEYS[file.answer], { branch: main }) })}</span>
                </li>
              ))}
              {fix.moreFiles > 0 && <li className="text-foreground/70">{t('specs.releaseFixes.moreFiles', { count: fix.moreFiles, files: formatNumber(fix.moreFiles) })}</li>}
            </ul>
          )}
        </div>
      )}
    </>
  )
}

function ItemOf({ fix, orgSlug, projectKey }: { fix: ReleaseFix; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  if (!fix.item) return null
  const { key, title, status } = fix.item
  const statusKey = (STATUS_KEYS as Readonly<Record<string, string>>)[status]
  return (
    <p className="min-w-0 text-label-sm wrap-anywhere" data-release-fix-item={key}>
      <ShellLink href={workItemPath(orgSlug, projectKey, key)} className={LINK}>{key}: {title}</ShellLink>
      {statusKey && <span className="text-foreground/70"> · {t(statusKey)}</span>}
    </p>
  )
}

function ClosedHow({ fix }: { fix: ReleaseFix }) {
  const { t } = useTranslation()
  const main = useMainBranch()(fix)
  const closed = fix.closed!
  const values = { branch: main, when: formatRelative(closed.at), name: closed.by ?? t('specs.releaseFixes.someone') }
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-label-sm" data-release-fix-outcome={closed.outcome}>
      <p className="wrap-anywhere">
        {t(OUTCOME_KEYS[closed.outcome], values)}{' '}
        {closed.commit && <HostLink href={closed.commitUrl}>{t('specs.releaseFixes.closed.commit', { commit: shortCommit(closed.commit) })}</HostLink>}
      </p>
      {closed.reason && <p dir="auto" className="whitespace-pre-wrap wrap-anywhere" data-release-fix-reason="">{closed.reason}</p>}
    </div>
  )
}

export interface ReleaseFixesViewProps {
  view: ReleaseFixes
  /** May make a work item, close and open a fix (`workItem.write`). */
  write: boolean
  /** May change the project's automations. */
  automations: boolean
  orgSlug: string
  projectKey: string
  /** An action of a row is on its way. */
  busy?: boolean
  done?: ReleaseFixDone | null
  problem?: SpecsProblem | null
  onMakeItem(fix: ReleaseFix): void
  onClose(fix: ReleaseFix): void
  onOpen(fix: ReleaseFix): void
}

export function ReleaseFixesView({ view, write, automations, orgSlug, projectKey, busy = false, done = null, problem = null, onMakeItem, onClose, onOpen }: ReleaseFixesViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const [showClosed, setShowClosed] = useKeptOpen('fixes-closed')
  const heading = useRef<HTMLHeadingElement>(null)
  const said = useRef<HTMLDivElement>(null)
  const hash = useShellHash()
  const shown = showsReleaseFixes(view)
  useEffect(() => {
    // the notice leads here
    if (!shown || hash !== `#${RELEASE_FIXES_ANCHOR}`) return
    heading.current?.scrollIntoView?.({ block: 'start' })
    heading.current?.focus({ preventScroll: true })
  }, [shown, hash])
  // the row and its buttons are gone: someone who works by keyboard goes on from what is said about it
  useEffect(() => {
    if (done && isFocusLost()) said.current?.focus()
  }, [done])
  if (!shown) return null
  const action = (key: string, fix: ReleaseFix) => t('specs.releaseFixes.actionOf', { action: t(key), commit: shortCommit(fix.commit) })
  const unwatched = [...new Set(view.branches.filter(b => !b.gone && !b.watched).map(b => b.branch))]
  return (
    <section aria-labelledby={RELEASE_FIXES_ANCHOR} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`} data-release-fixes={view.open.length}>
      <div className="flex min-w-0 items-start gap-3">
        <GitPullRequestArrow aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-col gap-1">
          <h3 ref={heading} id={RELEASE_FIXES_ANCHOR} tabIndex={-1} className="scroll-mt-4 text-label-lg font-semibold outline-none">{t('specs.releaseFixes.title')}</h3>
          <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.releaseFixes.intro')}</p>
        </div>
      </div>
      {(unwatched.length > 0 || !view.watched) && (
        <div className="flex min-w-0 flex-col items-start gap-1 text-label-sm" data-release-fixes-not-watched="">
          <p className="max-w-3xl wrap-anywhere">{unwatched.length > 0 ? t('specs.releaseFixes.notWatched', { count: unwatched.length, branches: unwatched.join(', ') }) : t('specs.releaseFixes.noneWatched')}</p>
          {automations && <ShellLink href={automationsPath(orgSlug, projectKey)} className={LINK}>{t('specs.releaseFixes.openAutomations')}</ShellLink>}
        </div>
      )}
      <div ref={said} tabIndex={-1} role="status" data-press-result="" className="-mx-2 -my-1 flex min-w-0 flex-col items-start gap-1 rounded-md px-2 py-1 text-label-sm outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-accent" data-release-fix-done={done?.kind}>
        {done && (
          <p className="wrap-anywhere">
            {t(DONE_KEYS[done.kind], { commit: shortCommit(done.commit) })}{' '}
            {done.kind === 'item' && done.item && <ShellLink href={workItemPath(orgSlug, projectKey, done.item)} className={LINK}>{t('specs.releaseFixes.openItem', { key: done.item })}</ShellLink>}
          </p>
        )}
      </div>
      <SpecsProblemNotice problem={problem} />
      {view.open.length === 0 && view.watched && <p className="text-label-sm text-foreground/70" data-release-fixes-none="">{t('specs.releaseFixes.none')}</p>}
      {view.open.length > 0 && (
        <ul className={SPECS_LIST}>
          {view.open.map(fix => (
            <li key={fix.id} className="flex min-w-0 flex-col gap-2 p-3" data-release-fix={fix.id}>
              <FixFacts fix={fix}><ItemOf fix={fix} orgSlug={orgSlug} projectKey={projectKey} /></FixFacts>
              {write && (
                <div className="flex flex-wrap gap-2">
                  {!fix.item && <SecondaryButton className={BUTTON} aria-label={action('specs.releaseFixes.makeItem', fix)} aria-disabled={busy} onClick={() => onMakeItem(fix)} data-release-fix-make-item="">{t('specs.releaseFixes.makeItem')}</SecondaryButton>}
                  <SecondaryButton className={BUTTON} aria-label={action('specs.releaseFixes.close.action', fix)} aria-disabled={busy} onClick={() => onClose(fix)} data-release-fix-close="">{t('specs.releaseFixes.close.action')}</SecondaryButton>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {view.closed.length > 0 && (
        <div className="flex min-w-0 flex-col gap-2">
          <SecondaryButton className={`${BUTTON} self-start`} aria-expanded={showClosed} aria-controls={showClosed ? id : undefined} onClick={() => setShowClosed(!showClosed)} data-release-fixes-show-closed={view.closed.length}>
            {t(showClosed ? 'specs.releaseFixes.closed.hide' : 'specs.releaseFixes.closed.show')}
          </SecondaryButton>
          {showClosed && (
            <ul id={id} className={SPECS_LIST}>
              {view.closed.map(fix => (
                <li key={fix.id} className="flex min-w-0 flex-col gap-2 p-3" data-release-fix-closed={fix.id}>
                  <FixFacts fix={fix}>
                    <ClosedHow fix={fix} />
                    <ItemOf fix={fix} orgSlug={orgSlug} projectKey={projectKey} />
                  </FixFacts>
                  {write && fix.closed?.outcome === 'not_needed' && <SecondaryButton className={`${BUTTON} self-start`} aria-label={action('specs.releaseFixes.open', fix)} aria-disabled={busy} onClick={() => onOpen(fix)} data-release-fix-open="">{t('specs.releaseFixes.open')}</SecondaryButton>}
                </li>
              ))}
            </ul>
          )}
          {showClosed && view.closed.length >= RELEASE_FIX_LIMITS.closed && <p className="text-label-sm text-foreground/70" data-release-fixes-newest="">{t('common.newestOnly', { max: formatNumber(view.closed.length) })}</p>}
        </div>
      )}
    </section>
  )
}

/** Why the default branch does not need a fix: required, and kept beside it. */
export function NotNeededDialog({ fix, call, onClose, onDone }: { fix: ReleaseFix; call(reason: string): Promise<ReleaseFixes>; onClose(problem: SpecsProblem | null): void; onDone(view: ReleaseFixes): void }) {
  const { t } = useTranslation()
  const id = useId()
  const main = useMainBranch()(fix)
  const field = useRef<HTMLTextAreaElement>(null)
  const sending = useRef(false)
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const [state, setState] = useState<{ busy: boolean; problem: SpecsProblem | null }>({ busy: false, problem: null })
  const text = reason.trim()
  const fault = text === '' ? 'specs.releaseFixes.close.reasonRequired' : text.length > RELEASE_FIX_LIMITS.reasonChars ? 'specs.releaseFixes.close.reasonTooLong' : null
  const shownFault = fault && (touched || text !== '') ? fault : null
  const submit = async (_event: FormEvent) => {
    setTouched(true)
    if (fault) return field.current?.focus()
    if (sending.current) return
    sending.current = true
    setState({ busy: true, problem: null })
    try {
      onDone(await call(text))
    } catch (error) {
      setState({ busy: false, problem: releaseFixProblem(error) })
    } finally {
      sending.current = false
    }
  }
  return (
    <SettingsDialog
      name="release-fix-close"
      title={t('specs.releaseFixes.close.title', { branch: main })}
      description={<p>{t('specs.releaseFixes.close.intro')}</p>}
      busy={state.busy}
      onClose={() => onClose(state.problem)}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={() => onClose(state.problem)} disabled={state.busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={state.busy || state.problem?.gone} data-release-fix-close-submit="">{t(state.busy ? 'specs.releaseFixes.close.busy' : 'specs.releaseFixes.close.submit')}</PrimaryButton>
        </>
      }
    >
      <p className="min-w-0 text-label-sm wrap-anywhere">
        {t('specs.releaseFixes.name', { commit: shortCommit(fix.commit), branch: fix.branch })} <span className="font-mono text-foreground/70">({fix.repository})</span>
      </p>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={id} className="text-label-sm font-medium">{t('specs.releaseFixes.close.reason')}</label>
        <textarea ref={field} id={id} rows={3} dir="auto" value={reason} disabled={state.busy} aria-invalid={shownFault ? true : undefined} aria-describedby={shownFault ? `${id}-fault` : `${id}-hint`} onChange={event => setReason(event.target.value)} className={`${SPECS_FIELD} h-auto py-2`} data-release-fix-reason-field="" />
        {shownFault
          ? <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">{t(shownFault, { max: formatNumber(RELEASE_FIX_LIMITS.reasonChars) })}</p>
          : <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.releaseFixes.close.reasonHint')}</p>}
      </div>
      <SpecsProblemNotice problem={state.problem} />
    </SettingsDialog>
  )
}

export interface ReleaseFixesSectionProps {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  write: boolean
  automations: boolean
  client: Pick<SpecsClient, 'call'>
}

export function ReleaseFixesSection({ orgId, orgSlug, projectId, projectKey, write, automations, client }: ReleaseFixesSectionProps) {
  const { t } = useTranslation()
  const [view, setView] = useState<ReleaseFixes | null>(null)
  const [closing, setClosing] = useState<ReleaseFix | null>(null)
  const [done, setDone] = useState<ReleaseFixDone | null>(null)
  const [failed, setFailed] = useState<SpecsProblem | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const round = useRef(0)
  const running = useRef(false)

  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.releaseFixes.list', { params: { orgId, projectId } })
      if (mine !== round.current) return
      setView(answer)
      setFailed(null)
    } catch (error) {
      // a list that is shown stays; without one the section says why
      if (mine === round.current) setFailed(specsProblem(error))
    }
  }, [client, orgId, projectId])
  useEffect(() => void load(), [load])
  useProjectEventsOf(orgId, projectId, () => true, () => void load())

  /** An action's answer is newer than a list still on its way. */
  const show = (answer: ReleaseFixes, said: ReleaseFixDone) => {
    round.current++
    setView(answer)
    setDone(said)
    setProblem(null)
    setClosing(null)
  }
  const act = async (call: () => Promise<ReleaseFixes>, said: (answer: ReleaseFixes) => ReleaseFixDone) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const answer = await call()
      show(answer, said(answer))
    } catch (error) {
      const why = releaseFixProblem(error)
      setDone(null)
      setProblem(why)
      if (why.gone) void load()
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  if (!view) {
    return failed && !failed.silent ? (
      <section aria-labelledby={RELEASE_FIXES_ANCHOR} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`} data-release-fixes="error">
        <h3 id={RELEASE_FIXES_ANCHOR} className="text-label-lg font-semibold">{t('specs.releaseFixes.title')}</h3>
        <SpecsProblemNotice problem={failed} onRetry={() => void load()} />
      </section>
    ) : failed ? null : <div data-answer-waits="" />
  }
  const params = (fix: ReleaseFix) => ({ orgId, projectId, fixId: fix.id })
  return (
    <>
      <ReleaseFixesView
        view={view}
        write={write}
        automations={automations}
        orgSlug={orgSlug}
        projectKey={projectKey}
        busy={busy}
        done={done}
        problem={problem}
        onMakeItem={fix =>
          void act(
            () => client.call('specs.releaseFixes.makeItem', { params: params(fix) }),
            answer => ({ kind: 'item', commit: fix.commit, item: [...answer.open, ...answer.closed].find(f => f.id === fix.id)?.item?.key ?? null }),
          )
        }
        onClose={setClosing}
        onOpen={fix => void act(() => client.call('specs.releaseFixes.open', { params: params(fix) }), () => ({ kind: 'opened', commit: fix.commit }))}
      />
      {closing && (
        <NotNeededDialog
          fix={closing}
          call={reason => client.call('specs.releaseFixes.close', { params: params(closing), body: { reason } })}
          onClose={said => {
            setClosing(null)
            if (said?.gone) void load()
          }}
          onDone={answer => show(answer, { kind: 'closed', commit: closing.commit })}
        />
      )}
    </>
  )
}
