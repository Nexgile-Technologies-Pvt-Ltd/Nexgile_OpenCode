/**
 * TRC-7 on the spec page: which requirements of the open document have no source, for the checks and the Sources tab.
 *
 * The rule is the server's (`@nexgile/spec-model/source-coverage`), asked with the text on the screen and the sources of
 * the document's store, so a source that is added or taken away counts at once. Nothing is said while the project does
 * not ask for a source for every requirement (`sourceRequired` of its writing standard, read again with each document
 * that opens), while the sources are not read, or while `specs.source_coverage` is off.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { requirementsAmong, withoutSource, type RequirementPlaces } from '@nexgile/spec-model/source-coverage'
import { flagsStore, useFlag } from '../../shell/flags'
import { knownStandard, loadStandard, subscribeStandards } from '../checks/id-style'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { groupSources, isSource } from './model'
import { sourcesStoreFor, type SourcesClient, type SourcesSnapshot } from './store'

export const SOURCE_COVERAGE_FLAG = 'specs.source_coverage'

/** The places that have a source that counts; undefined while nobody knows. */
export function sourcedPlaces(snapshot: Pick<SourcesSnapshot, 'status' | 'active' | 'anchors' | 'places'>): string[] | undefined {
  if (snapshot.status !== 'ready') return undefined
  return groupSources(snapshot.active.filter(isSource), snapshot.anchors ? snapshot.places : null, snapshot.anchors ?? []).map((g) => g.anchor)
}

export interface Coverage {
  requirements: number
  missing: RequirementPlaces[]
}

/** The requirements of the text on the screen, and those without a source; null while the text or the sources are not read. */
export function coverageOf(snapshot: Pick<SourcesSnapshot, 'status' | 'active' | 'anchors' | 'places'>): Coverage | null {
  const sourced = sourcedPlaces(snapshot)
  if (!sourced || !snapshot.anchors) return null
  const all = requirementsAmong(snapshot.anchors)
  return { requirements: all.length, missing: withoutSource(all, new Set(sourced)) }
}

const switchedOn = (orgId: string) => flagsStore.isOn(orgId, SOURCE_COVERAGE_FLAG) && flagsStore.isOn(orgId, 'specs.requirement_sources')

export interface CoverageTarget {
  orgId: string
  /** Absent on a document that is only shared with the person: its project's settings are not theirs to read. */
  projectId?: string | undefined
  documentId: string
  kind: string
  /** SGN-7: a person with a role on a part of the project, to whom the sources are closed. */
  part?: boolean
}

/**
 * For the checks of a requirements document: `sourced` answers the places with a source, or undefined while nothing is to
 * be said; `changed` is called when the answer may be another one.
 */
export function followCoverage(client: SpecsClient & SourcesClient, target: CoverageTarget, changed: () => void): { sourced(): string[] | undefined; stop(): void } | null {
  const { orgId, projectId, documentId, kind } = target
  if (kind !== 'requirements' || !projectId || target.part || !switchedOn(orgId)) return null
  const store = sourcesStoreFor(client, orgId, documentId)
  const sourced = () => (switchedOn(orgId) && knownStandard(projectId)?.sourceRequired ? sourcedPlaces(store.snapshot()) : undefined)
  let last = JSON.stringify(sourced())
  const look = () => {
    const now = JSON.stringify(sourced())
    if (now === last) return
    last = now
    changed()
  }
  const stops = [store.subscribe(look), subscribeStandards(look)]
  void loadStandard(orgId, projectId, client)
  return { sourced, stop: () => stops.forEach((stop) => stop()) }
}

/** Whether the project asks for a source for every requirement, for a view of one of its documents. */
export function useSourceRequired(orgId: string, projectId: string | null, client?: SpecsClient): boolean {
  const on = useFlag(SOURCE_COVERAGE_FLAG, projectId === null ? null : orgId) && projectId !== null
  useEffect(() => {
    if (on && !knownStandard(projectId!)) void loadStandard(orgId, projectId!, client)
  }, [client, on, orgId, projectId])
  const required = useSyncExternalStore(
    subscribeStandards,
    () => projectId !== null && knownStandard(projectId)?.sourceRequired === true,
    () => false,
  )
  return on && required
}
