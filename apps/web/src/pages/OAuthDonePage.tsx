/**
 * `/oauth/done` (WEB-16 step 5): where platform-api's hosted source callback sends the sign-in's popup, with
 * `?result=<result>[&source=<slug>]` and nothing else (never the code or the state).
 *
 * It tells the workspace's tabs how the sign-in ended (`BroadcastChannel('nexgile-source-oauth')`, so a waiting card
 * checks at once), says it in words, and closes itself. A window the page did not open itself (a link opened in a
 * tab, or a popup the provider moved to another browsing context group) cannot be closed by a script: the page then
 * says the tab can be closed. It needs no session: `signed_out` is one of its results.
 */
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OAUTH_DONE_TEXT_KEYS, OAUTH_DONE_TITLE_KEYS, oauthDoneResult, oauthDoneSource, SOURCE_OAUTH_CHANNEL, SOURCE_OAUTH_DONE, type SourceOAuthDoneMessage } from '../host/source-oauth-message'
import { usePageHeadingFocus } from '../shell/page-heading'
import type { ShellPageProps } from '../shell/routes'
import { PageColumn } from './page-parts'

/** How long the page waits for its own `window.close()` before it says the tab can be closed. */
export const CLOSE_GRACE_MS = 400

/** Tells the person's other tabs of the app how the sign-in ended; nothing when the browser has no channel. */
export function announceSourceOAuthDone(message: SourceOAuthDoneMessage, open: (name: string) => Pick<BroadcastChannel, 'postMessage' | 'close'> | null = defaultChannel): void {
  const channel = open(SOURCE_OAUTH_CHANNEL)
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

export default function OAuthDonePage(_props: ShellPageProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const { result, source } = useMemo(() => {
    const params = new URLSearchParams(window.location.search)
    return { result: oauthDoneResult(params.get('result')), source: oauthDoneSource(params.get('source')) }
  }, [])
  const [stillOpen, setStillOpen] = useState(false)

  useEffect(() => {
    announceSourceOAuthDone({ type: SOURCE_OAUTH_DONE, result, ...(source ? { source } : {}) })
    try {
      window.close()
    } catch {
      // Not a window this app opened
    }
    const timer = window.setTimeout(() => setStillOpen(true), CLOSE_GRACE_MS)
    return () => window.clearTimeout(timer)
  }, [result, source])

  return (
    <PageColumn>
      <div className="flex flex-col gap-3" data-oauth-done={result}>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t(OAUTH_DONE_TITLE_KEYS[result])}</h1>
        <p className="text-label-sm text-foreground/80" role={result === 'ok' ? 'status' : 'alert'}>{t(OAUTH_DONE_TEXT_KEYS[result])}</p>
        {stillOpen && <p className="text-label-sm text-foreground/70" data-oauth-done-close="">{t('web.sourceOAuth.closeTab')}</p>}
      </div>
    </PageColumn>
  )
}
