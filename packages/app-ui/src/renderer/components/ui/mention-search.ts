/** What the `@` menu lists for the words typed so far: skills, sources and the files that the runner found. */

import { FILE_SEARCH_LIMIT, rankFileMatches, searchItems, searchRelevance } from '@nexgile/shared/search'
import type { FileSearchResult } from '../../../shared/types'
import type { MentionItem, MentionSection } from './mention-menu'

/** One answer of the runner's file search, kept while the person goes on typing. */
export interface FileAnswer {
  query: string
  files: FileSearchResult[]
}

/**
 * Whether `answer` holds every file that `query` finds, so that it can be narrowed without asking again: the query only
 * grew, and the search was not cut off at its limit (in a large repository, one letter fits thousands of files).
 */
export function answersFor(answer: FileAnswer | null, query: string): boolean {
  return answer !== null && answer.files.length < FILE_SEARCH_LIMIT && query.toLowerCase().startsWith(answer.query.toLowerCase())
}

/** The files of an answer that fit the query, best first, as items of the menu. */
export function fileItems(files: readonly FileSearchResult[], query: string): MentionItem[] {
  return rankFileMatches(files, query).slice(0, 20).map(f => ({
    id: f.path,
    type: f.type === 'directory' ? 'folder' as const : 'file' as const,
    label: f.name,
    description: f.relativePath,
    file: { path: f.path, type: f.type, relativePath: f.relativePath },
  }))
}

/**
 * The items that fit the filter: skills and sources named by it, the files (found and ranked by name already, a word in
 * the middle of a name included), then skills and sources that only speak of it.
 */
export function filterSections(sections: MentionSection[], filter: string): MentionSection[] {
  if (!filter) return sections
  const lowerFilter = filter.trimEnd().toLowerCase()
  if (!lowerFilter) return sections

  const files = sections.filter(section => section.id === 'files').flatMap(section => section.items)
  const others = searchItems(
    sections.filter(section => section.id !== 'files').flatMap(section => section.items).sort((a, b) => a.label.localeCompare(b.label)),
    lowerFilter, item => [item.label, item.id, item.description],
  )
  const named = others.filter(item => searchRelevance(lowerFilter, item.label, item.id) > 0)
  const matchingItems = [...named, ...files, ...others.filter(item => !named.includes(item))]

  // Return as flat list in a single virtual section (headers hidden when filtering)
  if (matchingItems.length === 0) return []
  return [{ id: 'results', label: 'Results', items: matchingItems }]
}
