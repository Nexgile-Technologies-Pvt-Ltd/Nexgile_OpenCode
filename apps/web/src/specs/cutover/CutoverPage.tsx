/**
 * A project's plans for a switch-over from an old system to a new one, `/o/:orgSlug/specs/:projectKey/switch-over`
 * (RPL-5). One plan is shown at a time, or one of its rehearsals or its run; the address names them (`?plan=&run=`), so
 * that everybody of the night opens the same page from one link. The page is under the Features tab, beside the parity
 * plans it belongs to (docs/specs/switch-over.md).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ListOrdered, Plus } from 'lucide-react'
import type { CutoverPlanList, SpecProjectDetail } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useWayFromHere, useShellSearch } from '../../shell/router'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { cutoverPath, featuresPath } from '../paths'
import { PlanDialog } from './dialogs'
import { cutoverProblem, cutoverSearch, readCutoverQuery, type CutoverProblem } from './model'
import { Boxed } from './parts'
import { PlanView } from './PlanView'
import { RunView } from './RunView'

function Cutover({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const leadOn = useWayFromHere()
  const search = useShellSearch()
  const query = useMemo(() => readCutoverQuery(search), [search])
  const [data, setData] = useState<CutoverPlanList | null>(null)
  const [problem, setProblem] = useState<CutoverProblem | null>(null)
  const [adding, setAdding] = useState(false)
  /** Counts what happened in the project: the plan or the run that is shown is read again. */
  const [seq, setSeq] = useState(0)
  const round = useRef(0)

  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.cutover.list', { params: { orgId: org.orgId, projectId: project.id } })
      if (mine !== round.current) return
      setData(answer)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(cutoverProblem(error))
    }
  }, [client, org.orgId, project.id])
  useEffect(() => {
    void read()
    return () => {
      // an answer after the page is left is nobody's
      round.current += 1
    }
  }, [read])
  useProjectEvents(org.orgId, project.id, () => {
    // while a run is shown, only the run is read again: the list is not on the page
    if (!query.run) void read()
    setSeq((n) => n + 1)
  })
  // back from a run to the plans: what happened in between shows
  const inRun = query.run !== null
  const wasInRun = useRef(inRun)
  useEffect(() => {
    if (wasInRun.current && !inRun) void read()
    wasInRun.current = inRun
  }, [inRun, read])

  const plans = data?.items ?? []
  const plan = query.plan ? plans.find((p) => p.id === query.plan) : plans[0]
  const hrefOf = (q: { plan?: string | null; run?: string | null }) => `${cutoverPath(org.slug, project.key)}${cutoverSearch(q, search)}`
  const mayAdd = data !== null && data.enabled && data.mayEdit
  const readAgain = useCallback(() => void read(), [read])

  if (query.plan && query.run) {
    return (
      <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.cutover.title')}>
        <RunView key={query.run} org={org} project={project} client={client} planId={query.plan} runId={query.run} seq={seq} planHref={hrefOf({ plan: query.plan })} onEnded={readAgain} />
      </ProjectFrame>
    )
  }
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.cutover.title')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={featuresPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.parity.back')}</ShellLink>
      </nav>
      <p className="max-w-3xl text-label-sm text-muted-foreground">{t('specs.cutover.intro')}</p>
      {!data && !problem && <SkeletonRows rows={4} label={t('specs.cutover.loading')} />}
      {problem && <SpecsProblemNotice problem={problem} onRetry={readAgain} />}
      {data && !data.enabled && <Boxed data-cutover-off="">{t('specs.cutover.off')}</Boxed>}
      {data && plans.length === 0 && (
        <ProjectEmpty icon={ListOrdered} data-cutover-none="">
          <p className="max-w-xl text-label-sm text-muted-foreground">{t(mayAdd ? 'specs.cutover.empty' : 'specs.cutover.emptyReader')}</p>
          {mayAdd && <PrimaryButton className="gap-2" onClick={() => setAdding(true)} data-cutover-add=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.plan.first')}</PrimaryButton>}
        </ProjectEmpty>
      )}
      {data && plans.length > 0 && (plans.length > 1 || mayAdd || !plan) && (
        <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
          {plans.length > 1 || !plan ? (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="cutover-plan" className="text-label-sm font-medium">{t('specs.cutover.plan.select')}</label>
              <select id="cutover-plan" className={`${SPECS_FIELD} max-w-full truncate`} value={plan?.id ?? ''} onChange={(event) => navigateShell(hrefOf({ plan: event.target.value }))} data-cutover-plans={plans.length}>
                {!plan && <option value="" disabled>{t('specs.cutover.plan.choose')}</option>}
                {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          ) : <span />}
          {mayAdd && <SecondaryButton className="gap-2" onClick={() => setAdding(true)} data-cutover-add=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.plan.another')}</SecondaryButton>}
        </div>
      )}
      {data && query.plan && !plan && <p className="text-label-sm" data-cutover-gone="">{t('specs.cutover.plan.gone')}</p>}
      {data && plan && (
        <PlanView
          key={plan.id}
          org={org}
          project={project}
          client={client}
          planId={plan.id}
          seq={seq}
          parityPlans={data.parityPlans}
          runHref={(run) => hrefOf({ plan: plan.id, run })}
          onChanged={(started) => (started ? navigateShell(hrefOf({ plan: plan.id, run: started })) : void read())}
          onDeleted={() => {
            round.current += 1
            setData({ ...data, items: plans.filter((p) => p.id !== plan.id) })
            navigateShell(hrefOf({}), { isGone: true })
            void read()
          }}
        />
      )}
      {adding && data && (
        <PlanDialog
          client={client}
          params={{ orgId: org.orgId, projectId: project.id }}
          parityPlans={data.parityPlans}
          parity={query.parity}
          onClose={() => setAdding(false)}
          onStale={readAgain}
          onSaved={(saved) => {
            setAdding(false)
            round.current += 1
            setData({ ...data, items: [{ id: saved.id, name: saved.name, timeZone: saved.timeZone, startsAt: saved.startsAt, endsAt: saved.endsAt, steps: saved.steps.length, running: null }, ...plans] })
            leadOn(hrefOf({ plan: saved.id }))
            void read()
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function CutoverPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Cutover key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
