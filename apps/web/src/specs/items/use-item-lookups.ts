/** What a work item shows of its project: the people, the specs, the statuses and the phases (`WorkItemContent`). */
import { useEffect, useMemo } from 'react'
import type { ProjectModelWords, SpecProjectDetail, WorkItemPhase, WorkItemStatusList } from '@nexgile/platform-client'
import { changesSpecs, useChoicesRound } from '../hooks/use-choices'
import { useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { useModelWords } from '../model-words/use-model-words'
import { useProjectPeople, type ProjectPerson } from '../project-people'
import { usePhases } from '../views/use-phases'
import { useProjectStatuses } from './use-statuses'

export interface ItemLookups {
  people: readonly ProjectPerson[]
  /** Those of them who can be given an item. */
  assignees: readonly ProjectPerson[]
  specs: ReadonlyMap<string, { slug: string; title?: string }>
  /** Null until they are read. */
  statuses: WorkItemStatusList | null
  phases: readonly Pick<WorkItemPhase, 'id' | 'name' | 'fromPast'>[]
  /** CWK-7: what Recommended, Strong and Quick mean here; null until it is read. */
  modelWords: ProjectModelWords | null
}

/** They are read once for the project, not again for each of its items. `reload`: something of the project changed. */
export function useItemLookups(client: SpecsClient, orgId: string, project: Pick<SpecProjectDetail, 'id' | 'guest'>): { lookups: ItemLookups; reload(): void } {
  const { people, assignees } = useProjectPeople(client, orgId, project)
  const { snapshot: specs, store } = useProjectSpecs(orgId, project.id, client)
  const round = useChoicesRound(orgId, project.id, changesSpecs)
  useEffect(() => {
    if (round > 0) void store.refresh()
  }, [round, store])
  const [statuses, reload] = useProjectStatuses(client, orgId, project.id)
  const [phases] = usePhases(client, orgId, project.id)
  const modelWords = useModelWords(client, orgId, project.id)
  return { lookups: useMemo(() => ({ people, assignees, specs: new Map(specs.items.map((s) => [s.id, s])), statuses, phases, modelWords }), [people, assignees, specs.items, statuses, phases, modelWords]), reload }
}
