/**
 * A project's long recovery runs, `/o/:orgSlug/specs/:projectKey/recovery` (RPO-7.3): the run that goes on or was the last,
 * or the one that the address names (`?run=`), and a way to plan the next. The page is under the Design tab, beside the
 * code coverage it starts from (docs/specs/recovery-runs.md).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Layers, ListChecks, Plus } from 'lucide-react'
import type { RecoveryRunList, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useFlag, useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { designTextPath, recoveryPath } from '../paths'
import { CheckDialog, PlanDialog } from './dialogs'
import { areasOf, isCheckRun, isOver, openedRun, readRecoveryQuery, recoveryProblem, recoverySearch, usd, withoutPrice, type RecoveryProblem, type RecoveryQuery } from './model'
import { Boxed, RunBadge, useRunName } from './parts'
import { asksForTree } from './product-tree'
import { rulesChecked } from './rules-model'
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
      if (mine !== round.current) return
      setData(answer)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(recoveryProblem(error))
    }
  }, [client, org.orgId, project.id])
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
  const Dialog = planning === 'check' ? CheckDialog : PlanDialog
  // WHL-2: a page that asks one question begins with it
  const asksTree = treeOn && runs.some((r) => r.id === shown && asksForTree(r))

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="design" title={t('specs.menu.tool.recovery')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={designTextPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.recovery.back')}</ShellLink>
      </nav>
      {!asksTree && <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <p className="max-w-3xl min-w-0 flex-1 basis-72 text-label-sm text-muted-foreground">{t(treeOn ? 'specs.recovery.introTree' : 'specs.recovery.intro')}</p>
        {mayPlan && (
          <div className="flex min-w-0 flex-wrap gap-2">
            {checksOn && <SecondaryButton className="gap-2" onClick={() => setPlanning('check')} data-recovery-check=""><ListChecks aria-hidden="true" className="size-4 shrink-0" />{t('specs.recovery.check.button')}</SecondaryButton>}
            {runs.length > 0 && <SecondaryButton className="gap-2" onClick={() => setPlanning('write')} data-recovery-plan=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.recovery.plan.another')}</SecondaryButton>}
          </div>
        )}
      </div>}
      {!data && !problem && <SkeletonRows rows={4} label={t('specs.recovery.loading')} />}
      {problem && <SpecsProblemNotice problem={problem} onRetry={readAgain} />}
      {data && !data.enabled && !shown && <Boxed data-recovery-off="">{t('specs.recovery.off')}</Boxed>}
      {data && !shown && data.enabled && (
        <ProjectEmpty icon={Layers} data-recovery-none="">
          <p className="max-w-xl text-label-sm text-muted-foreground">{t(!mayPlan ? 'specs.recovery.emptyReader' : treeOn ? 'specs.recovery.emptyTree' : 'specs.recovery.empty')}</p>
          {mayPlan && <PrimaryButton className="gap-2" onClick={() => setPlanning('write')} data-recovery-plan=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.recovery.plan.first')}</PrimaryButton>}
        </ProjectEmpty>
      )}
      {data && shown && session && <RunView key={shown} org={org} project={project} client={client} runId={shown} userId={session.user.id} seq={seq} query={query} onQuery={onQuery} onChanged={readAgain} />}
      {data && <Runs runs={others} hrefOf={(run) => `${path}${recoverySearch({ run })}`} />}
      {planning && data && (
        <Dialog
          client={client}
          params={{ orgId: org.orgId, projectId: project.id }}
          may={data}
          onClose={() => setPlanning(null)}
          onStale={readAgain}
          onPlanned={(run) => {
            setPlanning(null)
            navigateShell(`${path}${recoverySearch({ run: run.id })}`)
            readAgain()
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function RecoveryPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Recovery key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
