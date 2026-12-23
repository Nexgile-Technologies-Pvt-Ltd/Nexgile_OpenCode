/** The kill switch `specs.source_changes` (TRC-2). */
let switchedOn: (orgId: string) => boolean = () => true

/** Hands in the switch (`createDeps`): the ingest, the job and the routes ask the same one. */
export function useSourceChangesSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/** Whether a new text of a knowledge file is compared with what the organisation's requirements quote from it. */
export const sourceChangesOn = (orgId: string): boolean => switchedOn(orgId)
