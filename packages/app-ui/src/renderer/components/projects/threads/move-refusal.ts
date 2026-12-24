import type { MoveToThreadTargets } from '@nexgile/shared/threads/review'

/**
 * The refusal that still holds once another project is picked in **Move This Chat to a Thread**.
 * One about the chat or its folder holds for every project; one that a project gave ("it is
 * paused") says nothing about the next one, so it leaves with the pick.
 */
export function refusalAfterPick(targets: Pick<MoveToThreadTargets, 'refusal'>, shown: string | null): string | null {
  return targets.refusal ? shown : null
}
