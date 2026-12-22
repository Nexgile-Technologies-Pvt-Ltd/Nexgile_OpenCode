/** Reading a frozen release (SCP-4): what it holds, read once for the page, since nothing of it changes. */
import { useEffect, useState } from 'react'
import type { ReleaseContents } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'

export type Loaded<T> = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; value: T }

/** `call` again whenever `key` changes; an answer that comes after the next change is dropped. */
export function useLoaded<T>(key: string | null, call: () => Promise<T>): [Loaded<T>, () => void] {
  const [state, setState] = useState<{ key: string | null; value: Loaded<T> }>({ key: null, value: { status: 'loading' } })
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (key === null) return
    let live = true
    setState({ key, value: { status: 'loading' } })
    call().then(
      (value) => live && setState({ key, value: { status: 'ready', value } }),
      (error: unknown) => live && setState({ key, value: { status: 'error', error } }),
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names everything `call` reads
  }, [key, round])
  return [state.key === key ? state.value : { status: 'loading' }, () => setRound((r) => r + 1)]
}

export function useReleaseContents(client: SpecsClient, orgId: string, releaseId: string): [Loaded<ReleaseContents>, () => void] {
  return useLoaded(`${orgId}:${releaseId}`, () => client.call('specs.releases.contents', { params: { orgId, releaseId } }))
}
