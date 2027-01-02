/**
 * The **Impact** tab of a spec (IMP-1 step 5): what the change touches. The sentence with the numbers, whether the report
 * is old, what it starts from, what could not be looked at, and the entries in groups, each marked by people as looked at
 * or as not affected. Everybody who reads the spec reads it; who may edit the spec has it looked at (again), adds names,
 * and marks. With `?approval=` it is the report an approval was given with, as it was that day: nothing can be changed.
 *
 * A group shows 50 entries and then 50 more at a time. **Only open ones** keeps the entries that were open when it was
 * chosen, so an entry does not go away under the hand that marks it. Not there while `specs.impact` is off.
 *
 * Between the starting points and the groups are the rules without a test (IMP-2, `ImpactHolds`), but not in the report of
 * an approval: what holds a rule is as it is now, not as it was that day. The same goes for what the spec's API contracts
 * change for their callers (IMP-4, `SpecApis`), which is there without a report too.
 */
import { useKeptMost } from '../../shell/kept-place'
import { useWhoCan } from '../components/only-read'
import { SPECS_LIST } from '../components/specs-styles'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { IMPACT_GROUPS, type ImpactGroupName, type ImpactName, type ImpactReport, type LookAtImpactBody, type SpecImpact } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useShellSearch } from '../../shell/router'
import { SpecApis } from '../api-callers/SpecApis'
import { nameOf } from '../approvals/model'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useDocumentNames } from '../hooks/useDocumentNames'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specImpactPath } from '../paths'
import { useFlag } from '../../shell/flags'
import { ImpactEntryRow, type MarkEntry } from './ImpactEntryRow'
import { ImpactHolds, type HoldRules } from './ImpactHolds'
import { AddName, HowToStart, ImpactStarts } from './ImpactStarts'
import { ImpactMissing, ImpactOldWords, ImpactSentence } from './ImpactWords'
import { approvalOf, GROUP_KEYS, impactProblem, isEmpty, isOpen, missingOf, SHOWN, type ImpactProblem } from './model'
import { useImpact } from './useImpact'

export interface ImpactPlace {
  orgId: string
  orgSlug: string
  projectKey: string
  spec: { id: string; slug: string }
}

export function ImpactTab({ client, place, mayEdit, mayMakeItems, refreshKey }: { client: SpecsClient; place: ImpactPlace; mayEdit: boolean; mayMakeItems: boolean; refreshKey: unknown }) {
  const { t } = useTranslation()
  const { orgId, spec } = place
  const approval = approvalOf(useShellSearch())
  const { state, reload, put, marked, held } = useImpact(client, orgId, spec.id, approval, refreshKey)
  const holdOn = useFlag('specs.hold_behavior', orgId)
  const testsOn = useFlag('specs.tests', orgId)
  const [problem, setProblem] = useState<ImpactProblem | null>(null)
  const [asking, setAsking] = useState(false)
  const running = useRef(false)
  const params = { orgId, specId: spec.id }

  const failed = (next: ImpactProblem) => {
    setProblem(next)
    if (next.stale) void reload(true)
  }
  async function look(body: LookAtImpactBody): Promise<boolean> {
    if (running.current) return false
    running.current = true
    setAsking(true)
    setProblem(null)
    try {
      put(await client.call('specs.impact.look', { params, body }))
      return true
    } catch (error) {
      failed(impactProblem(error))
      return false
    } finally {
      running.current = false
      setAsking(false)
    }
  }
  const mark = (reportId: string): MarkEntry => async (keys, as, reason) => {
    setProblem(null)
    try {
      marked(await client.call('specs.impact.mark', { params, body: { reportId, keys: [...keys], mark: as, ...(reason ? { reason } : {}) } }))
      return null
    } catch (error) {
      const next = impactProblem(error)
      // the button it belongs to goes with the report
      if (next.stale) failed(next)
      return next
    }
  }

  const hold = (reportId: string): HoldRules => async (rules) => {
    setProblem(null)
    try {
      const answer = await client.call('specs.impact.hold', { params, body: { reportId, rules: [...rules] } })
      held(answer)
      return { held: answer }
    } catch (error) {
      const next = impactProblem(error)
      if (next.stale) failed(next)
      // the project's right to make items was there: what is missing is the one for test cases
      return { problem: next.notAllowed && rules.some((r) => r.byHand) ? { key: 'specs.impact.errors.noTestCases' } : next }
    }
  }

  if (state.status === 'loading') return <SkeletonRows rows={6} label={t('specs.impact.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={approval && impactProblem(state.error).stale ? { key: 'specs.impact.approval.none' } : impactProblem(state.error)} onRetry={() => void reload(false)} />
  return <ImpactView impact={state.value} place={place} mayEdit={mayEdit && approval === null} asking={asking} problem={problem} onLook={look} onMark={mark} onHold={mayMakeItems && holdOn && approval === null ? hold : null} byHandOn={testsOn} apis={approval === null ? <SpecApis client={client} place={place} refreshKey={refreshKey} /> : null} />
}

export interface ImpactViewProps {
  impact: SpecImpact
  place: Pick<ImpactPlace, 'orgSlug' | 'projectKey' | 'spec'>
  mayEdit: boolean
  /** The request to look is under way. */
  asking: boolean
  problem: ImpactProblem | null
  onLook(body: LookAtImpactBody): Promise<boolean>
  onMark(reportId: string): MarkEntry
  /** Null for people who may not make work items, and while `specs.hold_behavior` is off. */
  onHold: ((reportId: string) => HoldRules) | null
  /** A rule can be held by hand (`specs.tests`). */
  byHandOn: boolean
  /** What the spec's API contracts change for their callers. */
  apis?: ReactNode
}

/** What the tab shows of an answer (unit tests render it with `react-dom/server`). */
export function ImpactView({ impact, place, mayEdit, asking, problem, onLook, onMark, onHold, byHandOn, apis = null }: ImpactViewProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const documentName = useDocumentNames()
  const { report, looking, failedAt, approval } = impact
  const busy = asking || looking !== null
  const names = report?.names ?? []
  const onNames = mayEdit ? (next: ImpactName[]) => onLook({ names: next }) : null
  const lookAgain = (key: string, body: LookAtImpactBody = {}) => mayEdit && (
    <SecondaryButton className="self-start" onClick={() => void onLook(body)} aria-disabled={busy} disabled={busy} data-impact-look={body.wake ? 'wake' : 'again'}>{t(key)}</SecondaryButton>
  )
  const someone = t('specs.approvals.someone')
  return (
    <div className="flex min-w-0 flex-col gap-5" data-impact-tab={report?.id ?? ''} aria-busy={busy}>
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.impact.intro')}</p>
      {approval && (
        <Notice tone="info">
          <span data-impact-approval={approval.id}>
            {t('specs.impact.approval.asItWas', { person: nameOf(approval.byName, someone), file: documentName(approval.phase), when: formatDateTime(approval.at) })}{' '}
            {t(approval.open === 0 ? 'specs.impact.approval.noneOpen' : 'specs.impact.approval.open', { count: approval.open })}{' '}
            <ShellLink href={specImpactPath(place.orgSlug, place.projectKey, place.spec.slug)} className="font-medium underline underline-offset-2">{t('specs.impact.approval.newest')}</ShellLink>
          </span>
        </Notice>
      )}
      <div role="status" className="empty:hidden" data-impact-looking={looking?.state ?? ''}>
        {looking && <Notice tone="info">{t(looking.state === 'waiting' ? 'specs.impact.waiting' : 'specs.impact.looking', { person: nameOf(looking.askedByName, someone) })}</Notice>}
      </div>
      {failedAt && !looking && (
        <div className="flex flex-col gap-2" data-impact-failed="">
          <Notice>{t(report ? 'specs.impact.failedKept' : 'specs.impact.failed')}</Notice>
          {lookAgain('specs.impact.again')}
        </div>
      )}
      <SpecsProblemNotice problem={problem} />
      {report === null && apis}
      {report === null && !looking && !failedAt && (
        <div className="flex min-w-0 flex-col gap-3" data-impact-none="">
          <h2 className="text-label font-semibold">{t('specs.impact.none.title')}</h2>
          <p className="max-w-3xl text-label-sm">{who(mayEdit ? 'specs.impact.none.text' : 'specs.impact.none.textReader')}</p>
          {mayEdit && <PrimaryButton className="self-start" onClick={() => void onLook({})} disabled={busy} aria-disabled={busy} data-impact-look="first">{t('specs.impact.none.action')}</PrimaryButton>}
          <HowToStart mayEdit={mayEdit} isLooked={false} />
          {onNames && <AddName names={names} busy={busy} onNames={onNames} />}
        </div>
      )}
      {report && (
        <>
          <div className="flex min-w-0 flex-col gap-2">
            {isEmpty(report) && report.starts.length === 0 ? null : <ImpactSentence report={report} className="text-label-lg font-medium" />}
            <p className="text-label-sm text-foreground/70 wrap-anywhere" data-impact-facts="">
              {t('specs.impact.lookedAt', { person: nameOf(report.askedByName, someone), when: formatDateTime(report.finishedAt) })}
              {report.repositories.map((r) => ` ${r.commit ? t('specs.impact.commit', { repository: r.fullName, commit: r.commit.slice(0, 7) }) : t('specs.impact.noCommit', { repository: r.fullName })}`)}
            </p>
            {report.old
              ? (
                  <div className="flex min-w-0 flex-col gap-2">
                    <Notice tone="info"><ImpactOldWords old={report.old} /></Notice>
                    {!looking && lookAgain('specs.impact.again')}
                  </div>
                )
              : !looking && !failedAt && lookAgain('specs.impact.again')}
          </div>
          {report.missing.length > 0 && (
            <section className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3 text-label-sm" aria-label={t('specs.impact.missing.title')}>
              <h2 className="text-label font-semibold">{t('specs.impact.missing.title')}</h2>
              <ImpactMissing missing={report.missing} />
              {missingOf(report.missing).wakes && lookAgain('specs.impact.missing.wake', { wake: true })}
            </section>
          )}
          <ImpactStarts report={report} busy={busy} onNames={onNames} />
          {apis}
          {!approval && <ImpactHolds key={`holds:${report.id}`} report={report} orgSlug={place.orgSlug} onHold={onHold ? onHold(report.id) : null} byHandOn={byHandOn} />}
          <Groups key={report.id} report={report} orgSlug={place.orgSlug} onMark={mayEdit ? onMark(report.id) : null} />
        </>
      )}
    </div>
  )
}

function Groups({ report, orgSlug, onMark }: { report: ImpactReport; orgSlug: string; onMark: MarkEntry | null }) {
  const { t } = useTranslation()
  const id = useId()
  /** The entries that were open when only these were asked for; null: all. */
  const [only, setOnly] = useState<ReadonlySet<string> | null>(null)
  const present = IMPACT_GROUPS.filter((name) => report.groups[name].total > 0)
  const openKeys = () => new Set(present.flatMap((name) => report.groups[name].entries.filter(isOpen).map((e) => e.key)))
  if (present.length === 0) return report.starts.length === 0 ? null : <p className="text-label-sm" data-impact-empty="">{t('specs.impact.empty')}</p>
  const shown = present.filter((name) => only === null || report.groups[name].entries.some((e) => only.has(e.key)))
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="flex min-w-0 flex-col gap-3">
        <p role="status" className="text-label font-semibold" data-impact-open-count={report.open}>{t(report.open === 0 ? 'specs.impact.allLookedAt' : 'specs.impact.open', { count: report.open, open: formatNumber(report.open) })}</p>
        <label className="flex w-fit items-center gap-2 text-label-sm">
          <input type="checkbox" checked={only !== null} onChange={(event) => setOnly(event.target.checked ? openKeys() : null)} data-impact-only-open="" />
          {t('specs.impact.onlyOpen')}
        </label>
        <nav aria-label={t('specs.impact.groups')}>
          <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-label-sm">
            {shown.map((name) => <li key={name}><a href={`#${id}-${name}`} className="inline-flex min-h-6 items-center rounded-sm underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={(event) => { event.preventDefault(); toHeading(`${id}-${name}`) }} data-impact-jump={name}>{t(GROUP_KEYS[name])} ({formatNumber(report.groups[name].total)})</a></li>)}
          </ul>
        </nav>
      </div>
      {only !== null && shown.length === 0 && <p className="text-label-sm" data-impact-none-open="">{t('specs.impact.noneOpen')}</p>}
      {shown.map((name) => <Group key={name} name={name} headingId={`${id}-${name}`} report={report} only={only} orgSlug={orgSlug} onMark={onMark} />)}
    </div>
  )
}

/** To a group by its heading, which takes the focus: the next Tab is in the group. */
function toHeading(id: string) {
  const heading = document.getElementById(id)
  heading?.scrollIntoView({ block: 'start' })
  heading?.focus({ preventScroll: true })
}

function Group({ name, headingId, report, only, orgSlug, onMark }: { name: ImpactGroupName; headingId: string; report: ImpactReport; only: ReadonlySet<string> | null; orgSlug: string; onMark: MarkEntry | null }) {
  const { t } = useTranslation()
  const group = report.groups[name]
  const entries = useMemo(() => (only === null ? group.entries : group.entries.filter((e) => only.has(e.key))), [group.entries, only])
  const [limit, setLimit] = useKeptMost(`impact-${name}`, SHOWN)
  const shown = entries.slice(0, limit)
  const list = useRef<HTMLUListElement>(null)
  const from = useRef<number | null>(null)
  useEffect(() => {
    // the first of those that came takes the focus, as the button may be gone
    if (from.current === null) return
    list.current?.children[from.current]?.querySelector<HTMLElement>('a, button')?.focus()
    from.current = null
  }, [limit])
  const open = shown.filter(isOpen).map((e) => e.key)
  const [bulk, setBulk] = useState<{ keys: string[]; busy: boolean } | null>(null)
  const [problem, setProblem] = useState<ImpactProblem | null>(null)
  const undo = useRef<HTMLButtonElement>(null)
  const all = useRef<HTMLButtonElement>(null)
  // each of the two buttons takes the place of the other, and the focus with it
  const focusNext = useRef<typeof undo | null>(null)
  useEffect(() => {
    if (!focusNext.current?.current) return
    focusNext.current.current.focus()
    focusNext.current = null
  })
  const listed = group.entries.length + group.hidden
  const title = t(GROUP_KEYS[name])

  async function markAll() {
    if (!onMark || bulk?.busy || open.length === 0) return
    setBulk({ keys: open, busy: true })
    setProblem(null)
    const refused = await onMark(open, 'looked_at')
    if (!refused) focusNext.current = undo
    setProblem(refused)
    setBulk(refused ? null : { keys: open, busy: false })
  }
  async function takeBack() {
    if (!onMark || !bulk || bulk.busy) return
    setBulk({ ...bulk, busy: true })
    setProblem(null)
    const refused = await onMark(bulk.keys, null)
    if (!refused) focusNext.current = all
    setProblem(refused)
    setBulk(refused ? { ...bulk, busy: false } : null)
  }
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2" data-impact-group={name} data-impact-total={group.total}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <h2 id={headingId} tabIndex={-1} className="scroll-mt-4 rounded-sm text-label font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent">
          {title} <span className="font-normal text-foreground/70 tabular-nums">({formatNumber(group.total)})</span>
        </h2>
        {onMark && (open.length > 1 || bulk?.busy) && (
          <SecondaryButton ref={all} className="h-7 !px-2 text-label-sm" onClick={() => void markAll()} aria-disabled={bulk?.busy ?? false} aria-label={t('specs.impact.mark.allLabel', { count: open.length, group: title })} data-impact-mark-all={open.length}>
            {t('specs.impact.mark.all', { count: open.length })}
          </SecondaryButton>
        )}
        {onMark && bulk && !bulk.busy && (
          <SecondaryButton ref={undo} className="h-7 !px-2 text-label-sm" onClick={() => void takeBack()} data-impact-mark-undo={bulk.keys.length}>
            {t('specs.impact.mark.undo', { count: bulk.keys.length })}
          </SecondaryButton>
        )}
      </div>
      {name === 'oddities' && <p className="text-label-sm text-foreground/70">{t('specs.oddities.impact.intro')}</p>}
      <SpecsProblemNotice problem={problem} />
      {shown.length > 0 && (
        <ul ref={list} className={SPECS_LIST}>
          {shown.map((entry) => <ImpactEntryRow key={entry.key} entry={entry} group={name} starts={report.starts} severalRepositories={report.repositories.length > 1} orgSlug={orgSlug} onMark={onMark} />)}
        </ul>
      )}
      {shown.length < entries.length && (
        <SecondaryButton
          className="self-start"
          onClick={() => {
            from.current = limit
            setLimit(limit + SHOWN)
          }}
          data-impact-more={name}
        >
          {t('specs.impact.showMore', { count: Math.min(SHOWN, entries.length - shown.length), left: formatNumber(entries.length - shown.length) })}
        </SecondaryButton>
      )}
      {group.hidden > 0 && <p className="text-label-sm text-foreground/70" data-impact-hidden={group.hidden}>{t('specs.impact.hidden', { count: group.hidden })}</p>}
      {group.total > listed && shown.length === entries.length && <p className="text-label-sm text-foreground/70" data-impact-cut={group.total - listed}>{t('specs.impact.cut', { count: group.total - listed })}</p>}
    </section>
  )
}
