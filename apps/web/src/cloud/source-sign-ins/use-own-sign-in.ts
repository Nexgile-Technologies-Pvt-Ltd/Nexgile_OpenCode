/**
 * CTL-7: a person signs in to a source with their own account, from their account, from the card of a chat or from the source's page. The window and how
 * it comes back are those of the other sign-ins (`system-sign-in/use-system-sign-in.ts`): it is opened within the click, goes to the page of the source,
 * and `/oauth/done` tells this tab how it ended. A window that was closed says nothing, so the page keeps **Start over**.
 *
 * One at a time: signing in at another source, or once more, ends the wait for the one before.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { OAuthDoneResult } from '@nexgile/platform-client'
import type { SettingsProblem } from '../../settings/settings-errors'
import { inBrowser, signInAt, type SignInDeps } from '../../system-sign-in/use-system-sign-in'
import { hearTabs, tellTabs } from './message'
import { askForPage, signOut, sourceProblem, type SignInPlace, type SourcesClient } from './model'

export type OwnSignInSaid =
  | { at: 'opening' | 'waiting' | 'leaving' }
  | { at: 'blocked'; url: string }
  | { at: 'ended'; result: OAuthDoneResult }
  | { at: 'failed'; problem: SettingsProblem }

export interface OwnSignIns {
  /** What there is to say about this source now; null: nothing. */
  of(id: string): OwnSignInSaid | null
  /** Must be called within the click. */
  signIn(place: SignInPlace): void
  /** Also ends a sign-in that waits. */
  signOut(place: SignInPlace): void
  /** They signed in with a key: what was said before is over. */
  signedIn(place: SignInPlace): Promise<void>
}

/** `onChanged`: they signed in or out, here or in another tab (`isHere` false), so what the page shows is read again before anything is said. */
export function useOwnSignIns(client: SourcesClient, onChanged: (id: string, isHere: boolean) => Promise<void> | void, deps: SignInDeps = inBrowser): OwnSignIns {
  const [now, setNow] = useState<{ id: string; said: OwnSignInSaid } | null>(null)
  const running = useRef<AbortController | null>(null)
  const changed = useRef(onChanged)
  changed.current = onChanged
  useEffect(() => {
    const stop = hearTabs((id) => void changed.current(id, false))
    return () => {
      stop()
      running.current?.abort()
    }
  }, [])

  const run = useCallback(async (id: string, work: (say: (said: OwnSignInSaid | null) => void, signal: AbortSignal) => Promise<OwnSignInSaid | null>) => {
    running.current?.abort()
    const mine = new AbortController()
    running.current = mine
    const say = (said: OwnSignInSaid | null) => {
      if (!mine.signal.aborted) setNow(said && { id, said })
    }
    try {
      say(await work(say, mine.signal))
    } catch (error) {
      say({ at: 'failed', problem: sourceProblem(error) })
    }
  }, [])
  const isChanged = async (id: string) => {
    tellTabs(id)
    await changed.current(id, true)
  }

  return {
    of: (id) => (now?.id === id ? now.said : null),
    signIn: (place) => void run(place.id, async (say, signal) => {
      const result = await signInAt(deps, place.id, () => askForPage(client, place), (said) => { if (said.at !== 'failed') say(said) }, signal)
      if (result === 'ok') await isChanged(place.id)
      return result && { at: 'ended', result }
    }),
    signOut: (place) => void run(place.id, async (say) => {
      say({ at: 'leaving' })
      await signOut(client, place)
      await isChanged(place.id)
      return null
    }),
    signedIn: async (place) => {
      running.current?.abort()
      setNow(null)
      await isChanged(place.id)
      setNow({ id: place.id, said: { at: 'ended', result: 'ok' } })
    },
  }
}
