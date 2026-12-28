/**
 * How the features of a project, or one of them, work inside (MAP-4, `specs.featureDesigns.list`), read again when something of the project
 * changed, and every few seconds while the agent works on one of them.
 */
import { useEffect } from 'react'
import type { FeatureDesign } from '@nexgile/platform-client'
import { useLoaded, type Loaded } from '../../settings/components/use-loaded'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'

export const DESIGNS_PENDING_REFRESH_MS = 10_000

const EVENTS = new Set(['document.changed', 'document.restored', 'suggestion.changed', 'agent_job.changed', 'spec.changed'])

export interface FeatureDesigns {
  state: Loaded<FeatureDesign[]>
  reload(): void
  refresh(): void
}

/** `projectId` null: nothing is read (the screens of before). */
export function useFeatureDesigns(client: SpecsClient, orgId: string, projectId: string | null, featureId?: string): FeatureDesigns {
  const { state, reload, refresh } = useLoaded<FeatureDesign[]>(`feature-designs:${projectId ?? ''}:${featureId ?? ''}`, async () =>
    projectId === null ? [] : (await client.call('specs.featureDesigns.list', { params: { orgId, projectId }, query: featureId ? { featureId } : {} })).items,
  )
  useProjectEventsOf(orgId, projectId, (event) => EVENTS.has(event.type), refresh)
  const isRunning = state.status === 'ready' && state.data.some((d) => d.state === 'running')
  useEffect(() => {
    if (!isRunning) return
    const timer = setInterval(refresh, DESIGNS_PENDING_REFRESH_MS)
    return () => clearInterval(timer)
  }, [isRunning, refresh])
  return { state, reload, refresh }
}
