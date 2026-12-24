/** The value of the picker's "Create branch" row, which is no branch's name: Git refuses a space. */
export const CREATE_BRANCH_VALUE = 'create branch'

/**
 * How well a row of the branch picker fits what was typed (0 hides it). Every branch that holds the
 * typed words comes before "Create branch", so Enter on a part of a name switches to that branch
 * and never makes a second one beside it.
 */
export function rankBranchRow(value: string, query: string): number {
  if (value === CREATE_BRANCH_VALUE) return 0.01
  const name = value.toLowerCase()
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.every(word => name.includes(word))) return 0
  return name.startsWith(words[0] ?? '') ? 1 : 0.5
}
