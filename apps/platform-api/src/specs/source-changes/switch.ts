import { validityOn } from '../../knowledge/validity/switch.ts'
import { withdrawalsOn } from '../../knowledge/withdrawals/switch.ts'

/** The kill switch `specs.source_changes` (TRC-2). */
let switchedOn: (orgId: string) => boolean = () => true

/** Hands in the switch (`createDeps`): the ingest, the job and the routes ask the same one. */
export function useSourceChangesSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/** Whether a new text of a knowledge file is compared with what the organisation's requirements quote from it. */
export const sourceChangesOn = (orgId: string): boolean => switchedOn(orgId)

/**
 * What is shown and counted of the sources to look at: none while `specs.requirement_sources` is off, lines of code that
 * a push changed only while `specs.rule_evidence` is on, frames in Figma only while `specs.figma_frames` is, cells of
 * configuration tables only while `specs.config_tables` is, what was measured of today's system only while
 * `specs.measurements` is, and requirements of other projects only while `specs.shared_requirements` is.
 */
export interface ShownSources {
  sources: boolean
  code: boolean
  frames: boolean
  configRows: boolean
  measurements: boolean
  shared: boolean
  /** QAL-2: what is known to be different between a text and its lines of code, while `specs.drift_differences` is on. Left out: it is. */
  differences?: boolean
  /** #2547: days and amounts of a passage that can be two, while `specs.two_ways` is on. Left out: they are. */
  twoWays?: boolean
}
let shown: (orgId: string) => ShownSources = () => ({ sources: true, code: true, frames: true, configRows: true, measurements: true, shared: true })

export function useShownSourcesSwitch(enabled: (orgId: string) => ShownSources): void {
  shown = enabled
}

export const fileChangesShown = (orgId: string): boolean => sourceChangesOn(orgId) && shown(orgId).sources
/** TRC-4: the days from and until which a source holds, while `specs.knowledge_validity` is on. */
export const validityShown = (orgId: string): boolean => validityOn(orgId) && shown(orgId).sources
/** TRC-3: sources in a withdrawn file, while `specs.knowledge_withdrawals` is on. */
export const withdrawalsShown = (orgId: string): boolean => withdrawalsOn(orgId) && shown(orgId).sources
export const codeChangesShown = (orgId: string): boolean => shown(orgId).sources && shown(orgId).code
export const frameChangesShown = (orgId: string): boolean => shown(orgId).sources && shown(orgId).frames
export const configChangesShown = (orgId: string): boolean => shown(orgId).sources && shown(orgId).configRows
export const measurementChangesShown = (orgId: string): boolean => shown(orgId).sources && shown(orgId).measurements
export const knownDifferencesShown = (orgId: string): boolean => shown(orgId).sources && shown(orgId).differences !== false
export const sourceTwoWaysShown = (orgId: string): boolean => shown(orgId).sources && shown(orgId).twoWays !== false
export const sharedChangesShown = (orgId: string): boolean => shown(orgId).sources && shown(orgId).shared
