/** The kill switch `specs.knowledge_passages` (TRC-6). */
let switchedOn: (orgId: string) => boolean = () => true

/** Hands in the switch (`createDeps`): the text of a file and what an answer cites ask the same one. */
export function usePassagesSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/** Whether a citation leads to its passage, and the text of a file can be opened. */
export const passagesOn = (orgId: string): boolean => switchedOn(orgId)
