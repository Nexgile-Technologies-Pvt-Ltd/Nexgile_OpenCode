/**
 * Who sent the link that somebody opened who is not signed in (QAL-1): the page of the invitation and the sign-in name them, as the email
 * did. Without an answer both say what they say without it.
 */
import { useEffect, useState } from 'react'
import type { LinkSender, PlatformClient } from '@nexgile/platform-client'
import { apart, shortName } from '../shell/display'
import { platform } from '../shell/platform'

/** `gone`: the link can no longer be used, which the person should know before they make an account for it. */
export type SenderState = { status: 'loading' } | { status: 'unknown' } | { status: 'known'; sender: LinkSender } | { status: 'gone' }
const UNKNOWN: SenderState = { status: 'unknown' }
const LOADING: SenderState = { status: 'loading' }

export async function readSender(client: Pick<PlatformClient, 'call'>, token: string): Promise<SenderState> {
  try {
    return { status: 'known', sender: await client.call('invitations.sender', { body: { token } }) }
  } catch (error) {
    return (error as { status?: unknown } | null)?.status === 404 ? { status: 'gone' } : UNKNOWN
  }
}

/** Null: there is no link, or the person is signed in and the page asks for all of it. */
export function useLinkSender(token: string | null, client: Pick<PlatformClient, 'call'> = platform): SenderState {
  const [read, setRead] = useState<{ token: string; state: SenderState } | null>(null)
  useEffect(() => {
    if (!token) return
    let isCurrent = true
    void readSender(client, token).then((state) => {
      if (isCurrent) setRead({ token, state })
    })
    return () => {
      isCurrent = false
    }
  }, [client, token])
  return !token ? UNKNOWN : read?.token === token ? read.state : LOADING
}

/** The three links that lead somebody to sign in, and how each names who sent it. */
const WORDS = {
  invite: ['web.invite.from', 'web.invite.fromOrg'],
  guest: ['web.guest.invite.from', 'web.guest.invite.fromOrg'],
  step: ['web.setupStep.from', 'web.setupStep.fromOrg'],
} as const
export type LinkKind = keyof typeof WORDS

/** With the name of the person where the platform has one. */
export const senderWords = (kind: LinkKind, { orgName, inviterName, isFirstOwner }: LinkSender): { key: string; values: Record<string, string> } => {
  const [withName, without] = WORDS[kind]
  const org = apart(shortName(orgName))
  // CTL-10: nobody sent it but whoever set the installation up
  if (isFirstOwner) return { key: 'web.invite.first.from', values: { org } }
  return inviterName ? { key: withName, values: { name: apart(shortName(inviterName)), org } } : { key: without, values: { org } }
}
