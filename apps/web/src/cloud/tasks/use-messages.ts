/** The messages of a task, a page at a time, for a search and a state (AUT-1). A letter more asks anew after a moment; an older answer never comes over a newer one. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { TaskMessage, TaskMessageState } from '@nexgile/platform-client'
import type { TaskPlace, TasksClient } from './task-page'

const TYPING_MS = 250
export const MESSAGES_PAGE = 50

interface Listed {
  messages: TaskMessage[]
  cursor: string | null
  isLoading: boolean
  error: unknown
}

export function useMessages(client: TasksClient, place: TaskPlace, q: string, state: TaskMessageState | ''): Listed & { hasMore: boolean; more(): void; again(): void; put(message: TaskMessage): void } {
  const [listed, setListed] = useState<Listed>({ messages: [], cursor: null, isLoading: true, error: null })
  const asked = useRef(0)
  const search = q.trim()
  const { orgId, workspaceId, taskId } = place

  const ask = useCallback(
    async (cursor: string | null) => {
      const mine = ++asked.current
      setListed((before) => ({ ...before, isLoading: true, error: null }))
      try {
        const answer = await client.call('tasks.messages.list', {
          params: { orgId, workspaceId, taskId },
          query: { limit: MESSAGES_PAGE, ...(cursor ? { cursor } : {}), ...(search ? { q: search } : {}), ...(state ? { state } : {}) },
        })
        if (mine !== asked.current) return
        // one that came in since moves the others down: none stands there twice
        setListed((before) => {
          const kept = cursor ? before.messages : []
          const there = new Set(kept.map((m) => m.id))
          return { messages: [...kept, ...answer.messages.filter((m) => !there.has(m.id))], cursor: answer.nextCursor, isLoading: false, error: null }
        })
      } catch (error) {
        if (mine === asked.current) setListed((before) => ({ ...before, isLoading: false, error }))
      }
    },
    [client, orgId, workspaceId, taskId, search, state],
  )

  const isFirst = useRef(true)
  useEffect(() => {
    const wait = isFirst.current ? 0 : TYPING_MS
    isFirst.current = false
    const timer = setTimeout(() => void ask(null), wait)
    const latest = asked
    return () => {
      clearTimeout(timer)
      // what is still under way was for other words
      latest.current++
    }
  }, [ask])

  // it stays where it stands, also when its state is not the one that was asked for any more
  const put = (message: TaskMessage) => setListed((before) => ({ ...before, messages: before.messages.map((m) => (m.id === message.id ? message : m)) }))

  return { ...listed, hasMore: listed.cursor !== null, put, more: () => void ask(listed.cursor), again: () => void ask(listed.messages.length > 0 && listed.error !== null ? listed.cursor : null) }
}
