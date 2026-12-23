/**
 * RPO-6: how much of a large repository the code index holds, as the agent's tools say it: "42,000 of 90,000 files, chosen
 * by area", with the areas. The agent has to know, because a search that finds nothing there proves nothing: the other
 * files are read by path. Folder names come from the repository: each is a code span.
 */
import type { CodeIndexArea } from '@nexgile/platform-client'
import { codeSpan } from './code-span.ts'

/** Folders named in the text (the structured result has every one). */
const TEXT_AREAS = 12

const number = (n: number) => n.toLocaleString('en-US')

export interface IndexedPart {
  files: number
  /** Null when the runner did not say. */
  total: number | null
  areas: readonly CodeIndexArea[]
}

/** "42,000 of 90,000 files": how much of the repository is indexed. */
export const indexedFiles = (p: IndexedPart) => `${number(p.files)}${p.total === null ? '' : ` of ${number(p.total)}`} file${(p.total ?? p.files) === 1 ? '' : 's'}`

const area = (a: CodeIndexArea) => `${codeSpan(a.folder)} (${a.indexed < a.files ? `${number(a.indexed)} of ${number(a.files)} files` : `${number(a.files)} file${a.files === 1 ? '' : 's'}, all indexed`}${a.open ? '; open for the run that works on it' : ''})`

/** What it means for the work that some files are not in the index. */
export const NOT_FOUND_BY_SEARCH = 'The search does not find the other files: read them by path with the file tools, and never take a search without a result as proof that something is not there.'

/** What an index that holds a part of its repository means for the work, in sentences. */
export function indexedPartText(p: IndexedPart): string {
  const named = p.areas.slice(0, TEXT_AREAS).map(area)
  const more = p.areas.length - named.length
  if (more > 0) named.push(`${more} more in the structured result`)
  const which =
    named.length > 0
      ? `Chosen by area: ${named.join(', ')}, then the files nearest the repository's root.`
      : "There is not room for all of them: the files nearest the repository's root are indexed. A project admin can choose the folders that come first under Settings, Repositories."
  return `${which} ${NOT_FOUND_BY_SEARCH}`
}
