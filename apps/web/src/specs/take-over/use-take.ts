/**
 * BIG-3: many pages with one press, and one press to take them back. The server does the work, so this asks how far it is until it is over;
 * whoever opens the list meanwhile, or in another tab, sees the same press (`PagesToTake.take`).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createIdempotencyKey, type PagesToTake, type PageTake, type PageToTake } from '@nexgile/platform-client'
import { announceAppliedProposal } from '../agent/chat/applied'
import { chatTabs } from '../agent/chat/tabs'
import { codeOf } from '../../shell/errors'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { laterTake, takeProblem, type PageRef, type PagesOf } from './model'

/** How often it is asked how far the server is, and after how many failures in a row somebody is told that nobody answers. */
const ASK_MS = 1_000
const SLOW_MS = 5_000

export type TakeAct = 'begin' | 'undo' | 'again'

export interface ManyPages {
  take: PageTake | null
  /** The press that is on its way. */
  busy: TakeAct | null
  problem: SpecsProblem | null
  /** `withFlags`: the person saw that these have flags, and takes them along. */
  begin(pages: readonly PageRef[], opts?: { withFlags?: boolean }): Promise<void>
  undo(): Promise<void>
  again(): Promise<void>
}

export const isAtWork = (take: PageTake | null): boolean => take?.state === 'working' || take?.state === 'undoing'

export function useTake(client: SpecsClient, orgId: string, projectId: string, of: PagesOf, list: Pick<PagesToTake, 'items' | 'take'>, reload: () => void): ManyPages {
  const [own, setOwn] = useState<PageTake | null>(null)
  const [busy, setBusy] = useState<TakeAct | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const take = laterTake(own, list.take)
  const chatIds = useRef<readonly string[]>([])
  chatIds.current = [...new Set([...('chat' in of ? [of.chat] : []), ...list.items.flatMap((p) => (p.of === null && p.chatId !== null ? [p.chatId] : []))])]
  const latest = useRef(reload)
  latest.current = reload

  /** The list, the chat beside it and the other tabs show what is there by now. */
  const tell = useCallback(() => {
    latest.current()
    announceAppliedProposal({ orgId, kind: 'document' })
    for (const chatId of chatIds.current) chatTabs().tellAll({ orgId, projectId, chatId })
  }, [orgId, projectId])

  const askedFor = isAtWork(take) ? take!.id : null
  useEffect(() => {
    if (askedFor === null) return
    let isOver = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async () => {
      let next = ASK_MS
      try {
        const now = await client.call('specs.pageTakes.get', { params: { orgId, projectId, takeId: askedFor } })
        if (isOver) return
        setOwn(now)
        if (!isAtWork(now)) return
      } catch {
        // it goes on without this page; what is shown stays until somebody answers again
        next = SLOW_MS
      }
      if (!isOver) timer = setTimeout(() => void ask(), next)
    }
    timer = setTimeout(() => void ask(), ASK_MS)
    return () => {
      isOver = true
      clearTimeout(timer)
    }
  }, [askedFor, client, orgId, projectId])

  // the end of it comes from the question above or with the list, which is read again after each event of the project: whichever is first, it is told once (#2231)
  const wasAtWork = useRef(false)
  useEffect(() => {
    if (wasAtWork.current && askedFor === null) tell()
    wasAtWork.current = askedFor !== null
  }, [askedFor, tell])

  const working = useRef(false)
  const act = async (what: TakeAct, ask: (key: string) => Promise<PageTake>): Promise<void> => {
    // pressed twice, or Enter while it is on its way
    if (working.current) return
    working.current = true
    setBusy(what)
    setProblem(null)
    try {
      const now = await ask(createIdempotencyKey())
      setOwn(now)
      if (!isAtWork(now)) tell()
    } catch (error) {
      setProblem(what === 'undo' && codeOf(error) === 'forbidden' ? { key: 'specs.takeOver.all.mayNotUndo' } : takeProblem(error))
      latest.current()
    } finally {
      working.current = false
      setBusy(null)
    }
  }
  const params = { orgId, projectId }
  return {
    take,
    busy,
    problem,
    begin: (pages, { withFlags = false } = {}) =>
      act('begin', (idempotencyKey) =>
        client.call(
          'specs.pageTakes.create',
          {
            params,
            body: { of: 'sent' in of ? { sent: true } : 'run' in of ? { runId: of.run } : { chatId: of.chat, ...(of.answer ? { messageId: of.answer } : {}) }, pages: pages.map(({ messageId, proposalId }) => ({ messageId, proposalId })), ...(withFlags ? { withFlags } : {}) },
          },
          { idempotencyKey },
        ),
      ),
    undo: async () => (take ? act('undo', (idempotencyKey) => client.call('specs.pageTakes.undo', { params: { ...params, takeId: take.id } }, { idempotencyKey })) : undefined),
    again: async () => (take ? act('again', (idempotencyKey) => client.call('specs.pageTakes.again', { params: { ...params, takeId: take.id } }, { idempotencyKey })) : undefined),
  }
}
