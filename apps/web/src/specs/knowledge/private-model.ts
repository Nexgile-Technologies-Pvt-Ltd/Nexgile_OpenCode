/** KNW-3: what somebody keeps for themselves, without React: what can be done with it, where it is published to, and the words for what the server refuses (docs/specs/private-area.md). */
import { FEATURE_TREE_MAX_DEPTH, isKnowledgeRecordingType, type FeatureTree, type KnowledgeFile } from '@nexgile/platform-client'
import { codeOf, detailString } from '../../shell/errors'
import type { SpecsProblem } from '../specs-errors'
import { knowledgeProblem } from './model'
import type { PlaceOption } from './PlaceChoice'

const REFUSED: Partial<Record<string, string>> = {
  not_ready: 'specs.knowledge.mine.refused.notReady',
  open_suggestions: 'specs.knowledge.mine.refused.openSuggestions',
  attached: 'specs.knowledge.mine.refused.attached',
  too_large: 'specs.knowledge.mine.refused.tooLarge',
  changed: 'specs.knowledge.mine.refused.changed',
  not_private: 'specs.knowledge.mine.refused.notPrivate',
  not_a_page: 'specs.knowledge.mine.refused.notPage',
  opened: 'specs.knowledge.mine.refused.opened',
  in_use: 'specs.knowledge.mine.refused.inUse',
  already_private: 'specs.knowledge.mine.refused.alreadyPrivate',
  limited: 'specs.knowledge.mine.refused.limited',
}

/** Why something was not published, kept private or copied. */
export function privateProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  const reason = detailString(error, 'reason')
  const refused = code === 'conflict' && reason ? REFUSED[reason] : undefined
  if (refused) return { key: refused }
  if (code === 'tree_invalid') return { key: 'specs.features.tree.refused.tooDeep', values: { max: FEATURE_TREE_MAX_DEPTH } }
  return knowledgeProblem(error)
}

/** Whether somebody can have a copy that only they see: a source says who reads what it brought, and a recording is not copied. */
export const canCopyPrivately = (file: Pick<KnowledgeFile, 'private' | 'source' | 'atSource' | 'status' | 'contentType'>): boolean =>
  !file.private && file.source === null && !file.atSource && file.status === 'ready' && !isKnowledgeRecordingType(file.contentType)

/** The requirements that a page can go under, as they stand in their tree. `tooDeep`: the words for one that holds nothing more. */
export function requirementOptions({ items }: Pick<FeatureTree, 'items'>, tooDeep: string): PlaceOption[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  const above = (parentId: string | null): string[] => {
    const parent = parentId === null ? undefined : byId.get(parentId)
    return parent ? [...above(parent.parentId), parent.title] : []
  }
  return items.map(({ id, title, parentId, level }) => ({ value: id, name: title, path: above(parentId), level, isPage: true, note: level >= FEATURE_TREE_MAX_DEPTH ? tooDeep : null }))
}
