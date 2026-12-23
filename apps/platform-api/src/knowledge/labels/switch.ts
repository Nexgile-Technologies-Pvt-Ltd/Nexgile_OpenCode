/** The kill switch `specs.knowledge_labels` (SRC-15). */
let switchedOn: (orgId: string) => boolean = () => true

/** Hands in the switch (`createDeps`): what copies and reads files asks the same one. */
export function useLabelsSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/**
 * Whether files get the labels that their sources and their own bytes name, and people give some. The rules of the labels that
 * files have hold either way: switching this off hands nothing to a model.
 */
export const labelsOn = (orgId: string): boolean => switchedOn(orgId)
