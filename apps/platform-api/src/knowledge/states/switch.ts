/** The kill switch `specs.knowledge_states` (REG-3). */
let switchedOn: (orgId: string) => boolean = () => true

/** Hands in the switch (`createDeps`): what reads files, the lists, the search and the agents' prompts ask the same one. */
export function useStatesSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/** Whether files of the organisation are read for their state, and show it. */
export const statesOn = (orgId: string): boolean => switchedOn(orgId)
