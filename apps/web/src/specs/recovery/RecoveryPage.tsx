/**
 * A project's long recovery runs, `/o/:orgSlug/specs/:projectKey/recovery` (RPO-7.3): the run that goes on or was the last,
 * or the one that the address names (`?run=`), and a way to plan the next. The page is under the Design tab, beside the
 * code coverage it starts from (docs/specs/recovery-runs.md).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Layers, ListChecks, Plus } from 'lucide-react'
import type { RecoveryNewProduct, RecoveryRunList, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useFlag, useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { useMenuPlace } from '../components/project-frame-context'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { designTextPath, recoveryPath, requirementsPath } from '../paths'
import { CheckDialog, PlanDialog } from './dialogs'
import { areasOf, isCheckRun, isOver, openedRun, readRecoveryQuery, recoveryProblem, recoverySearch, usd, withoutPrice, type RecoveryProblem, type RecoveryQuery } from './model'
import { Boxed, RunBadge, useRunName } from './parts'
import { NewProductDialog } from './NewProductDialog'
import { asksForTree } from './product-tree'
import { rulesChecked } from './rules-model'
import { isBeingWritten } from './run-work'
import { RunView } from './RunView'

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
                : t('specs.recovery.runs.areas', { count: areasOf(r), done: formatNumber(r.areas.done), areas: formatNumber(areasOf(r)), cost: costOf(r) })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Recovery({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const search = useShellSearch()
  const query = useMemo(() => readRecoveryQuery(search), [search])
  const [data, setData] = useState<RecoveryRunList | null>(null)
  // WHL-7: a product without a repository: what a run would read of it
  const [product, setProduct] = useState<RecoveryNewProduct | null>(null)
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
      // both at once, or the page would change its words after a moment; without it the page offers the way for a product with code, which says what is missing
      const begins = treeOn && answer.enabled && answer.mayPlan && answer.items.every(isOver)
      const fresh = begins ? await client.call('specs.recovery.newProduct', { params: { orgId: org.orgId, projectId: project.id } }).catch(() => null) : null
      if (mine !== round.current) return
      setData(answer)
      setProduct(fresh?.product ?? null)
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
  const shown = query.run ?? openedRun(runs)
  const goesOn = runs.some((r) => !isOver(r))
  const mayPlan = data !== null && data.enabled && data.mayPlan && !goesOn
  const others = runs.filter((r) => r.id !== shown)
  const isPlanned = planning ?? (query.plan === 'new' && mayPlan && product ? 'write' : null)
  const closePlan = () => {
    setPlanning(null)
    if (query.plan) onQuery({ plan: undefined })
  }
  const planned = (run: { id: string }) => {
    setPlanning(null)
    navigateShell(`${path}${recoverySearch({ run: run.id })}`)
    readAgain()
  }
  const Dialog = isPlanned === 'check' ? CheckDialog : PlanDialog
  const params = { orgId: org.orgId, projectId: project.id }
  // the words for a product that nobody built yet
  const isNew = shown ? runs.find((r) => r.id === shown)?.isNew === true : product !== null || (data === null && query.plan === 'new')
  useMenuPlace(isNew ? 'specs' : null)
  // WHL-2: a page that asks one question begins with it
  const asksTree = treeOn && runs.some((r) => r.id === shown && asksForTree(r))
  // WHL-4: while it writes the page is about that
  const isWriting = treeOn && !asksTree && runs.some((r) => r.id === shown && isBeingWritten(r))

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current={isNew ? 'specs' : 'design'} agentWaits title={isWriting ? t('specs.recovery.work.title', { project: project.name }) : t(isNew ? 'specs.recovery.newProduct.page' : 'specs.menu.tool.recovery')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={isNew ? requirementsPath(org.slug, project.key) : designTextPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t(isNew ? 'specs.recovery.newProduct.back' : 'specs.recovery.back')}</ShellLink>
      </nav>
      {!asksTree && !isWriting && <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <p className="max-w-3xl min-w-0 flex-1 basis-72 text-label-sm text-muted-foreground">{t(isNew ? 'specs.recovery.newProduct.intro' : treeOn ? 'specs.recovery.introTree' : 'specs.recovery.intro')}</p>
        {mayPlan && (
          <div className="flex min-w-0 flex-wrap gap-2">
            {checksOn && !isNew && <SecondaryButton className="gap-2" onClick={() => setPlanning('check')} data-recovery-check=""><ListChecks aria-hidden="true" className="size-4 shrink-0" />{t('specs.recovery.check.button')}</SecondaryButton>}
            {runs.length > 0 && <SecondaryButton className="gap-2" onClick={() => setPlanning('write')} data-recovery-plan=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.recovery.plan.another')}</SecondaryButton>}
          </div>
        )}
      </div>}
      {!data && !problem && <SkeletonRows rows={4} label={t('specs.recovery.loading')} />}
      {problem && <SpecsProblemNotice problem={problem} onRetry={readAgain} />}
      {data && !data.enabled && !shown && <Boxed data-recovery-off="">{t('specs.recovery.off')}</Boxed>}
      {data && !shown && data.enabled && (
        <ProjectEmpty icon={Layers} data-recovery-none="">
          <p className="max-w-xl text-label-sm text-muted-foreground">{t(!mayPlan ? 'specs.recovery.emptyReader' : isNew ? 'specs.recovery.newProduct.empty' : treeOn ? 'specs.recovery.emptyTree' : 'specs.recovery.empty')}</p>
          {mayPlan && <PrimaryButton className="gap-2" onClick={() => setPlanning('write')} data-recovery-plan=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t(isNew ? 'specs.recovery.newProduct.save' : 'specs.recovery.plan.first')}</PrimaryButton>}
        </ProjectEmpty>
      )}
      {data && shown && session && <RunView key={shown} org={org} project={project} client={client} runId={shown} userId={session.user.id} seq={seq} query={query} onQuery={onQuery} onChanged={readAgain} />}
      {data && <Runs runs={others} hrefOf={(run) => `${path}${recoverySearch({ run })}`} />}
      {data && isPlanned && (isPlanned === 'write' && product
        ? <NewProductDialog client={client} params={params} place={{ orgSlug: org.slug, projectKey: project.key }} product={product} may={data} onClose={closePlan} onStale={readAgain} onPlanned={planned} />
        : <Dialog client={client} params={params} may={data} onClose={closePlan} onStale={readAgain} onPlanned={planned} />)}
    </ProjectFrame>
  )
}

export default function RecoveryPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Recovery key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
