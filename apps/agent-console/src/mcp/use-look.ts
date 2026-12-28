/** Asks a server what it offers, over the Runtime. A newer question takes the place of an older one, and what was seen last stays until there is an answer. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client.ts'
import { useConsole } from '../state/console.tsx'
import { asked, given, type Given, type Looked, type Service, signInOf } from './words.ts'

export interface Seen {
  address: string
  /** How it was asked (`asked`). */
  how: string
  looked: Looked
}

export interface Look {
  isAsking: boolean
  seen: Seen | null
  /** Who signs in to the server of `seen`, as soon as one look has found it out. */
  service: Service | null
  /** Why there is no answer. Null as an error: no answer came. */
  failed: { error: ApiError | null } | null
}

/** The Runtime gives a server a minute. */
const LONGEST_MS = 65_000
const NEVER: Look = { isAsking: false, seen: null, service: null, failed: null }

export function useLook(area: string) {
  const { client } = useConsole()
  const [look, setLook] = useState(NEVER)
  const last = useRef<AbortController | null>(null)
  useEffect(() => () => last.current?.abort(), [])

  const run = useCallback(async (address: string, how: (looked: Looked) => string, ask: (options: { signal: AbortSignal; timeoutMs: number }) => Promise<Looked>): Promise<Looked | null> => {
    last.current?.abort()
    const own = new AbortController()
    last.current = own
    setLook((before) => ({ ...before, isAsking: true, failed: null }))
    try {
      const looked = await ask({ signal: own.signal, timeoutMs: LONGEST_MS })
      if (own.signal.aborted) return null
      setLook((before) => ({ isAsking: false, failed: null, seen: { address, how: how(looked), looked }, service: looked.service ?? (before.seen?.address === address ? before.service : null) }))
      return looked
    } catch (error) {
      if (!own.signal.aborted) setLook((before) => ({ ...before, isAsking: false, failed: { error: error instanceof ApiError ? error : null } }))
      return null
    }
  }, [])

  return {
    look,
    /** One that nobody has saved. `all` null: the Runtime finds out how it signs in. */
    lookAt: useCallback(
      (address: string, all: Given | null, service: Service | null) =>
        run(address, (looked) => asked(all ?? given(looked.way), looked.service ?? service), (options) => client('mcp_servers.look', { params: { area }, body: { address, signIn: all && signInOf(all, service) } }, options)),
      [area, client, run],
    ),
    /** One that is saved, with what it signs in with. */
    lookAgain: useCallback((connection: string, address: string) => run(address, () => '', (options) => client('mcp_servers.look_again', { params: { area, connection } }, options)), [area, client, run]),
  }
}
