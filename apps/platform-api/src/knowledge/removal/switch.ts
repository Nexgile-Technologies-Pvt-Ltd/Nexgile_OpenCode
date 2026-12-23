/** The kill switch `specs.knowledge_removals` (SRC-19). */
let switchedOn: (orgId: string) => boolean = () => true

/** Hands in the switch (`createDeps`): the job and the routes ask the same one. */
export function useRemovalsSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/** Whether the rule of a source deletes files in the organisation. A deletion that began goes on to its end either way. */
export const removalsOn = (orgId: string): boolean => switchedOn(orgId)
