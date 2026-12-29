/** The one way through the open flags of a page, for the card beside the text (PGE-6) and the bar under it (LIV-5). */
import { useSyncExternalStore } from 'react'
import { useFlag } from '../../../shell/flags'
import { platform } from '../../../shell/platform'
import { useDocumentFrame } from '../../editor/DocumentFrame'
import type { SpecDocumentContext } from '../../editor/registries'
import { openThread } from '../attach'
import type { CommentStore } from '../store'
import { mayWalk, walkStoreFor } from './useWalk'

/** Whether the person is asked one question after another; whoever is not, is shown the thread. */
export const useHasWalk = (ctx: SpecDocumentContext): boolean => useFlag('specs.suggestion_answers', ctx.guest ? null : ctx.orgId) && mayWalk(ctx)

export interface GoThrough {
  /** The questions stand beside the text already. */
  isWalking: boolean
  /** `threadId`: the flag that is shown to whoever is not asked. */
  go(threadId: string): Promise<void>
}

export function useGoThrough(ctx: SpecDocumentContext, comments: CommentStore): GoThrough {
  const reveal = useDocumentFrame()?.reveal
  const walk = walkStoreFor(platform, comments)
  const isWalking = useSyncExternalStore(walk.subscribe, () => walk.snapshot().isOpen, () => false)
  const hasWalk = useHasWalk(ctx)
  const go = async (threadId: string) => {
    if (!hasWalk) return openThread(comments, threadId)
    reveal?.('comments')
    await walk.start()
  }
  return { isWalking, go }
}
