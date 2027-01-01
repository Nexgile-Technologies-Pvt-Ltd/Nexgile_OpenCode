/**
 * The project's component registry in the web app (DOC-3): one read of `specs.designDocs.components` per project,
 * read again when the project's event stream says something changed (a document's new revision: the service rebuilds
 * the registry with its links just after) and once more `LINKS_REBUILD_MS` later. The editor's cards warn about a name
 * defined twice with it, and `#` opens its picker only while it holds a name. A failed read keeps what was shown;
 * where nothing was there yet, `useRegistryProblem` says why.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { DesignComponentEntry, DesignComponentList } from '@nexgile/platform-client'
import { designBlockNameKey } from '@nexgile/spec-model/design-blocks'
import { oneReading, type OneReading } from '../../shell/one-reading'
import { platform } from '../../shell/platform'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { LINKS_REBUILD_MS, useProjectEventsOf } from './links-store'

const views = new Map<string, DesignComponentList>()
/** Why the last read failed, until one works. */
const problems = new Map<string, unknown>()
const listeners = new Set<() => void>()
const readings = new Map<string, OneReading<void>>()

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

function emit(): void {
  for (const l of [...listeners]) l()
}

/** Reads a project's registry again (one read at a time per project). `isChanged`: something changed a moment ago, which a read that is on its way can be from before. */
export function loadRegistry(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string, isChanged = false): Promise<void> {
  const reading = readings.get(projectId) ?? oneReading(async () => {
    try {
      const list = await client.call('specs.designDocs.components', { params: { orgId, projectId } })
      views.set(projectId, list)
      problems.delete(projectId)
      emit()
    } catch (error) {
      // the cards keep what they showed; the next event reads again
      problems.set(projectId, error)
      emit()
    }
  })
  readings.set(projectId, reading)
  return isChanged ? reading.anew() : reading.share()
}

export function registryOf(projectId: string): readonly DesignComponentEntry[] | null {
  return views.get(projectId)?.items ?? null
}

/** DSI-3: whether the project's registry answers the sheets of outside systems (`specs.integration_sheets`); false until it is read. */
export function listsIntegrations(projectId: string): boolean {
  return views.get(projectId)?.integrations ?? false
}

/** Tests: forget every project. */
export function resetRegistry(): void {
  views.clear()
  problems.clear()
  readings.clear()
}

/** The keys of the names the registry's blocks of the other documents define, with how many blocks define each. */
export function namesOutside(entries: readonly DesignComponentEntry[] | null, documentId: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const e of entries ?? []) {
    if (e.documentId === documentId) continue
    const key = designBlockNameKey(e.name)
    out.set(key, (out.get(key) ?? 0) + 1)
  }
  return out
}

/** The project's registry, read when the page opens and after the project's events; null until the first read. */
export function useDesignRegistry(orgId: string, projectId: string | null, client: Pick<SpecsClient, 'call'> = platform): readonly DesignComponentEntry[] | null {
  useEffect(() => {
    if (projectId) void loadRegistry(client, orgId, projectId)
  }, [client, orgId, projectId])
  useProjectEventsOf(
    orgId,
    projectId,
    event => event.documentId !== undefined,
    () => {
      if (!projectId) return
      void loadRegistry(client, orgId, projectId, true)
      setTimeout(() => void loadRegistry(client, orgId, projectId, true), LINKS_REBUILD_MS)
    },
  )
  return useSyncExternalStore(subscribe, () => (projectId ? registryOf(projectId) : null), () => null)
}

/** Why there is no registry to show: it could not be read, and none was there before. Null while one is there, or still on its way. */
export function useRegistryProblem(projectId: string): unknown {
  return useSyncExternalStore(subscribe, () => (registryOf(projectId) === null ? (problems.get(projectId) ?? null) : null), () => null)
}
