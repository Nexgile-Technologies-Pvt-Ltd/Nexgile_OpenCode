/**
 * A project's parity plans, `/o/:orgSlug/specs/:projectKey/parity` (RPL-1.2): does the new system do everything the old
 * one did? One plan is shown at a time; the address names it with the filters and the feature or rule that is open
 * (`?plan=&level=rule&show=proposed&q=&item=`), so that each view can be sent as a link and Back leaves it. The page is
 * under the Features tab, whose features it compares. `?view=steps` shows the plan's transition steps instead (RPL-3), and
 * `?view=runs` what the two systems answered differently on the same input (RPL-6), `?view=closing` closing the old one
 * (RPL-9).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Plus } from 'lucide-react'
import type { ParityPlan, ParityPlanList, SpecProjectDetail } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { cutoverPath, featuresPath } from '../paths'
import type { ExportClient } from '../views/ExportCsv'
import { PlanDialog } from './dialogs'
import { parityProblem, paritySearch, readParityQuery, type ParityProblem } from './model'
import { PlanView } from './PlanView'
import { ClosingView } from './closing/ClosingView'
import { RunsView } from './runs/RunsView'
import { TransitionView } from './transition/TransitionView'

/** Before the first plan: what a plan is for, and the way to start one. */
export function NoPlans({ enabled, mayCreate, onStart }: { enabled: boolean; mayCreate: boolean; onStart(): void }) {
  const { t } = useTranslation()
  return (
    <ProjectEmpty icon={ArrowRight} data-parity-none="">
      <p className="max-w-xl text-label-sm text-muted-foreground">{t('specs.parity.empty')}</p>
      {!enabled ? <p className="text-label-sm">{t('specs.parity.note.off')}</p> : mayCreate ? <PrimaryButton className="gap-2" onClick={onStart} data-parity-start=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.parity.start')}</PrimaryButton> : <p className="text-label-sm text-muted-foreground">{t('specs.parity.emptyReader')}</p>}
    </ProjectEmpty>
  )
}

function Parity({ org, project, client, exportClient }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; exportClient: ExportClient }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const search = useShellSearch()
  const query = useMemo(() => readParityQuery(search), [search])
  const [data, setData] = useState<ParityPlanList | null>(null)
  const [problem, setProblem] = useState<ParityProblem | null>(null)
  const [starting, setStarting] = useState(false)
  const cutoverOn = useFlag('specs.cutover', org.orgId)
  const [seq, setSeq] = useState(0)
  const round = useRef(0)

  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.parity.list', { params: { orgId: org.orgId, projectId: project.id } })
      if (mine !== round.current) return
      setData(answer)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(parityProblem(error))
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
    void read()
    setSeq((n) => n + 1)
  })

  const plans = data?.items ?? []
  const named = query.plan ? plans.find((p) => p.id === query.plan) : undefined
  const plan = named ?? plans[0]
  const open = (id: string | null, replace = false) => navigateShell(`${window.location.pathname}${paritySearch({ plan: id, view: query.view }, window.location.search)}`, { replace })
  const view = query.item ? null : query.view
  const put = (saved: ParityPlan) => {
    // a read that started before this answer is older than it
    round.current += 1
    setData((now) => now && { ...now, items: now.items.some((p) => p.id === saved.id) ? now.items.map((p) => (p.id === saved.id ? saved : p)) : [saved, ...now.items] })
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t(newScreens ? 'specs.menu.tool.parity' : 'specs.parity.title')}>
      {/* on the new screens it is one of all tools, which the menu shows, and not a part of Features */}
      {!newScreens && (
        <nav aria-label={t('specs.parity.backLabel')}>
          <ShellLink href={featuresPath(org.slug, project.key)} className="inline-flex items-center text-label-sm text-foreground/70 hover:text-accent">{t('specs.parity.back')}</ShellLink>
        </nav>
      )}
      <p className="max-w-3xl text-label-sm text-muted-foreground">{t('specs.parity.intro')}</p>
      {!data && !problem && <SkeletonRows rows={4} label={t('specs.parity.loading')} />}
      {problem && <SpecsProblemNotice problem={problem} onRetry={() => void read()} />}
      {data && plans.length === 0 && <NoPlans enabled={data.enabled} mayCreate={data.mayCreate} onStart={() => setStarting(true)} />}
      {data && plan && (
        <>
          {!query.item && (plans.length > 1 || (data.enabled && data.mayCreate)) && (
            <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
              {plans.length > 1 ? (
                <div className="flex min-w-0 flex-col gap-1">
                  <label htmlFor="parity-plan" className="text-label-sm font-medium">{t('specs.parity.plan')}</label>
                  <select id="parity-plan" className={`${SPECS_FIELD} max-w-full`} value={plan.id} onChange={(event) => open(event.target.value)} data-parity-plans={plans.length}>
                    {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
              ) : <span />}
              {!view && data.enabled && data.mayCreate && <SecondaryButton className="gap-2" onClick={() => setStarting(true)} data-parity-start=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.parity.startAnother')}</SecondaryButton>}
            </div>
          )}
          {query.plan && !named ? (
            <div className="flex flex-col items-start gap-2" data-parity-gone="">
              <p className="text-label-sm">{t('specs.parity.planGone')}</p>
              <SecondaryButton onClick={() => open(null, true)}>{t('specs.parity.openOther', { name: plan.name })}</SecondaryButton>
            </div>
          ) : (
            <>
              {!query.item && (
                <nav aria-label={t('specs.transition.views')} className="flex min-w-0 flex-wrap gap-2 text-label-sm" data-parity-views="">
                  {([[null, 'specs.transition.viewList'], ['steps', 'specs.transition.viewSteps'], ['runs', 'specs.parityRuns.view'], ['closing', 'specs.closing.view']] as const).map(([view, key]) => (
                    <ShellLink key={key} href={`${window.location.pathname}${paritySearch({ plan: query.plan, view }, search)}`} aria-current={query.view === view ? 'page' : undefined} className={`rounded-md border px-3 py-1.5 ${query.view === view ? 'border-accent bg-accent-tint font-medium text-accent' : 'border-border hover:bg-foreground/5'}`} data-parity-view={view ?? 'list'}>{t(key)}</ShellLink>
                  ))}
                  {cutoverOn && <ShellLink href={`${cutoverPath(org.slug, project.key)}?parity=${plan.id}`} className="rounded-md border border-border px-3 py-1.5 hover:bg-foreground/5" data-cutover-link="">{t('specs.cutover.link')}</ShellLink>}
                </nav>
              )}
              {view === 'steps' ? <TransitionView key={plan.id} org={org} project={project} client={client} plan={plan} seq={seq} /> : view === 'runs' ? <RunsView key={plan.id} org={org} project={project} client={client} plan={plan} seq={seq} /> : view === 'closing' ? <ClosingView key={plan.id} org={org} project={project} client={client} plan={plan} seq={seq} /> : <PlanView
              key={plan.id}
              org={org}
              project={project}
              client={client}
              exportClient={exportClient}
              plan={plan}
              enabled={data.enabled}
              query={query}
              seq={seq}
              onPlan={put}
              onDeleted={() => {
                round.current += 1
                setData({ ...data, items: plans.filter((p) => p.id !== plan.id) })
                open(null, true)
                void read()
              }}
              onReload={() => void read()}
            />}
            </>
          )}
        </>
      )}
      {data && plans.length === 0 && query.plan && <p className="text-label-sm text-foreground/70" data-parity-gone="">{t('specs.parity.planGone')}</p>}
      {starting && (
        <PlanDialog
          orgId={org.orgId}
          project={project}
          client={client}
          onClose={() => setStarting(false)}
          onSaved={(saved) => {
            setStarting(false)
            put(saved)
            open(saved.id)
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function ParityPage({ projectKey, client = platform, exportClient = platform }: { projectKey: string; client?: SpecsClient; exportClient?: ExportClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Parity key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} exportClient={exportClient} />} />
}
