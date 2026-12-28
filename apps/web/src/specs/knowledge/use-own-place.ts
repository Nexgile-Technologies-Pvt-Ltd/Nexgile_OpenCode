/** KNW-3: the place in which somebody keeps what only they see, in one project (docs/specs/private-area.md). It is made when they first keep something. */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PlatformClient, PrivateArea } from '@nexgile/platform-client'
import { sessionStore } from '../../shell/session'

type Client = Pick<PlatformClient, 'call'>

export interface OwnPlaceState {
  /** They can have one here. A guest, and somebody with a role on a part of the project only, cannot. */
  mayHave: boolean
  /** The id that it has for the server; null: nothing was kept yet. */
  id: string | null
  /** Its id, made now when there is none. */
  make(): Promise<string>
  /** Something was kept there, and the server made the place for it. */
  found(id: string): void
}

/** Known from the page before, so the tree does not grow a moment after it is drawn. */
const known = new Map<string, PrivateArea>()
sessionStore.subscribe(() => {
  if (sessionStore.snapshot().state === 'signed-out') known.clear()
})
const NONE: PrivateArea = { area: null, mayHave: false }

export function useOwnPlace(client: Client, orgId: string, projectId: string, isOn: boolean): OwnPlaceState {
  const key = `${sessionStore.snapshot().session?.user.id ?? ''}:${orgId}:${projectId}`
  const [answer, setAnswer] = useState({ key, now: known.get(key) ?? NONE })
  const now = isOn && answer.key === key ? answer.now : NONE
  const take = useCallback(
    (next: PrivateArea) => {
      known.set(key, next)
      setAnswer({ key, now: next })
    },
    [key],
  )
  useEffect(() => {
    if (!isOn) return
    let isHere = true
    // without an answer there is no such place on the page, and everything else works
    client.call('specs.knowledge.private.get', { params: { orgId, projectId } }).then((next) => isHere && take(next), () => undefined)
    return () => {
      isHere = false
    }
  }, [client, orgId, projectId, isOn, take])
  const make = useCallback(async () => {
    const { area } = await client.call('specs.knowledge.private.open', { params: { orgId, projectId } })
    take({ area, mayHave: true })
    return area.id
  }, [client, orgId, projectId, take])
  const id = now.area?.id ?? null
  const found = useCallback((made: string) => take({ area: { id: made }, mayHave: true }), [take])
  return useMemo(() => ({ mayHave: now.mayHave, id, make, found }), [now.mayHave, id, make, found])
}
