/**
 * What somebody sees of an organisation that is not reached from their address (CTL-4, docs/cloud/allowed-addresses.md): that it is so, from where
 * they come, whom to ask, and what they had typed. Whoever comes back into the office, or turns the VPN on, gets the page back by itself.
 *
 * An Owner can have a link sent to their own email address with which this browser is let in for an hour, so that they can repair the list. The page
 * says nothing of what the list holds.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { serverNow } from '../server-clock'
import { dateTimeFormat } from '../format'
import { addressRefusals, type Refusal } from './address-refusals'
import { codeOf, reasonOf, retryAfterOf } from './errors'
import { wordsOfGone } from './kept-typing'
import { WordsToCopy } from './WordsToCopy'
import { usePageHeadingFocus } from './page-heading'
import { platform } from './platform'
import { RefusedWords } from './RefusedWords'
import { useShellPath } from './router'
import { useKnownSession } from './session'
import { ShellLink } from './ShellLink'
import { spaceName } from './spaces'
import { useShellTitle } from './titles'

/** Looked at again, the page asks at most so often by itself. */
const ASK_AGAIN_MS = 5_000

type Sent = { state: 'no' } | { state: 'sending' } | { state: 'sent'; to: string; until: string } | { state: 'failed'; key: string; seconds?: number }

export default function AddressRefusedPage({ slug, refusal }: { slug: string; refusal: Refusal }) {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('web.titles.addressRefused')
  const path = useShellPath()
  const [typed] = useState(() => wordsOfGone(path))
  const { session } = useKnownSession()
  const memberships = session?.memberships ?? []
  const orgId = memberships.find((one) => one.slug === slug)?.orgId
  const others = memberships.filter((one) => one.slug !== slug && !one.suspended)
  const [sent, setSent] = useState<Sent>({ state: 'no' })

  const askedAt = useRef(serverNow())
  // The page comes back when the platform takes the address again. Who is no member, as a guest, asks with the page itself
  const askAgain = useCallback(async () => {
    if (!orgId || serverNow() - askedAt.current < ASK_AGAIN_MS) return
    askedAt.current = serverNow()
    await platform.call('orgs.get', { params: { orgId } }).then(() => addressRefusals.forget(slug), () => undefined)
  }, [orgId, slug])
  useEffect(() => {
    const look = () => { if (document.visibilityState === 'visible') void askAgain() }
    window.addEventListener('online', look)
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      window.removeEventListener('online', look)
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [askAgain])

  const send = async () => {
    if (!orgId || sent.state === 'sending') return
    setSent({ state: 'sending' })
    try {
      const { sentTo, expiresAt } = await platform.call('me.waysBack.send', { body: { orgId } })
      setSent({ state: 'sent', to: sentTo, until: dateTimeFormat(i18n.language || 'en', { timeStyle: 'short' }).format(new Date(expiresAt)) })
    } catch (error) {
      // let in meanwhile
      if (reasonOf(error) === 'not_refused') return addressRefusals.forget(slug)
      setSent({ state: 'failed', ...sendProblem(error) })
    }
  }

  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-5 px-4 py-8 text-center font-sans text-foreground" data-address-refused={slug}>
      <div role="alert">
        <RefusedWords {...refusal} heading={(words) => <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none wrap-anywhere">{words}</h1>} />
      </div>
      <PrimaryButton className="max-sm:min-h-11 pointer-coarse:min-h-11" onClick={() => addressRefusals.forget(slug)} data-refused-again="">{t('web.addressRefused.again')}</PrimaryButton>
      {refusal.wayBack && orgId && (
        <section aria-labelledby="way-back-title" className="flex w-full max-w-md flex-col items-center gap-3 rounded-lg border border-border bg-background px-4 py-4" data-way-back={sent.state}>
          <h2 id="way-back-title" className="text-label font-semibold">{t('web.addressRefused.wayBack.title')}</h2>
          <p className="text-label-sm text-foreground/80 wrap-anywhere">{t('web.addressRefused.wayBack.text')}</p>
          <div role="status" className="flex flex-col gap-1 text-label-sm empty:hidden">
            {sent.state === 'sent' && <p className="font-medium wrap-anywhere" data-way-back-sent="">{t('web.addressRefused.wayBack.sent', { to: sent.to, until: sent.until })}</p>}
          </div>
          {sent.state === 'failed' && <p role="alert" className="text-label-sm text-destructive wrap-anywhere" data-way-back-failed="">{t(sent.key, { seconds: sent.seconds })}</p>}
          <SecondaryButton className="max-sm:min-h-11 pointer-coarse:min-h-11" disabled={sent.state === 'sending'} onClick={() => void send()} data-way-back-send="">
            {t(sent.state === 'sending' ? 'web.addressRefused.wayBack.sending' : sent.state === 'sent' ? 'web.addressRefused.wayBack.sendAgain' : 'web.addressRefused.wayBack.send')}
          </SecondaryButton>
        </section>
      )}
      {typed.length > 0 && (
        <section aria-labelledby="typed-on-it" className="flex w-full max-w-lg flex-col gap-3 rounded-lg border border-border bg-background px-4 py-3 text-start" data-typed-on-it="">
          <h2 id="typed-on-it" className="text-label font-semibold">{t('web.keptTyping.title')}</h2>
          <p className="text-label-sm text-foreground/80">{t('web.addressRefused.typed')}</p>
          <ul className="flex flex-col gap-3">{typed.map((field, at) => <WordsToCopy key={`${at}-${field.dialog}-${field.label}`} field={field} />)}</ul>
        </section>
      )}
      {others.length > 0 && (
        <div className="flex max-w-md flex-col items-center gap-1">
          <p className="text-label-sm text-foreground/70">{t('web.suspended.otherOrgs')}</p>
          <ul className="flex flex-col items-center gap-1">
            {others.map((one) => (
              <li key={one.orgId}><ShellLink href={`/o/${encodeURIComponent(one.slug)}`} className="inline-flex items-center text-label text-accent underline-offset-4 wrap-anywhere hover:underline pointer-coarse:min-h-11">{spaceName(one, t)}</ShellLink></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function sendProblem(error: unknown): { key: string; seconds?: number } {
  const reason = reasonOf(error)
  if (reason === 'mail_comes_back' || reason === 'no_email') return { key: 'web.addressRefused.wayBack.noMail' }
  if (codeOf(error) === 'rate_limited') return { key: 'web.common.rateLimited', seconds: retryAfterOf(error) }
  return { key: 'web.addressRefused.wayBack.failed' }
}
