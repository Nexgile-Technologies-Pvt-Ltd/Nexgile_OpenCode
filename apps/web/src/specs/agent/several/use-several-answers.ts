/** NXT-2: one question that several models answer, as its page keeps it: read once, and again every few seconds while they work. */
import { useEffect } from 'react'
import type { PlatformClient, SeveralAnswers } from '@nexgile/platform-client'
import { useLoaded, type Loaded } from '../../../settings/components/use-loaded'
import { isOver } from './model'

const FOLLOW_MS = 2_500

export function useSeveralAnswers(client: Pick<PlatformClient, 'call'>, orgId: string, severalId: string): { state: Loaded<SeveralAnswers>; reload(): void; refresh(): void } {
  const { state, reload, refresh } = useLoaded(`several-answers:${orgId}:${severalId}`, () => client.call('specs.severalAnswers.get', { params: { orgId, severalId } }))
  const isAtWork = state.status === 'ready' && !isOver(state.data.line)
  useEffect(() => {
    if (!isAtWork) return
    const look = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    const timer = setInterval(look, FOLLOW_MS)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [isAtWork, refresh])
  return { state, reload, refresh }
}
