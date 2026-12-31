/**
 * Notes that a chat does not get, because they look like an order to the agent and no person said that they are fine (WIS-7). This file knows no rule: whoever
 * reads a memory for a prompt asks here, and `tidy/use.ts` answers while the look is on. Without it every note goes along, as before.
 */

export type MemoryOf = { workspaceRootPath: string; projectSlug: string } | 'account'

let leaveOut: ((of: MemoryOf, text: string) => string) | null = null
export const setLeftOut = (rule: typeof leaveOut): void => { leaveOut = rule }
/** The text of a memory without the notes that are not followed. */
export function followedOf(of: MemoryOf, text: string): string {
  try {
    return leaveOut?.(of, text) ?? text
  } catch {
    // The notes are there to help: a mistake in the rule does not take them away
    return text
  }
}
