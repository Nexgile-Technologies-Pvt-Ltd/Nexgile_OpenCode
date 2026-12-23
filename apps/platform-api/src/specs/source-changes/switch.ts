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
 * What is shown and counted of the sources to look at: none while `specs.requirement_sources` is off, and lines of code
 * that a push changed only while `specs.rule_evidence` is on.
 */
let shown: (orgId: string) => { sources: boolean; code: boolean } = () => ({ sources: true, code: true })

export function useShownSourcesSwitch(enabled: (orgId: string) => { sources: boolean; code: boolean }): void {
  shown = enabled
}

export const fileChangesShown = (orgId: string): boolean => sourceChangesOn(orgId) && shown(orgId).sources
/** TRC-3: sources in a withdrawn file, while `specs.knowledge_withdrawals` is on. */
export const withdrawalsShown = (orgId: string): boolean => withdrawalsOn(orgId) && shown(orgId).sources
export const codeChangesShown = (orgId: string): boolean => shown(orgId).sources && shown(orgId).code
