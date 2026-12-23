/** The kill switch `specs.knowledge_copies` (REG-2). */
let switchedOn: (orgId: string) => boolean = () => true

/** Hands in the switch (`createDeps`): the job, the search and the lists of files ask the same one. */
export function useCopiesSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/** Whether near-copies are looked for in the organisation, and the ones a person replaced come after the others. */
export const copiesOn = (orgId: string): boolean => switchedOn(orgId)
