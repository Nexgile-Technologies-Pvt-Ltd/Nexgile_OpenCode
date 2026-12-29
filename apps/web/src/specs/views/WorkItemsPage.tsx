/**
 * A project's work items, `/o/:orgSlug/specs/:projectKey/items` (SPC-11 step 3, in SPC-10's list's place), `/items/board`
 * and `/items/roadmap` (steps 4 and 5): the table, board or roadmap with its views, filters, edits and live updates
 * (`ViewsWorkspace`). The people of the project (assignee choices), its phases (read again when one changes: the
 * roadmap's lanes and bands, the board's phase columns) and its specs (the Spec column, spec swimlanes) are read here.
 * **New item** (`items/NewWorkItem.tsx`) writes one down by hand, beside the views.
 * IMP-5: **Urgent fix** and the way to the project's urgent fixes, beside the views.
 * SGN-5: the way to the project's requests to and from other projects, there too.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProjectFrame } from '../components/ProjectFrame'
import { PlaceAfterRequirement } from '../help/PlaceAfterRequirement'
import { useAskAgent } from '../help/useAskAgent'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { mayMakeWorkItem, NewWorkItemButton, NewWorkItemDialog } from '../items/NewWorkItem'
import { useProjectStatuses } from '../items/use-statuses'
import { usePhases } from './use-phases'
import type { TableLookups } from './cells'
import type { ViewKind } from './model/query-url'
import type { ExportClient } from './ExportCsv'
import { seesLess } from '../permissions'
import { useProjectPeople } from '../project-people'
import { ProjectRequestsLink } from '../requests/parts'
import { UrgentFixActions } from '../urgent/RecordUrgentFix'
import { ViewsWorkspace } from './ViewsWorkspace'

/** What an empty project offers here (HLP-3). */
function NoWork({ org, project, client, onWrite }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onWrite: (() => void) | null }) {
  const { t } = useTranslation()
  const ask = useAskAgent(org, project, client)
  return (
    <PlaceAfterRequirement
      place="items"
      org={org}
      project={project}
      client={client}
      ways={[
        onWrite && ask && { label: t('specs.help.empty.work.make'), onPress: () => ask('workItems') },
        onWrite && { label: t('specs.help.empty.work.write'), onPress: onWrite, data: { 'data-new-item-open': '' } },
      ]}
    />
  )
}

function ItemsController({ org, project, client, exportClient, kind }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; exportClient: ExportClient; kind: ViewKind }) {
  const { people, assignees } = useProjectPeople(client, org.orgId, project)
  const [phases, reloadPhases, phasesRead, phasesFailed] = usePhases(client, org.orgId, project.id)
  const [statuses, reloadStatuses] = useProjectStatuses(client, org.orgId, project.id)
  const { snapshot: specs } = useProjectSpecs(org.orgId, project.id, client)
  const lookups = useMemo<TableLookups>(
    () => ({ people, assignees, phases, specs: new Map(specs.items.map((s) => [s.id, { slug: s.slug, name: s.title }])), projects: new Map(), statuses }),
    [people, assignees, phases, specs.items, statuses],
  )
  const newScreens = useNewScreens()
  // WRK-4: the bar belongs to the frame, which stays while the view changes, and what stands in it to the view
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [writing, setWriting] = useState(false)
  const mayWrite = mayMakeWorkItem(project, specs.items)
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="items" word="work-item" bar={newScreens ? <div ref={setSlot} className="bar-place" data-bar-place="" /> : undefined}>
      {/* Only the view reads its initial filters and subscriptions from the new address. */}
      <ViewsWorkspace key={kind} org={org} project={project} client={client} exportClient={exportClient} lookups={lookups} onPhasesChanged={reloadPhases} onStatusesChanged={reloadStatuses} kind={kind} phases={phases} phasesRead={phasesRead} phasesFailed={phasesFailed} {...(newScreens ? { bar: { slot, features: specs.items, assignees }, whenEmpty: <NoWork org={org} project={project} client={client} onWrite={mayWrite ? () => setWriting(true) : null} /> } : {})} headerActions={newScreens ? null : <><NewWorkItemButton org={org} project={project} client={client} features={specs.items} assignees={assignees} />{!seesLess(project) && <><ProjectRequestsLink org={org} project={project} /><UrgentFixActions org={org} project={project} client={client} /></>}</>} />
      {writing && <NewWorkItemDialog org={org} project={project} client={client} features={specs.items} assignees={assignees} onClose={() => setWriting(false)} />}
    </ProjectFrame>
  )
}

export default function WorkItemsPage({ projectKey, client = platform, exportClient = platform, kind = 'table' }: { projectKey: string; client?: SpecsClient; exportClient?: ExportClient; kind?: ViewKind }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ItemsController key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} exportClient={exportClient} kind={kind} />} />
}
