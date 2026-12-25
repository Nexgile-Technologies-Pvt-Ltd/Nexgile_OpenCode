/**
 * The numbers of reads that a model has passed on (KDL-5): it has heard what was decided by them, and has said something itself. For what it said,
 * the read has a second number, `<read>~<step>`, under which it is not decided. Pure.
 */
const PASSED_ON = '~'

export const passedOnBy = (step: string): string => `${PASSED_ON}${step}`

/** The number of the read itself. */
export const readOf = (observationId: string): string => observationId.split(PASSED_ON, 1)[0]!

/** Passed on by a helper of this step. */
export const isPassedOnInside = (observationId: string, step: string): boolean => observationId.slice(readOf(observationId).length).startsWith(passedOnBy(`${step}/`))
