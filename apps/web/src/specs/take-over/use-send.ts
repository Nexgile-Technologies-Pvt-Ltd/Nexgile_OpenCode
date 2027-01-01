/** BIG-3: pages of an answer go to another person, who reads them and may take them over, and come back from there. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createIdempotencyKey, type PageToTake, type SentPages } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { pageKey, sendProblem, type PagesOf } from './model'

export interface Sent {
  count: number
  /** Null: they are with nobody else any more. */
  to: string | null
}

export interface SendPages {
  /** `to` null takes them back. Throws what the server says, for the dialog to show. */
  send(to: string | null, pages: readonly PageToTake[]): Promise<void>
  /** The same for the button of a row, which has no dialog: why it did not go stands beside it. */
  takeBack(page: PageToTake): Promise<void>
  busy: ReadonlySet<string>
  problem: { key: string; problem: SpecsProblem } | null
  /** What the last one did, for the sentence at the top. */
  said: Sent | null
}

export function useSend(client: SpecsClient, orgId: string, projectId: string, of: PagesOf, reload: () => void): SendPages {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [problem, setProblem] = useState<SendPages['problem']>(null)
  const [said, setSaid] = useState<Sent | null>(null)
  const from = JSON.stringify(of)
  useEffect(() => {
    setSaid(null)
    setProblem(null)
  }, [from])
  const latest = useRef(reload)
  latest.current = reload

  const send = useCallback(
    async (to: string | null, pages: readonly PageToTake[]) => {
      setSaid(null)
      setProblem(null)
      try {
        const now: SentPages = await client.call(
          'specs.sentPages.send',
          { params: { orgId, projectId }, body: { to, pages: pages.map(({ messageId, proposalId }) => ({ messageId, proposalId })) } },
          { idempotencyKey: createIdempotencyKey() },
        )
        setSaid({ count: to === null ? pages.length : now.sent, to: now.to?.name ?? null })
      } finally {
        latest.current()
      }
    },
    [client, orgId, projectId],
  )
  const working = useRef(new Set<string>())
  const takeBack = useCallback(
    async (page: PageToTake) => {
      const key = pageKey(page)
      if (working.current.has(key)) return
      working.current.add(key)
      setBusy(new Set(working.current))
      try {
        await send(null, [page])
      } catch (error) {
        setProblem({ key, problem: sendProblem(error) })
      } finally {
        working.current.delete(key)
        setBusy(new Set(working.current))
      }
    },
    [send],
  )
  return { send, takeBack, busy, problem, said }
}
