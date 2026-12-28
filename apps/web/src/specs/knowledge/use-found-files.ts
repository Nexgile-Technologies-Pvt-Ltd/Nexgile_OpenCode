/**
 * KNW-1: the files of a project as a list without folders: what the search and the filter of the tree find by the name of a file and by
 * what it needs, and all the files of somebody who sees a part of the project only.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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

/** The files of one place as far as they are read. */
interface List {
  placeId: string
  files: readonly KnowledgeFile[]
  cursor: string | null
}
type Lists = { state: 'loading' } | { state: 'failed'; error: unknown } | { state: 'ready'; lists: readonly List[] }

/** `isOn` false: nothing is asked for. `areaId`: what only the person sees (KNW-3), which stands after the others. `round`: another value, the files may be others now. */
export function useFoundFiles(client: Pick<PlatformClient, 'call'>, orgId: string, projectId: string, areaId: string | null, { text, only }: { text: string; only: KnowledgeOnly }, isOn: boolean, round: unknown): { found: FoundFiles; more(): void; again(): void } {
  const [held, setHeld] = useState<Lists>({ state: 'loading' })
  const asked = text.trim()
  const turn = useRef(0)
  const shown = useRef<readonly List[]>([])
  shown.current = held.state === 'ready' ? held.lists : []
  const found = useMemo((): FoundFiles => (held.state === 'ready' ? { state: 'ready', files: held.lists.flatMap(({ files }) => files), hasMore: held.lists.some(({ cursor }) => cursor !== null) } : held), [held])

  const read = useCallback(
    (placeId: string, from?: string) => client.call('specs.knowledge.project.list', { params: { orgId, projectId: placeId }, query: { ...queryOf(asked, only), ...(from ? { cursor: from } : {}) } }),
    [client, orgId, asked, only],
  )
  const show = useCallback(
    async (isNew: boolean) => {
      const mine = ++turn.current
      try {
        const lists = await Promise.all(
          [projectId, ...(areaId ? [areaId] : [])].map(async (placeId): Promise<List> => {
            const readHere = (from?: string) => read(placeId, from)
            const page = isNew ? await readHere() : await readAgain(readHere, () => shown.current.find((one) => one.placeId === placeId)?.files.length ?? 0)
            return { placeId, files: page.items, cursor: page.nextCursor }
          }),
        )
        if (mine === turn.current) setHeld({ state: 'ready', lists })
      } catch (error) {
        // what is there stays when it could only not be read again
        if (mine === turn.current) setHeld((now) => (isNew || now.state !== 'ready' ? { state: 'failed', error } : now))
      }
    },
    [read, projectId, areaId],
  )

  const wasText = useRef(asked)
  useEffect(() => {
    if (!isOn) return
    const isTyping = wasText.current !== asked
    wasText.current = asked
    setHeld({ state: 'loading' })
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
  useProjectEvents(orgId, isOn ? areaId : null, again)
  const isWaiting = isOn && found.state === 'ready' && stillWorking([...found.files])
  useEffect(() => {
    if (!isWaiting) return
    const timer = setInterval(again, KNOWLEDGE_POLL_MS)
    return () => clearInterval(timer)
  }, [isWaiting, again])

  const isReading = useRef(false)
  const more = () => {
    const list = shown.current.find(({ cursor }) => cursor !== null)
    if (!list || isReading.current) return
    isReading.current = true
    const mine = turn.current
    read(list.placeId, list.cursor!)
      .then(
        (page) => {
          if (mine !== turn.current) return
          setHeld((now) => {
            if (now.state !== 'ready') return now
            const lists = now.lists.map((one) => {
              if (one.placeId !== list.placeId) return one
              const had = new Set(one.files.map((f) => f.id))
              return { ...one, files: [...one.files, ...page.items.filter((f) => !had.has(f.id))], cursor: page.nextCursor }
            })
            return { state: 'ready', lists }
          })
        },
        () => undefined,
      )
      .finally(() => {
        isReading.current = false
      })
  }
  return { found, more, again }
}
