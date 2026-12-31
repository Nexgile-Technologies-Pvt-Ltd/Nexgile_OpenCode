/** PAS-2: what a page that leads to the finished work of the past says of it: read once when the page opens, and only for whoever may do something with it. */
import { useEffect, useState } from 'react'
import type { PastWork } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { isAtWork, mayStartFirst, toTakeOver } from './model'

/**
 * `offer`: nobody had the history read yet. `reading`: it is being read, or goes on by itself. `paused`: it goes on when a person says so. `items`: so many
 * finished items wait to be taken over. `read`: it was read, and nothing waits.
 */
export type PastNext = { is: 'offer' | 'reading' | 'paused' | 'read' } | { is: 'items'; count: number } | null

export function nextOfPast(past: PastWork): PastNext {
  const { reading, allowed } = past
  if (reading === null) return mayStartFirst(past) ? { is: 'offer' } : null
  if (isAtWork(reading) || reading.pause === 'daily_limit') return { is: 'reading' }
  if (reading.state === 'paused') return { is: 'paused' }
  return allowed.includes('takeOver') ? { is: 'items', count: toTakeOver(past) } : { is: 'read' }
}

/** Null while nobody knows, and where nothing is to be said. */
export function usePastNext(isAsked: boolean, client: SpecsClient, orgId: string, projectId: string): PastNext {
  const [next, setNext] = useState<PastNext>(null)
  useEffect(() => {
    if (!isAsked) return
    let isCurrent = true
    // unread nothing is offered here: the page of the finished work has its own button
    client.call('specs.pastWork.get', { params: { orgId, projectId } }).then((past) => isCurrent && setNext(nextOfPast(past)), () => {})
    return () => {
      isCurrent = false
    }
  }, [isAsked, client, orgId, projectId])
  return next
}
