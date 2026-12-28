/**
 * KNW-2: pages inside pages, without React: where a file stands, the places that something can go to, the words for how much was deleted or
 * copied together, and those for what the server refuses in the tree.
 */
import { KNOWLEDGE_COPY_MAX_BYTES, KNOWLEDGE_COPY_MAX_ITEMS, type KnowledgeFile, type KnowledgeFolder, type KnowledgeTreeCounts, type KnowledgeTreeItem, type KnowledgeTreeRef } from '@nexgile/platform-client'
import { KNOWLEDGE_TREE_LEVELS } from '@nexgile/spec-model/knowledge-tree'
import { codeOf, detailString } from '../../shell/errors'
import { repoProblem } from '../repo/model'
import type { SpecsProblem } from '../specs-errors'
import { childrenOf, folderPath } from './folders-model'
import { knowledgeProblem } from './model'
import { isConnected, refusesIn, rulesOf } from './tree-model'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** The folder that a file is in, for people; null: the top. A page with others below it is not in the folder that holds them. */
export function standsIn(folders: readonly KnowledgeFolder[], file: Pick<KnowledgeFile, 'id' | 'folderId'>): string | null {
  const own = folders.find((f) => f.pageId === file.id)
  return own ? own.parentId : file.folderId
}

/** Whether a page that is in `folderId`, or the folder `own` that holds what is below it, can have one more below it. A folder on the last level takes pages; a page there does not. */
export const takesPage = (folders: readonly KnowledgeFolder[], { own, folderId }: { own: string | null; folderId: string | null }): boolean => {
  const rules = rulesOf(folders)
  return (own === null ? rules.refusesFirstBelow(folderId) : rules.refusesLeaf(own)) === null
}

/** "12 pages, 2 files, 1 folder". */
export function countsWords(t: Translate, { pages, files, folders }: KnowledgeTreeCounts): string {
  const some: [string, number][] = [['pages', pages], ['files', files], ['folders', folders]]
  return some.filter(([, count]) => count > 0).map(([what, count]) => t(`specs.knowledge.pages.counted.${what}`, { count })).join(', ')
}

export const countOf = ({ pages, files, folders }: KnowledgeTreeCounts): number => pages + files + folders

/** Everything but the thing itself. */
export function withoutItself({ kind }: Pick<KnowledgeTreeItem, 'kind'>, counts: KnowledgeTreeCounts): KnowledgeTreeCounts {
  const one = { page: 'pages', file: 'files', folder: 'folders' } as const
  return { ...counts, [one[kind]]: Math.max(0, counts[one[kind]] - 1) }
}

const REFUSED: Partial<Record<string, string>> = {
  cycle: 'specs.knowledge.pages.refused.cycle',
  too_deep: 'specs.knowledge.pages.refused.tooDeep',
  connected: 'specs.knowledge.pages.refused.connected',
  neighbour_moved: 'specs.knowledge.pages.refused.neighbourMoved',
  limited: 'specs.knowledge.pages.refused.limited',
  not_ready: 'specs.knowledge.pages.refused.notReady',
  hidden: 'specs.knowledge.pages.refused.hidden',
  changed: 'specs.knowledge.pages.refused.changed',
}
const LIMITS: Partial<Record<string, string>> = { knowledge_copy_items: 'specs.knowledge.pages.refused.copyItems', knowledge_copy_bytes: 'specs.knowledge.pages.refused.copyBytes' }

/** Others could open it there, so the person has to say that they may. */
export const wouldOpen = (error: unknown): boolean => codeOf(error) === 'conflict' && detailString(error, 'reason') === 'would_open'

/** Why something was not moved, copied, deleted or brought back. */
export function treeProblem(error: unknown): SpecsProblem {
  const [code, reason] = [codeOf(error), detailString(error, 'reason')]
  const refused = (code === 'conflict' || code === 'tree_invalid') && reason ? REFUSED[reason] : undefined
  if (refused) return { key: refused, values: { max: KNOWLEDGE_TREE_LEVELS } }
  if (code === 'file_is_proof') return { key: 'specs.knowledge.pages.refused.proof' }
  const limit = code === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined
  if (limit) return { key: limit, values: { max: limit === LIMITS.knowledge_copy_bytes ? KNOWLEDGE_COPY_MAX_BYTES / 1024 / 1024 : KNOWLEDGE_COPY_MAX_ITEMS } }
  return knowledgeProblem(error)
}

/** Why the zip with the pages did not come: it is made as an export is. */
export function downloadProblem(error: unknown): SpecsProblem {
  return codeOf(error) === 'limit_reached' ? { key: 'specs.knowledge.pages.downloadTooLarge' } : repoProblem(error)
}

/** Somewhere that something can go. */
export interface TreeSpot {
  under: KnowledgeTreeRef
  name: string
  /** Where it is, from the top. */
  path: string[]
  /** 1 at the top. */
  level: number
  isPage: boolean
  /** Why it cannot go there. */
  refused: 'cycle' | 'too_deep' | null
}

/** The folders, and the pages with others below them, that something may go to: from the top down, each level by name. It cannot go into itself. */
export function foldersFor(folders: readonly KnowledgeFolder[], item: Pick<KnowledgeTreeItem, 'fileId' | 'folderId'>): TreeSpot[] {
  const rules = rulesOf(folders)
  const below = (parentId: string | null, level: number): TreeSpot[] =>
    childrenOf(folders, parentId)
      .filter((folder) => folder.id !== item.folderId)
      .flatMap((folder) => [
        { under: { folderId: folder.id }, name: folder.name, path: folderPath(folders, folder.parentId), level, isPage: folder.pageId !== undefined, refused: refusesIn(rules, item, folder.id) },
        ...below(folder.id, level + 1),
      ])
  return below(null, 1)
}

/** Those of `files` that are pages with nothing below them yet: something can go below one as well. */
export function pagesFor(folders: readonly KnowledgeFolder[], item: Pick<KnowledgeTreeItem, 'fileId' | 'folderId'>, files: readonly KnowledgeFile[]): TreeSpot[] {
  const rules = rulesOf(folders)
  const withFolder = new Set(folders.map((f) => f.pageId))
  return files
    .filter((file) => file.kind === 'note' && !isConnected(file) && file.id !== item.fileId && !withFolder.has(file.id))
    .map((file) => ({ under: { fileId: file.id }, name: file.name, path: folderPath(folders, file.folderId), level: 1, isPage: true, refused: refusesIn(rules, item, file.folderId, { fileId: file.id }) }))
}
