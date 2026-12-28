/**
 * A project's work items by epic, `/o/:orgSlug/specs/:projectKey/items/epics` (docs/specs/work-items.md, "Epic, story and
 * task"): each spec with how much of it is done, those with open work first. An epic opens to its stories, which are read
 * when it is opened first. With the new screens an item opens beside the list (WRK-1), and the next one is the next that the
 * open epics show.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import type { SpecProjectDetail, WorkEpics, WorkItemDetail } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProjectFrame } from '../components/ProjectFrame'
import { sheetName, useSheet } from '../components/sheet-address'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { ItemLinksContext, itemSheet } from '../items/ItemLink'
import { ItemSheet } from '../items/ItemSheet'
import { useItemMemories } from '../items/item-memory'
import { useItemLookups } from '../items/use-item-lookups'
import { WithProject } from '../pages/ProjectHomePage'
import { specPlanPath, specStartPath, startChangePath } from '../paths'
import { TYPE_KEYS } from '../phase'
import { specsProblem } from '../specs-errors'
import { KindsNav } from '../views/KindsNav'
import { useNeighbours } from '../views/use-neighbours'
import { useShownInSight } from '../views/use-shown-in-sight'
import { countsProgress, SHOWN_EPICS, type Progress } from './model'
import { useItemsShown } from './use-items-shown'
import { useWorkPlan } from './use-work-plan'
import { PlanProgressBar, WorkPlanTree, type PlanPlace } from './WorkPlanTree'
import './plan.css'

type Epic = WorkEpics['epics'][number]
type EpicsState = { status: 'loading' } | { status: 'ready'; value: WorkEpics } | { status: 'error'; error: unknown }

function Stories({ client, orgId, epic, place, refreshKey }: { client: SpecsClient; orgId: string; epic: Epic; place: PlanPlace; refreshKey: unknown }) {
  const { t } = useTranslation()
  const { state, reload } = useWorkPlan(client, orgId, epic.specId, refreshKey)
  if (state.status === 'loading') return <div className="p-4"><SkeletonRows rows={3} label={t('specs.plan.loading')} /></div>
  if (state.status === 'error') return <div className="p-4"><SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void reload(false)} /></div>
  if (state.value.stories.length === 0 && state.value.others.length === 0) return <p className="p-4 text-label text-secondary">{t('specs.plan.empty')}</p>
  return <WorkPlanTree plan={state.value} place={place} />
}

/** One epic; `children` are its stories, asked for only while it is open. */
export function EpicRow({ epic, place, open, onToggle, children }: { epic: Epic; place: PlanPlace; open: boolean; onToggle(): void; children?: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const progress: Progress | null = countsProgress(epic)
  return (
    <li className="plan-card" data-epic={epic.slug}>
      <div className="plan-epic">
        <span className="plan-kind" data-kind="epic">{t('specs.plan.epic')}</span>
        <div>
          <h3 id={`${id}-name`}><ShellLink href={specPlanPath(place.orgSlug, place.projectKey, epic.slug)} title={t('specs.plan.epics.openPlan')}><span {...nameProps(epic.title, 200)} /></ShellLink></h3>
          <small>{t(TYPE_KEYS[epic.type])}</small>
        </div>
        {progress ? <PlanProgressBar progress={progress} /> : <span className="plan-progress">{t('specs.plan.epics.noItems')}</span>}
        <button type="button" aria-expanded={open} aria-controls={`${id}-stories`} aria-label={t('specs.plan.epics.show', { spec: epic.title })} onClick={onToggle}>
          <ChevronDown aria-hidden="true" size={18} />
        </button>
      </div>
      <div id={`${id}-stories`} role="group" aria-labelledby={`${id}-name`} hidden={!open}>{open && children}</div>
    </li>
  )
}

/** The item that is open beside the epics; `list` holds the links to all of them. */
function ItemBeside({ org, project, client, list, onChanged }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; list: RefObject<HTMLElement | null>; onChanged(): void }) {
  const sheet = useSheet()
  const open = sheet?.kind === 'item' ? sheet.id : null
  const memories = useItemMemories()
  const { lookups, reload } = useItemLookups(client, org.orgId, project)
  const keys = useItemsShown(list, open !== null)
  const neighbours = useNeighbours(keys, open)
  useShownInSight(list, open === null ? null : sheetName(itemSheet(open)), open !== null && keys.includes(open))
  const versions = useRef(new Map<string, number>())
  const onRead = (item: WorkItemDetail) => {
    const before = versions.current.get(item.key)
    versions.current.set(item.key, item.version)
    if (before !== undefined && before < item.version) onChanged()
  }
  return (
    <ItemSheet
      itemKey={open}
      memories={memories}
      org={org}
      project={project}
      client={client}
      lookups={lookups}
      row={null}
      before={neighbours?.before ? itemSheet(neighbours.before) : null}
      after={neighbours?.after ? itemSheet(neighbours.after) : null}
      onRead={onRead}
      onProjectChanged={reload}
      onGone={onChanged}
    />
  )
}

function Epics({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const place = { orgSlug: org.slug, projectKey: project.key }
  const [state, setState] = useState<EpicsState>({ status: 'loading' })
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [seen, setSeen] = useState(0)
  const round = useRef(0)
  const load = useCallback(async (quiet: boolean) => {
    const mine = ++round.current
    if (!quiet) setState({ status: 'loading' })
    try {
      const value = await client.call('specs.workItems.epics', { params: { orgId: org.orgId, projectId: project.id } })
      if (mine === round.current) setState({ status: 'ready', value })
    } catch (error) {
      if (mine === round.current) setState(now => (now.status === 'ready' ? now : { status: 'error', error }))
    }
  }, [client, org.orgId, project.id])
  useEffect(() => {
    void load(false)
  }, [load])
  const reread = () => {
    void load(true)
    setSeen(n => n + 1)
  }
  useProjectEvents(org.orgId, project.id, reread)
  const list = useRef<HTMLElement>(null)
  const opensSheet = useNewScreens()
  const toggle = (specId: string) => setOpen(now => {
    const next = new Set(now)
    if (!next.delete(specId)) next.add(specId)
    return next
  })
  const epics = state.status === 'ready' ? state.value.epics.slice(0, SHOWN_EPICS) : []
  const alone = state.status === 'ready' ? countsProgress(state.value.withoutSpec) : null
  return (
    <section ref={list} aria-labelledby={`${id}-heading`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-6`} data-work-epics="">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id={`${id}-heading`} className="text-lg font-semibold tracking-tight">{t('specs.plan.epics.title')}</h2>
          <p className="text-label-sm text-secondary">{t('specs.plan.epics.hint')}</p>
        </div>
        <KindsNav orgSlug={org.slug} projectKey={project.key} current="epics" />
      </div>
      {opensSheet && <ItemBeside org={org} project={project} client={client} list={list} onChanged={reread} />}
      {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.plan.epics.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load(false)} />}
      {state.status === 'ready' && epics.length === 0 && (
        <p className="text-label text-secondary" data-epics-empty="">{t('specs.plan.epics.empty')} <ShellLink href={opensSheet ? startChangePath(org.slug, project.key) : specStartPath(org.slug)} className="font-medium underline underline-offset-2">{t('specs.plan.epics.emptyLink')}</ShellLink></p>
      )}
      {epics.length > 0 && (
        <ItemLinksContext.Provider value={opensSheet ? 'list' : 'page'}>
          <ul className="plan-epics">
            {epics.map(epic => (
              <EpicRow key={epic.specId} epic={epic} place={place} open={open.has(epic.specId)} onToggle={() => toggle(epic.specId)}>
                <Stories client={client} orgId={org.orgId} epic={epic} place={place} refreshKey={seen} />
              </EpicRow>
            ))}
          </ul>
        </ItemLinksContext.Provider>
      )}
      {state.status === 'ready' && state.value.epics.length > SHOWN_EPICS && <p className="text-label-sm text-secondary">{t('specs.plan.epics.first', { count: SHOWN_EPICS })}</p>}
      {alone && (
        <p className="plan-alone" data-epics-alone="">
          <span className="font-medium">{t('specs.plan.epics.withoutSpec')}</span>
          <PlanProgressBar progress={alone} />
        </p>
      )}
    </section>
  )
}

export default function EpicsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project) => (
        <ProjectFrame orgSlug={org.slug} project={project} current="items">
          <Epics key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />
        </ProjectFrame>
      )}
    />
  )
}
