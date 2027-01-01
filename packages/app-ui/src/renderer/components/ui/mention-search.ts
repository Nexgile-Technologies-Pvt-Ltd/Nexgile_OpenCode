/** What the `@` menu lists for the words typed so far: skills, sources, the files that the runner found, and what was found in Specs and in the company map. */

import { FILE_SEARCH_LIMIT, rankFileMatches, searchItems, searchRelevance } from '@nexgile/shared/search'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import type { CoworkSpecsFound } from '@nexgile/shared/specs/cowork-specs'
import type { MapOffer } from '@nexgile/shared/databases'
import type { FileSearchResult } from '../../../shared/types'
import type { MentionItem, MentionSection } from './mention-menu'
import i18n from 'i18next'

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

/** So many of what was found in Specs come before the files; the others follow them. */
const SPECS_FIRST = 4

/** What was found in Specs, as items of the menu: the server ranked them. */
export function specsItems(found: readonly CoworkSpecsFound[]): MentionItem[] {
  return found.map(one => ({ id: one.text, type: one.kind === 'item' ? 'work_item' as const : 'spec_document' as const, label: one.title, found: one }))
}

/** What the company map has for it, as items of the menu: the platform ranked them. */
export function mapItems(offers: readonly MapOffer[]): MentionItem[] {
  return offers.map(one => ({ id: `${one.kind}/${one.id}`, type: 'map_entry' as const, label: one.says, ...(one.about !== null ? { description: one.about } : {}), offer: one }))
}

/** Those of `items` whose name or title has every word of the query. */
export function narrowed(items: MentionItem[], query: string): MentionItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const left = items.filter(item => words.every(word => `${item.id} ${item.label}`.toLowerCase().includes(word)))
  return left.length === items.length ? items : left
}

/**
 * The items that fit the filter: skills and sources named by it, the best of Specs, the files (both found and ranked
 * already, a word in the middle of a name included), then the rest of Specs, and skills and sources that only speak of it.
 * What the company map has comes before all of them where its section is the first one, as in the mode Data, and else after the files.
 */
export function filterSections(sections: MentionSection[], filter: string): MentionSection[] {
  if (!filter) return sections
  const lowerFilter = filter.trimEnd().toLowerCase()
  if (!lowerFilter) return sections

  const found = (id: string) => sections.filter(section => section.id === id).flatMap(section => section.items)
  const specs = found('specs')
  const map = found('map')
  const isMapFirst = sections[0]?.id === 'map'
  const others = searchItems(
    sections.filter(section => section.id !== 'files' && section.id !== 'specs' && section.id !== 'map').flatMap(section => section.items).sort((a, b) => a.label.localeCompare(b.label, shownLocale())),
    lowerFilter, item => [item.label, item.id, item.description],
  )
  const named = others.filter(item => searchRelevance(lowerFilter, item.label, item.id) > 0)
  const matchingItems = [...(isMapFirst ? map : []), ...named, ...specs.slice(0, SPECS_FIRST), ...found('files'), ...(isMapFirst ? [] : map), ...specs.slice(SPECS_FIRST), ...others.filter(item => !named.includes(item))]

  // Return as flat list in a single virtual section (headers hidden when filtering)
  if (matchingItems.length === 0) return []
  return [{ id: 'results', label: i18n.t('mentions.group.results'), items: matchingItems }]
}
