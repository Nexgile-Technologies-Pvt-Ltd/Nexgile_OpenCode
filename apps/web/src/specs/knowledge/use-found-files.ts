/**
 * KNW-1: the files of a project as a list without folders: what the search and the filter of the tree find by the name of a file and by
 * what it needs, and all the files of somebody who sees a part of the project only.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KnowledgeFile, KnowledgeFileNeed, KnowledgeListQuery, PlatformClient } from '@nexgile/platform-client'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { KNOWLEDGE_POLL_MS, readAgain, stillWorking } from './model'

/** Which files are shown; `unowned`: nobody is known to keep them. */
export type KnowledgeOnly = 'all' | KnowledgeFileNeed | 'unowned'

/** What is typed is asked for once the person stops for a moment. */
export const TYPING_MS = 250
const PAGE = 50

export type FoundFiles = { state: 'loading' | 'failed'; error?: unknown } | { state: 'ready'; files: readonly KnowledgeFile[]; hasMore: boolean }

function queryOf(text: string, only: KnowledgeOnly): KnowledgeListQuery {
  return { limit: PAGE, ...(text ? { query: text } : {}), ...(only === 'unowned' ? { owner: 'none' as const } : only === 'all' ? {} : { needs: only }) }
}

/** `isOn` false: nothing is asked for. `round`: another value, the files may be others now. */
export function useFoundFiles(client: Pick<PlatformClient, 'call'>, orgId: string, projectId: string, { text, only }: { text: string; only: KnowledgeOnly }, isOn: boolean, round: unknown): { found: FoundFiles; more(): void; again(): void } {
  const [found, setFound] = useState<FoundFiles>({ state: 'loading' })
  const [cursor, setCursor] = useState<string | null>(null)
  const asked = text.trim()
  const turn = useRef(0)
  const shown = useRef(0)
  shown.current = found.state === 'ready' ? found.files.length : 0

  const read = useCallback(
    (from?: string) => client.call('specs.knowledge.project.list', { params: { orgId, projectId }, query: { ...queryOf(asked, only), ...(from ? { cursor: from } : {}) } }),
    [client, orgId, projectId, asked, only],
  )
  const show = useCallback(
    async (isNew: boolean) => {
      const mine = ++turn.current
      try {
        const page = isNew ? await read() : await readAgain(read, () => shown.current)
        if (mine !== turn.current) return
        setFound({ state: 'ready', files: page.items, hasMore: page.nextCursor !== null })
        setCursor(page.nextCursor)
      } catch (error) {
        // what is there stays when it could only not be read again
        if (mine === turn.current) setFound((now) => (isNew || now.state !== 'ready' ? { state: 'failed', error } : now))
      }
    },
    [read],
  )

  const wasText = useRef(asked)
  useEffect(() => {
    if (!isOn) return
    const isTyping = wasText.current !== asked
    wasText.current = asked
    setFound({ state: 'loading' })
    const timer = setTimeout(() => void show(true), isTyping ? TYPING_MS : 0)
    return () => {
      clearTimeout(timer)
      turn.current += 1
    }
  }, [show, isOn, asked])

  const again = useCallback(() => void show(false), [show])
  const before = useRef(round)
  useEffect(() => {
    if (before.current === round) return
    before.current = round
    if (isOn) again()
  }, [round, isOn, again])
  useProjectEvents(orgId, isOn ? projectId : null, again)
  const isWaiting = isOn && found.state === 'ready' && stillWorking([...found.files])
  useEffect(() => {
    if (!isWaiting) return
    const timer = setInterval(again, KNOWLEDGE_POLL_MS)
    return () => clearInterval(timer)
  }, [isWaiting, again])

  const isReading = useRef(false)
  const more = () => {
    if (cursor === null || isReading.current) return
    isReading.current = true
    const mine = turn.current
    read(cursor)
      .then(
        (page) => {
          if (mine !== turn.current) return
          setFound((now) => {
            if (now.state !== 'ready') return now
            const had = new Set(now.files.map((f) => f.id))
            return { state: 'ready', files: [...now.files, ...page.items.filter((f) => !had.has(f.id))], hasMore: page.nextCursor !== null }
          })
          setCursor(page.nextCursor)
        },
        () => undefined,
      )
      .finally(() => {
        isReading.current = false
      })
  }
  return { found, more, again }
}
