/** The kill switch `specs.knowledge_owners` (TRC-5). */
let switchedOn: (orgId: string) => boolean = () => true

/** Hands it in (`createDeps`): the lists, the sync, the questions and their reminders ask the same one. */
export function useOwnersSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/** Whether the owners of files are shown, read from sources and asked. */
export const ownersOn = (orgId: string): boolean => switchedOn(orgId)
