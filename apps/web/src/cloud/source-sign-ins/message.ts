/**
 * CTL-7: what the tabs of a person tell each other about their sign-ins at sources (docs/cloud/personal-sign-ins.md), and how a sign-in in a window of
 * the source ended, in words. `/oauth/done` tells the tab that waits on the channel of the other sign-ins (`system-sign-in/message.ts`), with the id of
 * the source. What was changed in a tab, such as a sign-out, goes to the others on a channel of its own, and they read their list again.
 *
 * Kept apart from the rest so that the page after a sign-in loads only this.
 */
import type { OAuthDoneResult } from '@nexgile/platform-client'

export const OWN_SIGN_INS_CHANNEL = 'nexgile-own-sign-ins'
const CHANGED = 'nexgile:own-sign-in-changed'

const FAILED = { title: 'web.systemSignIn.doneTitle.error', text: 'web.ownSignIns.done.error' } as const
export const ENDINGS: Readonly<Record<OAuthDoneResult, { title: string; text: string }>> = {
  ok: { title: 'web.systemSignIn.doneTitle.ok', text: 'web.ownSignIns.done.ok' },
  denied: { title: 'web.systemSignIn.doneTitle.denied', text: 'web.ownSignIns.done.denied' },
  error: FAILED,
  expired: { title: 'web.systemSignIn.doneTitle.expired', text: 'web.systemSignIn.done.expired' },
  wrong_account: { title: 'web.systemSignIn.doneTitle.wrongAccount', text: 'web.systemSignIn.done.wrongAccount' },
  signed_out: { title: 'web.systemSignIn.doneTitle.signedOut', text: 'web.systemSignIn.done.signedOut' },
  forbidden: FAILED,
  workspace_unavailable: FAILED,
}

type Channel = Pick<BroadcastChannel, 'postMessage' | 'close'> & { onmessage: ((event: MessageEvent) => void) | null }
type OpenChannel = (name: string) => Channel | null
const inBrowser: OpenChannel = (name) => {
  try {
    return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(name)
  } catch {
    return null
  }
}

/** To the other tabs of this browser: something about this source is not as it was. */
export function tellTabs(source: string, open: OpenChannel = inBrowser): void {
  const channel = open(OWN_SIGN_INS_CHANNEL)
  channel?.postMessage({ type: CHANGED, source })
  channel?.close()
}

/** Hears of changes in other tabs; answers how to stop. */
export function hearTabs(onChanged: (source: string) => void, open: OpenChannel = inBrowser): () => void {
  const channel = open(OWN_SIGN_INS_CHANNEL)
  if (!channel) return () => {}
  channel.onmessage = ({ data }) => {
    const { type, source } = (data ?? {}) as { type?: unknown; source?: unknown }
    if (type === CHANGED && typeof source === 'string') onChanged(source)
  }
  return () => channel.close()
}
