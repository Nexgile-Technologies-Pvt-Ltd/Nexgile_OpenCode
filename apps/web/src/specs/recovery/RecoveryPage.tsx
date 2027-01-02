/**
 * A project's long recovery runs, `/o/:orgSlug/specs/:projectKey/recovery` (RPO-7.3): the run that goes on or was the last,
 * or the one that the address names (`?run=`), and a way to plan the next. The page is under the Design tab, beside the
 * code coverage it starts from (docs/specs/recovery-runs.md). WHL-6: with `specs.full_depth` it is the one place where the whole
 * product is written down, under Requirements: it begins with the form of the start (`?plan=new` opens it again after a run).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Layers, ListChecks, Play, Plus } from 'lucide-react'
import type { RecoveryRunList, RecoveryStartAnswer, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useFlag, useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch, useWayFromHere } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { designTextPath, recoveryPath, requirementsPath } from '../paths'
import { CheckDialog, PlanDialog } from './dialogs'
import { areasOf, isCheckRun, isOver, namesLostRun, openedRun, readRecoveryQuery, recoveryProblem, recoverySearch, usd, withoutPrice, type RecoveryProblem, type RecoveryQuery } from './model'
import { Boxed, RunBadge, useRunName } from './parts'
import { asksForTree } from './product-tree'
import { rulesChecked } from './rules-model'
import { isBeingWritten } from './run-work'
import { RunView } from './RunView'
import { START_SAYS, START_TITLE } from './start-words'
import { chosenInForm } from './start-model'
import { StartedByOther, StartForm, StartReader, useGoOnWords, type RunOfOther } from './StartForm'
import { runWords } from './tree-words'

export function Runs({ runs, hrefOf }: { runs: RecoveryRunList['items']; hrefOf(id: string): string }) {
  const { t } = useTranslation()
  const runName = useRunName()
  const costOf = (r: RecoveryRunList['items'][number]) => (withoutPrice(r) ? t('specs.agent.price.costNotKnown') : usd(r.spentUsd))
  if (runs.length === 0) return null
  return (
    <section aria-labelledby="recovery-runs-title" className={`${SPECS_PANEL} min-w-0`} data-recovery-runs={runs.length}>
      <h2 id="recovery-runs-title" className="px-4 py-3 text-xl font-semibold tracking-tight">{t('specs.recovery.runs.title')}</h2>
      <ul className="flex min-w-0 flex-col divide-y divide-border border-t border-border">
        {runs.map((r) => (
          <li key={r.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-label-sm">
            <ShellLink href={hrefOf(r.id)} className="inline-flex min-h-11 items-center font-medium underline underline-offset-2 hover:text-accent" data-recovery-run-link={r.id}>{runName(r)}</ShellLink>
            <RunBadge run={r} />
            <span className="text-foreground/70">
              {isCheckRun(r)
                ? t('specs.recovery.runs.rules', { count: r.rules?.all ?? 0, done: formatNumber(r.rules ? rulesChecked(r.rules) : 0), rules: formatNumber(r.rules?.all ?? 0), cost: costOf(r) })
                : runWords(t, r.way)('specs.recovery.runs.areas', { count: areasOf(r), done: formatNumber(r.areas.done), areas: formatNumber(areasOf(r)), cost: costOf(r) })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Recovery({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const who = useWhoCan()
  const { session } = useSession()
  const search = useShellSearch()
  const query = useMemo(() => readRecoveryQuery(search), [search])
  const [data, setData] = useState<RecoveryRunList | null>(null)
  // WHL-6: what is there for a run, and who may start one
  const [known, setKnown] = useState<{ answer: RecoveryStartAnswer | null; problem: RecoveryProblem | null } | null>(null)
  const [problem, setProblem] = useState<RecoveryProblem | null>(null)
  const [planning, setPlanning] = useState<'write' | 'check' | null>(null)
  const checksOn = useFlag('specs.rule_verdicts', org.orgId)
  const treeOn = useSetFlag('specs.full_depth', org.orgId)
  const [seq, setSeq] = useState(0)
  const round = useRef(0)

  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.recovery.list', { params: { orgId: org.orgId, projectId: project.id } })
      // both at once, or the page would change its words after a moment; a run that ended is there without it
      const asked = treeOn && answer.enabled && answer.items.every(isOver) ? client.call('specs.recovery.known', { params: { orgId: org.orgId, projectId: project.id } }) : null
      const fresh = asked && (await asked.then((it) => ({ answer: it, problem: null }), (error: unknown) => ({ answer: null, problem: recoveryProblem(error) })))
      if (mine !== round.current) return
      setData(answer)
      setKnown(fresh)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(recoveryProblem(error))
    }
  }, [client, org.orgId, project.id, treeOn])
  useEffect(() => {
    void read()
    return () => {
      // an answer after the page is left is nobody's
      round.current += 1
    }
  }, [read])
  const readAgain = useCallback(() => void read(), [read])
  useProjectEvents(org.orgId, project.id, () => {
    readAgain()
    setSeq((n) => n + 1)
  })

  const path = recoveryPath(org.slug, project.key)
  const onQuery = useCallback((next: Partial<RecoveryQuery>) => navigateShell(`${path}${recoverySearch({ ...readRecoveryQuery(window.location.search), ...next }, window.location.search)}`, { replace: true }), [path])
  const runs = data?.items ?? []
  // of a run that a person stopped before anything was approved there is nothing to read: the next one begins at the form
  const shown = query.run ?? openedRun(treeOn ? runs.filter((r) => r.state !== 'stopped' || r.startedAt !== null) : runs)
  const goesOn = runs.some((r) => !isOver(r))
  const mayPlan = data !== null && data.enabled && data.mayPlan && !goesOn
  const others = runs.filter((r) => r.id !== shown)
  const { start = null, starters = [] } = known?.answer ?? {}
  const goOn = useGoOnWords(start?.last ?? null)
  // WHL-6: the form stands on the page, for a product that no run wrote yet and for whoever goes on after one
  const begins = treeOn && data !== null && data.enabled && !goesOn && (!shown || query.plan === 'new')
  // the words for a product that nobody built yet
  const isNew = runs.some((r) => r.id === shown && r.isNew === true)
  // OLD-3: the rules of pages that no run wrote can be checked beside the code too, so the page that starts the first run offers it
  const mayCheck = checksOn && !isNew && (!begins || (!shown && start !== null && start.hasPages && start.repositories.length > 0))
  // somebody else may start a run while the form stands here, also in the moment of one's own press
  const [other, setOther] = useState<RunOfOther | null>(null)
  const own = useRef<string | null>(null)
  const form = useRef<typeof start>(null)
  const userId = session?.user.id ?? null
  const going = runs.find((r) => !isOver(r))?.id ?? null
  useEffect(() => {
    if (form.current && going && userId && going !== own.current) setOther({ runId: going, ...chosenInForm({ userId, projectId: project.id }, form.current, project.name) })
    form.current = begins ? start : null
  }, [begins, start, going, userId, project.id, project.name])
  const planned = (run: { id: string }) => {
    own.current = run.id
    setOther(null)
    setPlanning(null)
    leadOn(`${path}${recoverySearch({ run: run.id })}`)
    readAgain()
  }
  const Dialog = planning === 'check' ? CheckDialog : PlanDialog
  const params = { orgId: org.orgId, projectId: project.id }
  // WHL-2: a page that asks one question begins with it
  const asksTree = !begins && treeOn && runs.some((r) => r.id === shown && asksForTree(r))
  // WHL-4: while it writes the page is about that
  const isWriting = !begins && treeOn && !asksTree && runs.some((r) => r.id === shown && isBeingWritten(r))

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current={treeOn ? 'specs' : 'design'} agentWaits title={isWriting ? t('specs.recovery.work.title', { project: project.name }) : t(treeOn ? START_TITLE : 'specs.menu.tool.recovery')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={treeOn ? requirementsPath(org.slug, project.key) : designTextPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t(treeOn ? 'specs.wholeProduct.back' : 'specs.recovery.back')}</ShellLink>
      </nav>
      {!asksTree && !isWriting && <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <p className="max-w-3xl min-w-0 flex-1 basis-72 text-label-sm text-muted-foreground" data-recovery-intro="">{begins && goOn ? goOn.says : t(treeOn ? START_SAYS : 'specs.recovery.intro')}</p>
        {mayPlan && (!begins || mayCheck) && (
          <div className="flex min-w-0 flex-wrap gap-2">
            {mayCheck && <SecondaryButton className="gap-2" onClick={() => setPlanning('check')} data-recovery-check=""><ListChecks aria-hidden="true" className="size-4 shrink-0" />{t('specs.recovery.check.button')}</SecondaryButton>}
            {begins ? null : treeOn
              ? known !== null && <SecondaryButton className="gap-2" onClick={() => navigateShell(`${path}${recoverySearch({ plan: 'new' })}`)} data-recovery-go-on=""><Play aria-hidden="true" className="size-4 shrink-0" />{goOn?.label ?? t('specs.wholeProduct.again.start')}</SecondaryButton>
              : runs.length > 0 && <SecondaryButton className="gap-2" onClick={() => setPlanning('write')} data-recovery-plan=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.recovery.plan.another')}</SecondaryButton>}
          </div>
        )}
      </div>}
      {!data && !problem && <SkeletonRows rows={4} label={t('specs.recovery.loading')} />}
      {problem && <SpecsProblemNotice problem={problem} onRetry={readAgain} />}
      {data && namesLostRun(search) && <Notice tone="info">{t('specs.recovery.errors.gone')}</Notice>}
      {data && !data.enabled && !shown && <Boxed data-recovery-off="">{t('specs.recovery.off')}</Boxed>}
      {begins && <SpecsProblemNotice problem={known?.problem ?? null} onRetry={readAgain} />}
      {begins && known?.answer && session && (start
        ? <StartForm client={client} params={params} userId={session.user.id} place={{ orgSlug: org.slug, project }} start={start} may={data} onStale={readAgain} onStarted={planned} onCancel={shown ? () => navigateShell(`${path}${recoverySearch({ run: query.run })}`) : null} />
        : <StartReader starters={starters} />)}
      {data && !shown && data.enabled && !treeOn && (
        <ProjectEmpty icon={Layers} data-recovery-none="">
          <p className="max-w-xl text-label-sm text-muted-foreground">{who(mayPlan ? 'specs.recovery.empty' : 'specs.recovery.emptyReader')}</p>
          {mayPlan && <PrimaryButton className="gap-2" onClick={() => setPlanning('write')} data-recovery-plan=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.recovery.plan.first')}</PrimaryButton>}
        </ProjectEmpty>
      )}
      {data && !begins && session && other?.runId === shown && runs.filter((r) => r.id === shown && !isOver(r)).map((r) => <StartedByOther key={r.id} run={r} other={other} userId={session.user.id} maySetBudget={data.maySetBudget} />)}
      {data && shown && !begins && session && <RunView key={shown} org={org} project={project} client={client} runId={shown} userId={session.user.id} seq={seq} query={query} onQuery={onQuery} onChanged={readAgain} />}
      {data && <Runs runs={begins ? runs : others} hrefOf={(run) => `${path}${recoverySearch({ run })}`} />}
      {data && planning && <Dialog client={client} params={params} may={data} onClose={() => setPlanning(null)} onStale={readAgain} onPlanned={planned} />}
    </ProjectFrame>
  )
}

export default function RecoveryPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Recovery key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
