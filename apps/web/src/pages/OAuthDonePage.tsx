/**
 * `/oauth/done` (WEB-16 step 5): where platform-api's hosted source callback sends the sign-in's popup, with
 * `?result=<result>[&source=<slug>]` and nothing else (never the code or the state).
 *
 * A person's own sign-in at a system that the agent asks for them comes here too, from the callback of those
 * (`?kind=system&result=<result>[&system=<connection id>]`, docs/specs/other-systems.md), with a channel and words of its own.
 *
 * So does a person's own sign-in at a source of their workspaces (`?kind=person-source&result=<result>[&source=<its id>]`,
 * docs/cloud/personal-sign-ins.md).
 *
 * It tells the workspace's tabs how the sign-in ended (`BroadcastChannel('nexgile-source-oauth')`, so a waiting card
 * checks at once), says it in words, and closes itself. A window the page did not open itself (a link opened in a
 * tab, or a popup the provider moved to another browsing context group) cannot be closed by a script: the page then
 * says the tab can be closed. It needs no session: `signed_out` is one of its results.
 */
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OAUTH_DONE_TEXT_KEYS, OAUTH_DONE_TITLE_KEYS, oauthDoneResult, oauthDoneSource, SOURCE_OAUTH_CHANNEL, SOURCE_OAUTH_DONE, type OAuthDoneResult, type SourceOAuthDoneMessage } from '../host/source-oauth-message'
import { ENDINGS } from '../cloud/source-sign-ins/message'
import { usePageHeadingFocus } from '../shell/page-heading'
import type { ShellPageProps } from '../shell/routes'
import { SYSTEM_SIGN_IN_CHANNEL, SYSTEM_SIGN_IN_DONE, SYSTEM_SIGN_IN_WORDS, systemOf, type SystemSignInMessage } from '../system-sign-in/message'
import { PageColumn } from './page-parts'

/** How long the page waits for its own `window.close()` before it says the tab can be closed. */
export const CLOSE_GRACE_MS = 400

type OpenChannel = (name: string) => Pick<BroadcastChannel, 'postMessage' | 'close'> | null

/** Tells the person's other tabs of the app how the sign-in ended; nothing when the browser has no channel. */
export const announceSourceOAuthDone = (message: SourceOAuthDoneMessage, open: OpenChannel = defaultChannel): void => announce(SOURCE_OAUTH_CHANNEL, message, open)

function announce(name: string, message: SourceOAuthDoneMessage | SystemSignInMessage, open: OpenChannel): void {
  const channel = open(name)
  if (!channel) return
  try {
    channel.postMessage(message)
  } finally {
    channel.close()
  }
}

function defaultChannel(name: string): BroadcastChannel | null {
  try {
    return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(name)
  } catch {
    return null
  }
}

export interface DoneSignIn {
  result: OAuthDoneResult
  /** The words of the page: a heading and a sentence. */
  title: string
  text: string
  channel: string
  message: SourceOAuthDoneMessage | SystemSignInMessage
}

/** What the page's address says: how the sign-in ended, and whose it was. */
export function doneSignIn(search: string): DoneSignIn {
  const params = new URLSearchParams(search)
  const result = oauthDoneResult(params.get('result'))
  if (params.get('kind') === 'system') {
    const system = systemOf(params.get('system'))
    return { result, ...SYSTEM_SIGN_IN_WORDS[result], channel: SYSTEM_SIGN_IN_CHANNEL, message: { type: SYSTEM_SIGN_IN_DONE, result, ...(system ? { system } : {}) } }
  }
  if (params.get('kind') === 'person-source') {
    const system = systemOf(params.get('source'))
    return { result, ...ENDINGS[result], channel: SYSTEM_SIGN_IN_CHANNEL, message: { type: SYSTEM_SIGN_IN_DONE, result, ...(system ? { system } : {}) } }
  }
  const source = oauthDoneSource(params.get('source'))
  return { result, title: OAUTH_DONE_TITLE_KEYS[result], text: OAUTH_DONE_TEXT_KEYS[result], channel: SOURCE_OAUTH_CHANNEL, message: { type: SOURCE_OAUTH_DONE, result, ...(source ? { source } : {}) } }
}

export default function OAuthDonePage(_props: ShellPageProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const done = useMemo(() => doneSignIn(window.location.search), [])
  const { result } = done
  const [stillOpen, setStillOpen] = useState(false)

  useEffect(() => {
    announce(done.channel, done.message, defaultChannel)
    try {
      window.close()
    } catch {
      // Not a window this app opened
    }
    const timer = window.setTimeout(() => setStillOpen(true), CLOSE_GRACE_MS)
    return () => window.clearTimeout(timer)
  }, [done])

  return (
    <PageColumn>
      <div className="flex flex-col gap-3" data-oauth-done={result}>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t(done.title)}</h1>
        <p className="text-label-sm text-foreground/80" role={result === 'ok' ? 'status' : 'alert'}>{t(done.text)}</p>
        {stillOpen && <p className="text-label-sm text-foreground/70" data-oauth-done-close="">{t('web.sourceOAuth.closeTab')}</p>}
      </div>
    </PageColumn>
  )
}
