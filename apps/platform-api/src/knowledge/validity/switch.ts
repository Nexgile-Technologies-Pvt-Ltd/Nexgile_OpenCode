/** The kill switch `specs.knowledge_validity` and the clock of its days (TRC-4). */
let switchedOn: (orgId: string) => boolean = () => true
let clock: () => number = Date.now

/** Hands in both (`createDeps`): the lists, the search, the sources to check and the job ask the same ones. */
export function useValiditySwitch(enabled: (orgId: string) => boolean, now: () => number = Date.now): void {
  switchedOn = enabled
  clock = now
}

/** Whether the days from and until which a file holds are shown, told to the agent and asked about. */
export const validityOn = (orgId: string): boolean => switchedOn(orgId)
/** The moment that decides which day it is. */
export const validityNow = (): Date => new Date(clock())
