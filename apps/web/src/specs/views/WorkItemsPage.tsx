/**
 * A project's work items, `/o/:orgSlug/specs/:projectKey/items` (SPC-11 step 3, in SPC-10's list's place), `/items/board`
 * and `/items/roadmap` (steps 4 and 5): the table, board or roadmap with its views, filters, edits and live updates
 * (`ViewsWorkspace`). The people of the project (assignee choices), its phases (read again when one changes: the
 * roadmap's lanes and bands, the board's phase columns) and its specs (the Spec column, spec swimlanes) are read here.
 * IMP-5: **Urgent fix** and the way to the project's urgent fixes, beside the views.
 * SGN-5: the way to the project's requests to and from other projects, there too.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { SpecProjectDetail, WorkItemPhase } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProjectFrame } from '../components/ProjectFrame'
import { useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { useProjectStatuses } from '../items/use-statuses'
import type { TableLookups } from './cells'
import type { ViewKind } from './model/query-url'
import type { ExportClient } from './ExportCsv'
import { peopleOf } from '../areas/model'
import { onPartsOnly } from '../permissions'
import { ProjectRequestsLink } from '../requests/parts'
import { UrgentFixActions } from '../urgent/RecordUrgentFix'
import { ViewsWorkspace } from './ViewsWorkspace'

/** 100 a page: SPC-01 allows 500 members in a project. */
export const PEOPLE_PAGES_MAX = 5

type Person = TableLookups['people'][number]

/** The project's people, by name (the assignee choices). */
export function useProjectPeople(client: SpecsClient, orgId: string, projectId: string): readonly Person[] {
  const [people, setPeople] = useState<readonly Person[]>([])
  useEffect(() => {
    let live = true
    void (async () => {
      const out: Person[] = []
      let cursor: string | undefined
      try {
        for (let page = 0; page < PEOPLE_PAGES_MAX; page++) {
          const answer = await client.call('specs.members.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
          out.push(...peopleOf(answer))
          if (!answer.nextCursor || answer.nextCursor === cursor) break
          cursor = answer.nextCursor
        }
      } catch {
        // the choices stay as read; the cells still show each item's own assignee
      }
      if (live) setPeople(out.sort((a, b) => (a.displayName ?? '').localeCompare(b.displayName ?? '')))
    })()
    return () => {
      live = false
    }
  }, [client, orgId, projectId])
  return people
}

/** The project's phases in their order; `reload` reads them again (a phase changed). */
export function usePhases(client: SpecsClient, orgId: string, projectId: string): [readonly WorkItemPhase[], () => void] {
  const [phases, setPhases] = useState<readonly WorkItemPhase[]>([])
  const reload = useCallback(() => {
    void client.call('specs.phases.list', { params: { orgId, projectId } }).then(
      (answer) => setPhases([...answer.items].sort((a, b) => a.position - b.position)),
      () => {},
    )
  }, [client, orgId, projectId])
  useEffect(reload, [reload])
  return [phases, reload]
}

function ItemsController({ org, project, client, exportClient, kind }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; exportClient: ExportClient; kind: ViewKind }) {
  const people = useProjectPeople(client, org.orgId, project.id)
  const [phases, reloadPhases] = usePhases(client, org.orgId, project.id)
  const [statuses, reloadStatuses] = useProjectStatuses(client, org.orgId, project.id)
  const { snapshot: specs } = useProjectSpecs(org.orgId, project.id, client)
  const lookups = useMemo<TableLookups>(
    () => ({ people, phases, specs: new Map(specs.items.map((s) => [s.id, { slug: s.slug, name: s.title }])), projects: new Map(), statuses }),
    [people, phases, specs.items, statuses],
  )
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="items">
      <ViewsWorkspace org={org} project={project} client={client} exportClient={exportClient} lookups={lookups} onPhasesChanged={reloadPhases} onStatusesChanged={reloadStatuses} kind={kind} phases={phases} headerActions={onPartsOnly(project) ? null : <><ProjectRequestsLink org={org} project={project} /><UrgentFixActions org={org} project={project} client={client} /></>} />
    </ProjectFrame>
  )
}

export default function WorkItemsPage({ projectKey, client = platform, exportClient = platform, kind = 'table' }: { projectKey: string; client?: SpecsClient; exportClient?: ExportClient; kind?: ViewKind }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ItemsController key={`${org.orgId}:${project.id}:${kind}`} org={org} project={project} client={client} exportClient={exportClient} kind={kind} />} />
}
