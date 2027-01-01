/**
 * RUL-9: one comparison of old specs: where it stands and what it costs, its files by verdict, what they say otherwise
 * than today's documents (each an open point), and what only they say. The page reads it again while the agent works.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CodeXml, FileText, GitCompare } from 'lucide-react'
import { OLD_SPEC_LIMITS, OLD_SPEC_VERDICTS, type OldSpecDifferenceState, type OldSpecFile, type OldSpecPlan, type SpecProjectDetail } from '@nexgile/platform-client'
import { useKeptMost } from '../../shell/kept-place'
import { unlessGone } from '../specs-errors'
import { DeleteForGood } from '../components/DeleteForGood'
import { insideOldSpecs } from '../inside'
import { formatDate, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, wayFromHere, useShellSearch } from '../../shell/router'
import { JobTrouble } from '../agent/JobTrouble'
import { useWithoutPrice, WithoutPrice } from '../agent/without-price'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { SpecsSubNav } from '../components/SpecsSubNav'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { knowledgeFilePath, oldSpecsPath, oldSpecsPlanPath } from '../paths'
import { usd } from '../recovery/model'
import { Differences } from './Differences'
import { Findings } from './Findings'
import { KindBars, type DifferencesHref } from './KindBars'
import { CODE_KEYS, CODE_STATES, costWords, doneOf, errorWords, filesOf, filesShown, LEFT_OUT_KEYS, leftWords, oldSpecsProblem, oldSpecsSearch, planWords, readOldSpecsQuery, VERDICT_KEYS, type OldSpecsProblem, type OldSpecsQuery } from './model'
import { LINK, Plain, PlanBadge, VerdictBadge, type Place } from './parts'
import { StartDialog } from './StartDialog'
import { useDifferences } from './useDifferences'

const AT_WORK_MS = 5_000
const FILES_AT_ONCE = 50

export interface FileActions {
  busy: boolean
  onReplaced(file: OldSpecFile): void
}

/** A link of the page's filters: the address holds them, so that Back and a reload show the same. */
function Chip({ href, current, children, ...data }: { href: string; current: boolean; children: string; [data: `data-${string}`]: string | undefined }) {
  return (
    <ShellLink href={href} aria-current={current ? 'true' : undefined} className={`inline-flex min-h-9 max-w-full items-center rounded-full border px-3 py-1 text-label-sm wrap-anywhere ${current ? 'border-accent bg-accent-tint font-medium' : 'border-border hover:border-foreground/40'}`} {...data}>
      {children}
    </ShellLink>
  )
}

export function FileRow({ file: f, at, hrefOf, busy, onReplaced }: { file: OldSpecFile; at: Place; hrefOf(query: Partial<OldSpecsQuery>): string } & FileActions) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const error = f.error === null || f.verdict !== 'failed' ? null : errorWords(f.error)
  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-4 py-3 text-label-sm" data-old-specs-file={f.file.id} data-old-specs-verdict={f.verdict}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <ShellLink href={knowledgeFilePath(at.orgSlug, at.projectKey, f.file.id)} className={`${LINK} font-medium wrap-anywhere`}><bdi>{f.file.name}</bdi></ShellLink>
        <VerdictBadge verdict={f.verdict} />
        {f.replaced && <Plain>{t('specs.knowledge.state.replaced')}</Plain>}
      </div>
      {(f.differs > 0 || f.onlyOld > 0) && (
        <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
          {f.differs > 0 && <ShellLink href={hrefOf({ show: 'differs', file: f.id })} className={LINK} data-old-specs-file-differs={f.differs}>{t('specs.oldSpecs.file.differs', n(f.differs))}</ShellLink>}
          {f.onlyOld > 0 && <ShellLink href={hrefOf({ show: 'only_old', file: f.id })} className={LINK} data-old-specs-file-only={f.onlyOld}>{t('specs.oldSpecs.file.onlyOld', n(f.onlyOld))}</ShellLink>}
        </p>
      )}
      {Math.max(f.differs, f.onlyOld) >= OLD_SPEC_LIMITS.findingsPerFile && <p className="min-w-0 text-foreground/70" data-old-specs-file-limit="">{t('specs.oldSpecs.file.atLimit', { number: formatNumber(OLD_SPEC_LIMITS.findingsPerFile, { locale }) })}</p>}
      {f.verdict === 'copy' && <p className="min-w-0 wrap-anywhere text-foreground/70">{f.copyOf ? <>{t('specs.oldSpecs.file.copyOf')} <bdi>{f.copyOf.name}</bdi></> : t('specs.oldSpecs.file.copyOfHidden')}</p>}
      {f.leftOut && <p className="min-w-0 text-foreground/70">{t(LEFT_OUT_KEYS[f.leftOut])}</p>}
      {f.comparing && <p className="min-w-0 text-foreground/70" data-old-specs-comparing="">{t('specs.oldSpecs.file.comparing')}</p>}
      {f.part !== null && <p className="min-w-0 text-foreground/70">{t('specs.oldSpecs.file.part', { percent: f.part })}</p>}
      {error && <p className="min-w-0 wrap-anywhere">{t(error.key, error.values)}</p>}
      {f.unproven > 0 && <p className="min-w-0 text-foreground/70">{t('specs.oldSpecs.file.unproven', n(f.unproven))}</p>}
      {f.mayMark && !f.replaced && f.comparedAt !== null && (
        <SecondaryButton className="self-start" disabled={busy} onClick={() => onReplaced(f)} aria-label={t('specs.oldSpecs.file.replacedOf', { name: f.file.name })} data-old-specs-replace="">{t('specs.oldSpecs.file.replaced')}</SecondaryButton>
      )}
    </li>
  )
}

function Files({ plan, at, query, hrefOf, ...actions }: { plan: OldSpecPlan; at: Place; query: OldSpecsQuery; hrefOf(query: Partial<OldSpecsQuery>): string } & FileActions) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [shown, setShown] = useKeptMost('old-specs-files', FILES_AT_ONCE)
  const files = useMemo(() => filesShown(plan.files, query.verdict), [plan.files, query.verdict])
  const number = (count: number) => formatNumber(count, { locale })
  const all = filesOf(plan)
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ul role="list" className="flex min-w-0 flex-wrap gap-2" aria-label={t('specs.oldSpecs.verdict.label')} data-old-specs-counts={all}>
        <li className="max-w-full"><Chip href={hrefOf({ show: 'files' })} current={query.verdict === null} data-old-specs-count={`all ${all}`}>{t('specs.oldSpecs.verdict.count', { verdict: t('specs.oldSpecs.verdict.all'), number: number(all) })}</Chip></li>
        {OLD_SPEC_VERDICTS.filter((v) => plan.counts[v] > 0 || v === query.verdict).map((v) => (
          <li key={v} className="max-w-full"><Chip href={hrefOf({ show: 'files', verdict: v })} current={query.verdict === v} data-old-specs-count={`${v} ${plan.counts[v]}`}>{t('specs.oldSpecs.verdict.count', { verdict: t(VERDICT_KEYS[v]), number: number(plan.counts[v]) })}</Chip></li>
        ))}
      </ul>
      {files.length === 0 ? (
        <p className="text-label-sm text-foreground/70">{t('specs.oldSpecs.file.none')}</p>
      ) : (
        <ul role="list" className={`${SPECS_PANEL} min-w-0 divide-y divide-border`} aria-label={t('specs.oldSpecs.show.files')}>
          {files.slice(0, shown).map((f) => <FileRow key={f.id} file={f} at={at} hrefOf={hrefOf} {...actions} />)}
        </ul>
      )}
      {files.length > shown && <SecondaryButton className="self-start" onClick={() => setShown(shown + FILES_AT_ONCE)} data-old-specs-more-files="">{t('specs.oldSpecs.more')}</SecondaryButton>}
    </div>
  )
}

/** Where the comparison stands, what it cost, and what is left. */
export function PlanSummary({ projectId, plan, busy, onStart, onStop, onDelete }: { projectId: string; plan: OldSpecPlan; busy: boolean; onStart(): void; onStop(): void; onDelete(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const { estimate, allowed } = plan
  const all = filesOf(plan)
  const done = doneOf(plan)
  const isUnpriced = useWithoutPrice(projectId)
  // the agent read files, and nobody says what that cost
  const isUnknown = plan.spentUsd === 0 && plan.runs > 0 && (isUnpriced || done > 0)
  return (
    <section className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} aria-label={t('specs.oldSpecs.now.label')}>
      <div className="flex min-w-0 flex-col gap-1.5" role="status">
        {planWords(plan).map((w) => <p key={w.key} className="min-w-0 text-label wrap-anywhere">{t(w.key, w.values)}</p>)}
        {plan.state === 'paused' && plan.error !== null && <JobTrouble projectId={projectId} errorCode={plan.error} at={plan.startedAt} />}
        {plan.state !== 'draft' && <p className="text-label-sm" data-old-specs-done={`${done}/${all}`}>{t('specs.oldSpecs.now.files', { done: formatNumber(done, { locale }), ...n(all) })}</p>}
        {plan.rules && plan.rules.looked + plan.rules.failed > 0 && (
          <p className="text-label-sm" data-old-specs-rules={`${plan.rules.looked}/${plan.rules.all}`}>
            {t('specs.oldSpecs.now.rules', { looked: formatNumber(plan.rules.looked, { locale }), ...n(plan.rules.all) })}
            {plan.rules.failed > 0 && <> {t('specs.oldSpecs.now.rulesFailed', n(plan.rules.failed))}</>}
          </p>
        )}
        {plan.newFiles > 0 && plan.state !== 'draft' && <p className="text-label-sm" data-old-specs-new={plan.newFiles}>{t('specs.oldSpecs.now.newFiles', n(plan.newFiles))}</p>}
        {plan.withoutPoint > 0 && <p className="text-label-sm" data-old-specs-no-point={plan.withoutPoint}>{t('specs.oldSpecs.now.withoutPoint', n(plan.withoutPoint))}</p>}
        {plan.tooMany > 0 && <p className="text-label-sm">{t('specs.oldSpecs.now.tooMany', n(plan.tooMany))}</p>}
        {estimate && (
          <p className="max-w-3xl text-label-sm" data-old-specs-estimate={`${estimate.files} ${estimate.runs}`}>
            {leftWords(estimate, (count) => formatNumber(count, { locale })).map((w) => t(w.key, w.values)).join(' ')} {isUnpriced ? <WithoutPrice of="cost" /> : <>{t('specs.oldSpecs.now.cost', { ...n(estimate.runs), low: usd(estimate.lowUsd), high: usd(estimate.highUsd) })} {costWords(plan).map((key) => t(key)).join(' ')}</>}
          </p>
        )}
        {plan.budgetUsd !== null && <p className="text-label-sm text-foreground/70" data-old-specs-spent={isUnknown ? 'unknown' : plan.spentUsd}>{isUnknown ? t('specs.oldSpecs.now.spentUnknown', n(plan.runs)) : t('specs.oldSpecs.now.spent', { spent: usd(plan.spentUsd), budget: usd(plan.budgetUsd), ...n(plan.runs) })}</p>}
        <p className="text-label-sm text-foreground/70">
          {plan.createdBy?.name ? t('specs.oldSpecs.now.madeBy', { name: plan.createdBy.name, date: formatDate(plan.createdAt, { locale }) }) : t('specs.oldSpecs.now.madeOn', { date: formatDate(plan.createdAt, { locale }) })}
        </p>
      </div>
      {allowed.length > 0 && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {allowed.includes('start') && <PrimaryButton disabled={busy} onClick={onStart} data-old-specs-start="">{t(plan.state === 'draft' ? 'specs.oldSpecs.start.button' : 'specs.oldSpecs.start.continue')}</PrimaryButton>}
          {allowed.includes('stop') && <SecondaryButton disabled={busy} onClick={onStop} data-old-specs-stop="">{t('specs.oldSpecs.stop')}</SecondaryButton>}
          {allowed.includes('delete') && <SecondaryButton disabled={busy} onClick={onDelete} data-old-specs-delete="">{t('specs.oldSpecs.delete.button')}</SecondaryButton>}
        </div>
      )}
    </section>
  )
}

const SHOW_ICONS = { files: FileText, differs: GitCompare, only_old: CodeXml } as const

export function PlanView({ org, project, client, planId }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; planId: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const at = { orgSlug: org.slug, projectKey: project.key }
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id, planId }), [org.orgId, project.id, planId])
  const search = useShellSearch()
  const query = useMemo(() => readOldSpecsQuery(search), [search])
  const [plan, setPlan] = useState<OldSpecPlan | null>(null)
  const [unread, setUnread] = useState<OldSpecsProblem | null>(null)
  const [refused, setRefused] = useState<OldSpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState<'start' | 'delete' | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const round = useRef(0)
  /** Somebody deleted the plan: nothing asks for it any more. */
  const isGone = useRef(false)
  // while this person deletes it, the project's event about that would have the page read what is gone
  const deleting = useRef(false)

  const read = useCallback(async () => {
    if (deleting.current) return
    const mine = ++round.current
    try {
      const answer = await client.call('specs.oldSpecs.get', { params })
      if (mine !== round.current) return
      isGone.current = false
      setPlan(answer)
      setUnread(null)
    } catch (error) {
      if (mine !== round.current) return
      const problem = oldSpecsProblem(error)
      setUnread(problem)
      // somebody deleted it: what the page has is nothing to act on any more
      isGone.current = problem.stale === true
      if (problem.stale) setPlan(null)
    }
  }, [client, params])
  useEffect(() => {
    void read()
    return () => {
      // an answer after the page is left is nobody's
      round.current += 1
    }
  }, [read])
  const readAgain = useCallback(() => void read(), [read])
  // OLD-4: somebody can decide about a difference, or a rule can get other words, and the plan's own numbers stay
  const [seq, setSeq] = useState(0)
  const onEvent = useCallback(() => {
    // what is deleted does not come back, whatever else happens in the project
    if (isGone.current) return
    setSeq((now) => now + 1)
    readAgain()
  }, [readAgain])
  useProjectEvents(org.orgId, project.id, onEvent)
  const atWork = plan?.state === 'running'
  useEffect(() => {
    if (!atWork) return
    const timer = setInterval(readAgain, AT_WORK_MS)
    return () => clearInterval(timer)
  }, [atWork, readAgain])

  /** The plan as an answer has it: a read that started before is older than it. */
  const take = (next: OldSpecPlan) => {
    round.current += 1
    setPlan(next)
  }
  /** One press at a time. */
  async function press(send: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setRefused(null)
    setSaid(null)
    try {
      await send()
    } catch (error) {
      const problem = oldSpecsProblem(error)
      setRefused(problem)
      if (problem.stale || problem.notAllowed) void read()
    } finally {
      setBusy(false)
    }
  }
  const onStop = () => void press(async () => take(await client.call('specs.oldSpecs.stop', { params })))
  const onReplaced = (file: OldSpecFile) =>
    void press(async () => {
      await client.call('specs.knowledge.state.set', { params: { orgId: org.orgId, fileId: file.file.id }, body: { state: 'replaced' } })
      setSaid(t('specs.knowledge.state.done.replaced', { name: file.file.name }))
      await read()
    })

  // what the lists show comes from the runs: another number of them, or another state, and they are read again
  const version = plan && JSON.stringify([plan.runs, plan.counts, plan.onlyOld, plan.withoutPoint, plan.files.reduce((sum, f) => sum + f.differs, 0)])
  const state = query.state ?? 'open'
  const differences = useDifferences(client, params, { kind: query.kind, state, words: query.words, document: query.document }, { version: `${version} ${JSON.stringify(plan?.rules)} ${seq}`, isOn: plan !== null })

  // what one file says otherwise is a list of its own, with the open point of each
  const ofKinds = query.show === 'differs' && query.file === null
  // the list of a kind stands under its bars: whoever comes for it, or presses a bar, sees it
  const list = useRef<HTMLDivElement>(null)
  const isListed = ofKinds && differences.numbers !== null
  useEffect(() => {
    const at = list.current
    if (isListed && at && at.getBoundingClientRect().top > window.innerHeight / 2) at.scrollIntoView({ block: 'start' })
  }, [isListed, query.kind])

  const path = oldSpecsPlanPath(org.slug, project.key, planId)
  const hrefOf = (q: Partial<OldSpecsQuery>) => `${path}${oldSpecsSearch(q, search)}`
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  if (!plan) return unread ? <SpecsProblemNotice problem={unread} onRetry={readAgain} /> : <SkeletonRows rows={6} label={t('specs.oldSpecs.loading')} />
  const { found, otherwise, notFound, notLooked } = plan.onlyOld
  const only = { found, otherwise, not_found: notFound, not_looked: notLooked }
  const ofFile = query.file === null ? null : (plan.files.find((f) => f.id === query.file) ?? null)
  const differencesHref: DifferencesHref = (kind, s) => hrefOf({ show: 'differs', kind, state: s })
  /** The list goes on with the same words when another state of it is shown; each letter is no place to come back to. */
  const filter = {
    words: query.words,
    document: query.document,
    set: (next: Partial<Pick<OldSpecsQuery, 'words' | 'document'>>) => navigateShell(hrefOf({ show: 'differs', kind: query.kind, state, words: query.words, document: query.document, ...next }), { replace: true }),
    hrefOf: (s: OldSpecDifferenceState) => hrefOf({ show: 'differs', kind: query.kind, state: s, words: query.words }),
  }
  return (
    <div className="flex min-w-0 flex-col gap-5" data-old-specs-plan={plan.id}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={`${id}-title`} className="min-w-0 text-xl font-semibold tracking-tight wrap-anywhere"><bdi>{plan.name}</bdi></h2>
        <PlanBadge state={plan.state} />
      </div>
      {unread && <SpecsProblemNotice problem={unread} onRetry={readAgain} />}
      {refused && <SpecsProblemNotice problem={refused} />}
      <p role="status" data-press-result="" className="rounded-md bg-accent/10 px-3 py-2 text-label-sm wrap-anywhere empty:hidden" data-old-specs-said="">{said ?? ''}</p>
      <PlanSummary projectId={params.projectId} plan={plan} busy={busy} onStart={() => setDialog('start')} onStop={onStop} onDelete={() => setDialog('delete')} />
      {plan.state !== 'draft' && differences.numbers && (
        <KindBars kinds={differences.numbers.kinds} same={differences.numbers.same} kind={ofKinds ? query.kind : null} hrefOf={differencesHref} />
      )}
      <div ref={list} className="min-w-0 scroll-mt-4">
        <SpecsSubNav
          name="old-specs"
          label={t('specs.oldSpecs.show.label')}
          current={query.show}
          links={(['files', 'differs', 'only_old'] as const).map((show) => ({ id: show, label: t(show === 'files' ? 'specs.oldSpecs.show.files' : show === 'differs' ? 'specs.oldSpecs.show.differs' : 'specs.oldSpecs.show.onlyOld'), href: hrefOf({ show }), icon: SHOW_ICONS[show] }))}
        />
      </div>
      {query.show === 'files' && <Files key={query.verdict ?? ''} plan={plan} at={at} query={query} hrefOf={hrefOf} busy={busy} onReplaced={onReplaced} />}
      {ofKinds && (differences.numbers ? (
        <Differences client={client} params={params} at={at} kind={query.kind} state={state} numbers={differences.numbers} read={differences} filter={filter} hrefOf={differencesHref} mayDecide={differences.numbers.mayDecide} onChanged={readAgain} />
      ) : differences.problem ? (
        <SpecsProblemNotice problem={differences.problem} onRetry={() => void differences.load(null)} />
      ) : (
        <SkeletonRows rows={4} label={t('specs.oldSpecs.loading')} />
      ))}
      {query.show !== 'files' && !ofKinds && (
        <section className="flex min-w-0 flex-col gap-3" aria-label={t(query.show === 'differs' ? 'specs.oldSpecs.show.differs' : 'specs.oldSpecs.show.onlyOld')}>
          <p className="max-w-3xl text-label-sm text-foreground/70">{t(query.show === 'differs' ? 'specs.oldSpecs.differs.help' : 'specs.oldSpecs.onlyOld.help')}</p>
          {query.file !== null && (
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-label-sm" data-old-specs-of-file="">
              {ofFile && <span className="min-w-0 wrap-anywhere">{t('specs.oldSpecs.show.ofFile')} <bdi className="font-medium">{ofFile.file.name}</bdi></span>}
              <ShellLink href={hrefOf({ show: query.show, code: query.code })} className={LINK}>{t('specs.oldSpecs.show.allFiles')}</ShellLink>
            </p>
          )}
          {query.show === 'only_old' && (
            <ul role="list" className="flex min-w-0 flex-wrap gap-2" aria-label={t('specs.oldSpecs.code.label')}>
              <li className="max-w-full"><Chip href={hrefOf({ show: 'only_old', file: query.file })} current={query.code === null}>{t('specs.oldSpecs.code.all')}</Chip></li>
              {CODE_STATES.map((c) => (
                <li key={c} className="max-w-full"><Chip href={hrefOf({ show: 'only_old', file: query.file, code: c })} current={query.code === c} data-old-specs-code-count={`${c} ${only[c]}`}>{query.file === null ? t('specs.oldSpecs.verdict.count', { verdict: t(CODE_KEYS[c]), number: n(only[c]).number }) : t(CODE_KEYS[c])}</Chip></li>
              ))}
            </ul>
          )}
          <Findings key={`${query.show} ${query.file} ${query.code}`} client={client} params={params} query={query} at={at} version={version!} />
        </section>
      )}
      {dialog === 'start' && (
        <StartDialog
          client={client}
          params={params}
          plan={plan}
          onClose={() => setDialog(null)}
          onStale={readAgain}
          onStarted={(next) => {
            setDialog(null)
            setRefused(null)
            take(next)
          }}
        />
      )}
      {dialog === 'delete' && (
        <DeleteForGood
          name="old-specs-delete"
          row={plan}
          read={() => client.call('specs.oldSpecs.get', { params })}
          inside={insideOldSpecs}
          title={t('specs.oldSpecs.delete.title', { name: plan.name })}
          description={() => <p>{t('specs.oldSpecs.delete.text')}</p>}
          confirmLabel={t('specs.oldSpecs.delete.confirm')}
          busyLabel={t('specs.oldSpecs.delete.busy')}
          describe={oldSpecsProblem}
          remove={() => {
            deleting.current = true
            return unlessGone(client.call('specs.oldSpecs.delete', { params })).catch((error: unknown) => {
              deleting.current = false
              throw error
            })
          }}
          onDeleted={(leadOn) => leadOn(oldSpecsPath(org.slug, project.key), { isGone: true })}
          onClose={() => {
            setDialog(null)
            readAgain()
          }}
        />
      )}
    </div>
  )
}
