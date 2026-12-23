/** The kill switch `specs.knowledge_company_readers` (SRC-7). */
let switchedOn: (orgId: string) => boolean = () => true

/** Hands it in (`createDeps`): the sync, the daily reading and the check before an answer ask the same one. */
export function useCompanyReadersSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/** Whether what is open to a whole company, or to everybody, at the source lets anybody in here. */
export const companyReadersOn = (orgId: string): boolean => switchedOn(orgId)
