/**
 * A project's work items, `/o/:orgSlug/specs/:projectKey/items` (SPC-11 step 3, in SPC-10's list's place), `/items/board`
 * and `/items/roadmap` (steps 4 and 5): the table, board or roadmap with its views, filters, edits and live updates
 * (`ViewsWorkspace`). The people of the project (assignee choices), its phases (read again when one changes: the
 * roadmap's lanes and bands, the board's phase columns) and its specs (the Spec column, spec swimlanes) are read here.
 * The page's bar (`WorkBar.tsx`) has a new item by hand, an urgent fix (IMP-5) and the project's requests (SGN-5).
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useSetFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { ProjectFrame } from '../components/ProjectFrame'
import { PlaceAfterRequirement } from '../help/PlaceAfterRequirement'
import { useAskAgent } from '../help/useAskAgent'
import { useSpecsByName, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { mayMakeWorkItem, NewWorkItemDialog } from '../items/NewWorkItem'
import { usePastNext } from '../items/past/use-past-next'
import { useProjectStatuses } from '../items/use-statuses'
import { pastWorkPath } from '../paths'
import { mayChangeFeatures, seesLess } from '../permissions'
import { usePhases } from './use-phases'
import type { TableLookups } from './cells'
import type { ViewKind } from './model/query-url'
import type { ExportClient } from './ExportCsv'
import { useProjectPeople } from '../project-people'
import { ViewsWorkspace } from './ViewsWorkspace'

/** What an empty project offers here (HLP-3). */
function NoWork({ org, project, client, onWrite, hasPast }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onWrite: (() => void) | null; hasPast: boolean }) {
  const { t } = useTranslation()
  const ask = useAskAgent(org, project, client)
  // the finished work of the past is for people with a role on all of the project: a guest is answered 404
  const past = usePastNext(useSetFlag('specs.full_depth', org.orgId) && !hasPast && mayChangeFeatures(project) && !seesLess(project), client, org.orgId, project.id)
  return (
    <PlaceAfterRequirement
      place="items"
      org={org}
      project={project}
      client={client}
      ways={[
        onWrite && ask && { label: t('specs.help.empty.work.make'), onPress: () => ask('workItems') },
        onWrite && { label: t('specs.help.empty.work.write'), onPress: onWrite, data: { 'data-new-item-open': '' } },
        // PAS-2: what was built before anybody planned here, and once somebody had it read, what was found
        past !== null && { label: t(past.is === 'offer' ? 'specs.pastWork.offer' : 'specs.pastWork.next.look'), href: pastWorkPath(org.slug, project.key, { start: past.is === 'offer' }), data: { 'data-past-work-offer': past.is } },
      ]}
    />
  )
}

function ItemsController({ org, project, client, exportClient, kind }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; exportClient: ExportClient; kind: ViewKind }) {
  const { people, assignees } = useProjectPeople(client, org.orgId, project)
  const [phases, reloadPhases, phasesRead, phasesFailed, pastCount] = usePhases(client, org.orgId, project.id)
  const [statuses, reloadStatuses] = useProjectStatuses(client, org.orgId, project.id)
  const specs = useSpecsByName(org.orgId, project.id, client)
  const lookups = useMemo<TableLookups>(
    () => ({ people, assignees, phases, specs: new Map(specs.map((s) => [s.id, { slug: s.slug, name: s.title }])), projects: new Map(), statuses }),
    [people, assignees, phases, specs, statuses],
  )
  // WRK-4: the bar belongs to the frame, which stays while the view changes, and what stands in it to the view
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [writing, setWriting] = useState(false)
  const mayWrite = mayMakeWorkItem(project, specs)
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="items" word="work-item" bar={<div ref={setSlot} className="bar-place" data-bar-place="" />}>
      {/* Only the view reads its initial filters and subscriptions from the new address. */}
      <ViewsWorkspace key={kind} org={org} project={project} client={client} exportClient={exportClient} lookups={lookups} onPhasesChanged={reloadPhases} onStatusesChanged={reloadStatuses} kind={kind} phases={phases} phasesRead={phasesRead} phasesFailed={phasesFailed} pastCount={pastCount} bar={{ slot, features: specs, assignees }} whenEmpty={<NoWork org={org} project={project} client={client} onWrite={mayWrite ? () => setWriting(true) : null} hasPast={pastCount > 0} />} />
      {writing && <NewWorkItemDialog org={org} project={project} client={client} features={specs} assignees={assignees} onClose={() => setWriting(false)} />}
    </ProjectFrame>
  )
}

export default function WorkItemsPage({ projectKey, client = platform, exportClient = platform, kind = 'table' }: { projectKey: string; client?: SpecsClient; exportClient?: ExportClient; kind?: ViewKind }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ItemsController key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} exportClient={exportClient} kind={kind} />} />
}
