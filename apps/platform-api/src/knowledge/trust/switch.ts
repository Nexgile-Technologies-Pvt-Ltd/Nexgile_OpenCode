/** The kill switch `specs.knowledge_trust` (SRC-16). */
let switchedOn: (orgId: string) => boolean = () => true

/** Hands in the switch (`createDeps`): what reads files, the search and the agents' prompts ask the same one. */
export function useTrustSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/** Whether sources and files of the organisation show their level, and agents get it. */
export const trustOn = (orgId: string): boolean => switchedOn(orgId)
