/** After the answer to a new one got lost: whether it is there, or waits for a second administrator. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { useConsole } from '../../state/console.tsx'

export type NewOneState = 'changed' | 'waits' | null

/** `setting`: its name. `get`: asks the Runtime for it, and rejects with `not_found` when it is not there. */
export function useNewOne(area: string, setting: string, get: () => Promise<unknown>): { at: number | null; state: NewOneState; ask(): void } {
  const { client, connection } = useConsole()
  const [heard, setHeard] = useState<{ at: number; state: NewOneState } | null>(null)
  const isWanted = useRef(false)
  const ask = async (): Promise<void> => {
    isWanted.current = true
    let state: NewOneState = 'changed'
    try {
      try {
        await get()
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'not_found') return
        state = (await client('settings.proposals', { params: { area } })).proposals.some((one) => one.name === setting) ? 'waits' : null
      }
    } catch {
      // it is asked again as soon as the Runtime answers
      return
    }
    isWanted.current = false
    setHeard({ at: serverNow(), state })
  }
  const now = useRef(ask)
  now.current = ask
  useEffect(() => connection.onBack(() => void (isWanted.current && now.current())), [connection])
  return { at: heard?.at ?? null, state: heard?.state ?? null, ask: () => void ask() }
}
