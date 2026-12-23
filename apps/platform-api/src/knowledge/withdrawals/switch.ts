/** The kill switch `specs.knowledge_withdrawals` (TRC-3). */
let switchedOn: (orgId: string) => boolean = () => true

/** Hands in the switch (`createDeps`): the lists, the search, the sync and the sources to check ask the same one. */
export function useWithdrawalsSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/** Whether a withdrawn file stands apart from those that count, and people are asked about what rests on it. */
export const withdrawalsOn = (orgId: string): boolean => switchedOn(orgId)
