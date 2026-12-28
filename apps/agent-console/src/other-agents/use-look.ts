/** Reads the card of an agent, over the Runtime. A newer question takes the place of an older one, and what was seen last stays until there is an answer. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, type CallInput } from '../api/client.ts'
import { useConsole } from '../state/console.tsx'
import type { Looked } from './words.ts'

export interface Look {
  isAsking: boolean
  /** `typed`: the address that a person asked for. The card can lie at another place of the same host. */
  seen: { typed: string; looked: Looked } | null
  /** Why there is no answer. Null as an error: no answer came. */
  failed: { error: ApiError | null } | null
}

/** The Runtime gives an agent a minute. */
const LONGEST_MS = 65_000
const NEVER: Look = { isAsking: false, seen: null, failed: null }

export function useLook(area: string) {
  const { client } = useConsole()
  const [look, setLook] = useState(NEVER)
  const last = useRef<AbortController | null>(null)
  useEffect(() => () => last.current?.abort(), [])

  const run = useCallback(async (typed: string, ask: (options: { signal: AbortSignal; timeoutMs: number }) => Promise<Looked>): Promise<Looked | null> => {
    last.current?.abort()
    const own = new AbortController()
    last.current = own
    setLook((before) => ({ ...before, isAsking: true, failed: null }))
    try {
      const looked = await ask({ signal: own.signal, timeoutMs: LONGEST_MS })
      if (own.signal.aborted) return null
      setLook({ isAsking: false, failed: null, seen: { typed, looked } })
      return looked
    } catch (error) {
      if (!own.signal.aborted) setLook((before) => ({ ...before, isAsking: false, failed: { error: error instanceof ApiError ? error : null } }))
      return null
    }
  }, [])

  return {
    look,
    /** One that nobody has saved. `signIn` null: nobody signs in. */
    lookAt: useCallback(
      (address: string, signIn: CallInput<'other_agents.look'>['body']['signIn']) => run(address, (options) => client('other_agents.look', { params: { area }, body: { address, signIn } }, options)),
      [area, client, run],
    ),
    /** One that is saved, with what it signs in with. */
    lookAgain: useCallback((connection: string, address: string) => run(address, (options) => client('other_agents.look_again', { params: { area, connection } }, options)), [area, client, run]),
  }
}
