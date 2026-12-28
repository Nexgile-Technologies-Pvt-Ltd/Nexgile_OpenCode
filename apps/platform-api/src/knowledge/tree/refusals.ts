/** KNW-2 (#1941): why something may not go somewhere in the tree, as the routes answer it (409 `tree_invalid`). */
import { KNOWLEDGE_TREE_LEVELS, type TreeRefusal } from '@nexgile/spec-model/knowledge-tree'
import { ApiError } from '../../http/errors.ts'

export function treeRefusal(reason: TreeRefusal): ApiError {
  return reason === 'cycle'
    ? new ApiError('tree_invalid', 'A folder or page cannot go into itself, or into something below it.', { details: { reason } })
    : new ApiError('tree_invalid', `Folders and pages go at most ${KNOWLEDGE_TREE_LEVELS} levels deep.`, { details: { reason, max: KNOWLEDGE_TREE_LEVELS } })
}

/** Throws the refusal, if there is one. */
export function allowed(refusal: TreeRefusal | null): void {
  if (refusal) throw treeRefusal(refusal)
}
