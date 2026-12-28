/**
 * KNW-3: what a person keeps for themselves in a project ("Only you"), in words and without React: the state of such a page, why it cannot
 * be published now, the pages that a published one can go under, and what the server refused. The rules are the server's
 * (docs/specs/private-area.md).
 */
import { FEATURE_TREE_MAX_DEPTH, type FeatureTreeNode, type KnowledgeFile, type KnowledgeFolder } from '@nexgile/platform-client'
import { Lock } from 'lucide-react'
import { codeOf } from '../../../shell/errors'
import type { PageBarState } from '../../components/PageBar'
import type { SpecsProblem } from '../../specs-errors'
import { changedAt, fileState } from '../file-facts'
import { knowledgeProblem } from '../model'
import { foldersFor } from '../pages-model'
import type { PlaceRow } from '../PlaceList'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** The sign of what nobody else sees, beside its name. */
export const onlyYou = (t: Translate): PageBarState => ({ label: t('specs.knowledge.private.name'), tone: 'accent', icon: Lock })

/** What else would stand there: its kind or how it is, and when it changed. Who added it is the person themselves. */
export const privateFact = (t: Translate, file: KnowledgeFile, locale: string): string => t('specs.knowledge.private.fact', { state: fileState(t, file, locale).label, when: changedAt(file, locale) })

/** Why it cannot be published now, for the button; null: it can be tried, and the server says the rest. */
export function notPublishable(file: Pick<KnowledgeFile, 'status' | 'personalData' | 'attachedTo' | 'documentId'>): string | null {
  if (file.attachedTo) return 'specs.knowledge.private.errors.attached'
  if (file.status === 'refused') return 'specs.knowledge.private.notNow.refused'
  // the text of a page is taken as it is written, whether or not it was read since
  if (file.documentId !== null) return null
  if (file.status === 'failed') return 'specs.knowledge.private.notNow.failed'
  if (file.personalData?.state === 'held' || file.personalData?.state === 'listed') return 'specs.knowledge.private.notNow.personalData'
  return file.status === 'ready' ? null : 'specs.knowledge.private.notNow.reading'
}

const REFUSED: Readonly<Record<string, string>> = {
  not_ready: 'specs.knowledge.private.errors.notReady',
  open_suggestions: 'specs.knowledge.private.errors.openSuggestions',
  attached: 'specs.knowledge.private.errors.attached',
  too_large: 'specs.knowledge.private.errors.tooLarge',
  changed: 'specs.knowledge.private.errors.changed',
  not_private: 'specs.knowledge.private.errors.notPrivate',
  opened: 'specs.knowledge.private.errors.opened',
  in_use: 'specs.knowledge.private.errors.inUse',
  already_private: 'specs.knowledge.private.errors.alreadyPrivate',
  limited: 'specs.knowledge.private.errors.limited',
}

/** Why it was not published, kept or copied. */
export function privateProblem(error: unknown): SpecsProblem {
  const details = (error as { details?: { reason?: unknown; open?: unknown } } | null)?.details
  const reason = codeOf(error) === 'conflict' && typeof details?.reason === 'string' ? details.reason : null
  if (reason === null || !Object.hasOwn(REFUSED, reason)) return knowledgeProblem(error)
  return { key: REFUSED[reason]!, ...(typeof details?.open === 'number' ? { values: { count: details.open } } : {}) }
}

/** The folders of the project's files, and the pages there with others below them, that something new can go into. */
export const foldersOfProject = (t: Translate, folders: readonly KnowledgeFolder[], fileId: string): PlaceRow[] =>
  foldersFor(folders, { fileId, folderId: null }).map(({ under, name, path, level, isPage, refused }) => ({
    id: 'folderId' in under ? under.folderId : under.fileId, name, level, path: [...path, name].join(' / '), note: refused === null ? null : t('specs.knowledge.tree.isTooDeep'), isPage,
  }))

/** The pages of the requirements, from the top, that another one can stand under. */
export function pagesFor(t: Translate, nodes: readonly Pick<FeatureTreeNode, 'id' | 'title' | 'parentId' | 'level'>[]): PlaceRow[] {
  const ids = new Map(nodes.map((node) => [node.id, node]))
  const pathOf = (id: string): string[] => {
    const path: string[] = []
    for (let at = ids.get(id); at && path.length < nodes.length; at = at.parentId ? ids.get(at.parentId) : undefined) path.unshift(at.title)
    return path
  }
  return nodes.map(({ id, title, level }) => ({ id, name: title, level, path: pathOf(id).join(' / '), note: level >= FEATURE_TREE_MAX_DEPTH ? t('specs.knowledge.tree.isTooDeep') : null, isPage: true }))
}
