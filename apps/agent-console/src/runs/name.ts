/** What a run is called: what it is about, when another run has started it, and else the key of its case. */
export const nameOfRun = ({ subject, caseKey }: { subject: string | null; caseKey: string }): string => subject ?? caseKey
