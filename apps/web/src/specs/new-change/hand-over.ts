/**
 * HLP-2: words and files that another page has already, on their way to **New change** of a project: the page where a spec begins asks for
 * the project only, and this one goes on. They stay in the memory of the tab, and are taken once.
 */
import type { ChangeWords } from './new-change'

let waiting: { projectId: string; words: ChangeWords } | null = null

export function handOverChange(projectId: string, words: ChangeWords): void {
  waiting = { projectId, words }
}

export function takeHandedOver(projectId: string): ChangeWords | null {
  const words = waiting?.projectId === projectId ? waiting.words : null
  waiting = null
  return words
}
