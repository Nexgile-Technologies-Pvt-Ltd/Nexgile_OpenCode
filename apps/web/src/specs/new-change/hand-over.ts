/**
 * HLP-2: words and files that another page has already, on their way to **New change** of a project: the page where a spec begins asks for
 * the project only, and this one goes on. They stay in the memory of the tab, and are taken once.
 */
import type { KeptWords } from './new-change'

let waiting: { projectId: string; words: KeptWords } | null = null

export function handOverChange(projectId: string, words: KeptWords): void {
  waiting = { projectId, words }
}

export function takeHandedOver(projectId: string): KeptWords | null {
  const words = waiting?.projectId === projectId ? waiting.words : null
  waiting = null
  return words
}
