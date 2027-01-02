/**
 * What a project has of the company map (CMP-5), asked when its page opens: the line above the views would ask only after the whole package was read, which takes a while for one with
 * 1,000 entries. The line takes this answer once, and asks again when it is none, or one about another version than the page shows.
 */
import { useEffect, useRef, useState } from 'react'
import type { StudioProjectCompanyMap } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'

type Of = Pick<StudioProjectCompanyMap, 'version'>

export class EarlyAnswer<T extends Of = StudioProjectCompanyMap> {
  private asked: Promise<T | null> | null = null

  /** Asks, and gives back what stops it: then nobody gets the answer. */
  ask(read: (signal: AbortSignal) => Promise<T>): () => void {
    const stop = new AbortController()
    // why it did not work is said by whoever asks next
    const mine = read(stop.signal).catch(() => null)
    this.asked = mine
    return () => {
      stop.abort()
      if (this.asked === mine) this.asked = null
    }
  }

  /** The answer for this version of the project. Null: nobody asked, it did not work, it is about another version, or somebody has it already. */
  async take(version: number): Promise<T | null> {
    const asked = this.asked
    this.asked = null
    const found = await asked
    return found?.version === version ? found : null
  }
}

/** `isWanted` counts when the project is opened: a view that somebody goes to later asks for itself. */
export function useEarly(client: StudioClient, orgId: string, projectId: string, isWanted: boolean): EarlyAnswer {
  const [early] = useState(() => new EarlyAnswer())
  const wanted = useRef(isWanted)
  wanted.current = isWanted
  useEffect(() => {
    if (wanted.current) return early.ask((signal) => client.call('studio.companyMap.ofProject', { params: { orgId, projectId } }, { signal }))
  }, [early, client, orgId, projectId])
  return early
}
