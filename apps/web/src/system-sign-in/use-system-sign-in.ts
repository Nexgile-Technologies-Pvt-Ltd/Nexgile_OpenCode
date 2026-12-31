/**
 * Signing in at a system that the agent asks for the person (docs/specs/other-systems.md, "Each person signs in"), wherever a page
 * offers it: the Knowledge page of a project, the start of a spec, and Settings, Connections. A person signs in the same way where their
 * meetings are (docs/specs/meetings-arrive.md).
 *
 * 1. A window of its own is opened empty within the person's click, for a browser allows it only there.
 * 2. platform-api says where the person signs in (`specs.systems.signIn`), and the window goes there. Was it blocked, the page shows
 *    a link to the same address.
 * 3. The system sends the person back to platform-api, which goes on to `/oauth/done`. That page says how it ended on a
 *    `BroadcastChannel` (`message.ts`) and closes itself, and the page that waits reads its list again.
 *
 * Nothing reads whether the window was closed: the system's own `Cross-Origin-Opener-Policy` may cut it off from this tab. A person
 * who closed it presses **Start over**.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { OAuthDoneResult, PlatformClient } from '@nexgile/platform-client'
import { browserSignInPopup, type SignInPopup } from '../host/sign-in-popup'
import { specsProblem, type SpecsProblem } from '../specs/specs-errors'
import { readSystemSignIn, SYSTEM_SIGN_IN_CHANNEL } from './message'

export const SYSTEM_SIGN_IN_WINDOW = 'nexgile-system-sign-in'

/** What there is to say about a sign-in: `blocked`: the browser did not open the window, so the person follows a link. */
export type SignInSaid =
  | { at: 'opening' | 'waiting' | 'leaving' }
  | { at: 'blocked'; url: string }
  | { at: 'ended'; result: OAuthDoneResult }
  | { at: 'failed'; problem: SpecsProblem }

interface Channel {
  onmessage: ((event: MessageEvent) => void) | null
  close(): void
}
export interface SignInDeps {
  /** The window, opened at once; null when the browser blocked it. */
  openPopup(): SignInPopup | null
  /** Null in a browser that has none. */
  channel(name: string): Channel | null
}
export const inBrowser: SignInDeps = {
  openPopup: () => browserSignInPopup(SYSTEM_SIGN_IN_WINDOW),
  channel(name) {
    try {
      return new BroadcastChannel(name)
    } catch {
      return null
    }
  },
}

/** An address that a window may be sent to: that of a page. */
function pageAddress(url: string): string {
  const { protocol, href } = new URL(url)
  if (protocol !== 'https:' && protocol !== 'http:') throw new Error('not the address of a page')
  return href
}

/** One sign-in, from the click to its end; null: `signal` ended the wait. `ask` answers the address where the person signs in. */
export async function signInAt(deps: SignInDeps, connectionId: string, ask: () => Promise<{ url: string }>, say: (said: SignInSaid) => void, signal: AbortSignal): Promise<OAuthDoneResult | null> {
  const popup = deps.openPopup()
  const channel = deps.channel(SYSTEM_SIGN_IN_CHANNEL)
  try {
    const end = new Promise<OAuthDoneResult | null>((resolve) => {
      signal.addEventListener('abort', () => resolve(null), { once: true })
      if (!channel) return
      channel.onmessage = ({ data }) => {
        const message = readSystemSignIn(data)
        // without a system it is one that was not known, such as one that took too long: this tab waits for it
        if (message && (message.system ?? connectionId) === connectionId) resolve(message.result)
      }
    })
    say({ at: 'opening' })
    let url: string
    try {
      url = pageAddress((await ask()).url)
    } catch (error) {
      if (!signal.aborted) popup?.close()
      throw error
    }
    if (signal.aborted) return null
    if (popup) popup.location.href = url
    say(popup ? { at: 'waiting' } : { at: 'blocked', url })
    return await end
  } finally {
    channel?.close()
  }
}

export interface SystemSignIn {
  /** What there is to say about this system now; null: nothing. */
  of(connectionId: string): SignInSaid | null
  /** Must be called within the click. `projectId`: the project whose agent asks the system; null for who connects systems. */
  signIn(connectionId: string, projectId: string | null): void
  /** Also ends a sign-in that waits. */
  signOut(connectionId: string): void
}

export interface SystemSignInOptions {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  /** The person signed in there or signed out, so what the page shows is read again before anything is said. */
  onChanged(connectionId: string, isSignedIn: boolean): Promise<void> | void
  /** Asks for the address of another kind of place than a system that the agent asks, such as where the person's meetings are. */
  askAt?(connectionId: string): Promise<{ url: string }>
}

export function useSystemSignIn({ client, orgId, onChanged, askAt }: SystemSignInOptions, deps: SignInDeps = inBrowser): SystemSignIn {
  const [now, setNow] = useState<{ id: string; said: SignInSaid } | null>(null)
  const running = useRef<AbortController | null>(null)
  const changed = useRef(onChanged)
  changed.current = onChanged
  useEffect(() => () => running.current?.abort(), [])

  const run = useCallback(async (id: string, work: (say: (said: SignInSaid) => void, signal: AbortSignal) => Promise<SignInSaid | null>) => {
    running.current?.abort()
    const mine = new AbortController()
    running.current = mine
    const say = (said: SignInSaid | null) => {
      if (!mine.signal.aborted) setNow(said && { id, said })
    }
    try {
      say(await work(say, mine.signal))
    } catch (error) {
      say({ at: 'failed', problem: specsProblem(error) })
    }
  }, [])

  const params = (connectionId: string) => ({ params: { orgId, connectionId } })
  return {
    of: id => (now?.id === id ? now.said : null),
    signIn: (id, projectId) => void run(id, async (say, signal) => {
      const result = await signInAt(deps, id, () => askAt?.(id) ?? client.call('specs.systems.signIn', { ...params(id), body: { projectId } }), say, signal)
      if (result === 'ok') await changed.current(id, true)
      return result && { at: 'ended', result }
    }),
    signOut: id => void run(id, async (say) => {
      say({ at: 'leaving' })
      await client.call('specs.systems.signOut', params(id))
      await changed.current(id, false)
      return null
    }),
  }
}
