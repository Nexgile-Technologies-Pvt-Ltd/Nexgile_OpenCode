/** What was done, for the page that comes after it: a branch that somebody made, or the main one after a branch went. It is said there once. */
import { navigateShell } from '../../shell/router'
import { studioProjectPath } from '../paths'

let saidFor: { id: string; words: string } | null = null

export function takeSaid(id: string): string {
  const words = saidFor?.id === id ? saidFor.words : ''
  saidFor = null
  return words
}

/** Goes to the page about Git of another branch, which says what was done. */
export function goAndSay(orgSlug: string, id: string, words: string): void {
  saidFor = { id, words }
  navigateShell(studioProjectPath(orgSlug, id, 'git'))
}
