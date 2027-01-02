/**
 * What everybody sees of an organisation whose own key was taken away, or does not answer (CTL-9, docs/cloud/customer-keys.md): that it is so, since when, that
 * nothing is lost, and what they had typed. An Owner or Admin sees which key it is and what its cloud says, and an Owner presses **Check** once the right is given
 * back; else the platform finds out by itself within a minute, and the page comes back.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type CustomerKeyPage, memberAllows } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { dateTimeFormat } from '../format'
import { serverNow } from '../server-clock'
import { FAULT_KEYS } from '../settings/pages/customer-key/model'
import { codeOf, reasonOf, retryAfterOf } from './errors'
import { shortName } from './display'
import { keyRefusals, type KeyRefusal } from './key-refusals'
import { wordsOfGone } from './kept-typing'
import { TypedOnIt } from './WordsToCopy'
import { usePageHeadingFocus } from './page-heading'
import { platform } from './platform'
import { useShellPath } from './router'
import { useKnownSession } from './session'
import { ShellLink } from './ShellLink'
import { bySlug } from './slug-of-today'
import { spaceName } from './spaces'
import { useShellTitle } from './titles'

/** Looked at again, the page asks at most so often by itself; left open, this often. */
const ASK_AGAIN_MS = 5_000
const ASK_EVERY_MS = 30_000

export default function KeyRefusedPage({ slug, refusal }: { slug: string; refusal: KeyRefusal }) {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('web.titles.keyRefused')
  const path = useShellPath()
  const [typed] = useState(() => wordsOfGone(path))
  const { session } = useKnownSession()
  const memberships = session?.memberships ?? []
  const member = bySlug(memberships, slug)
  const orgId = member?.orgId
  const others = memberships.filter((one) => one.orgId !== orgId && !one.suspended)
  const organisation = shortName(refusal.organisation || member?.name || slug, 80)
  const since = refusal.since ? dateTimeFormat(i18n.language || 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(refusal.since)) : ''

  const askedAt = useRef(serverNow())
  // Who is no member, as a guest, asks with the page itself
  const askAgain = useCallback(async () => {
    if (!orgId || serverNow() - askedAt.current < ASK_AGAIN_MS) return
    askedAt.current = serverNow()
    await platform.call('orgs.get', { params: { orgId } }).then(() => keyRefusals.forget(slug), () => undefined)
  }, [orgId, slug])
  useEffect(() => {
    const look = () => { if (document.visibilityState === 'visible') void askAgain() }
    const timer = setInterval(look, ASK_EVERY_MS)
    window.addEventListener('online', look)
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', look)
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [askAgain])

  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-5 px-4 py-8 text-center font-sans text-foreground" data-key-refused={slug}>
      <div role="alert" className="mx-auto flex min-w-0 max-w-md flex-col gap-2 text-label-sm">
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none wrap-anywhere">{t('web.keyRefused.title', { organisation })}</h1>
        <p className="wrap-anywhere" data-key-refused-why={refusal.reason}>{t(refusal.reason === 'refused' ? 'web.keyRefused.refused' : 'web.keyRefused.noAnswer', { organisation, since })}</p>
        <p>{t('web.keyRefused.nothingLost')}</p>
        {!refusal.maySee && <p className="wrap-anywhere">{t('web.keyRefused.ask', { organisation })}</p>}
      </div>
      <PrimaryButton className="max-sm:min-h-11 pointer-coarse:min-h-11" onClick={() => keyRefusals.forget(slug)} data-refused-again="">{t('web.addressRefused.again')}</PrimaryButton>
      {refusal.maySee && orgId && <TheKey orgId={orgId} slug={slug} mayCheck={member !== undefined && memberAllows(member, 'org.customer_key.manage')} />}
      <TypedOnIt typed={typed} why={t('web.keyRefused.typed')} />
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

/** Which key it is, and what its cloud says: for whoever can put it right. */
function TheKey({ orgId, slug, mayCheck }: { orgId: string; slug: string; mayCheck: boolean }) {
  const { t } = useTranslation()
  const [page, setPage] = useState<CustomerKeyPage | null>(null)
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ key: string; seconds?: number } | null>(null)
  const isHere = useRef(true)
  useEffect(() => {
    isHere.current = true
    void platform.call('customerKey.get', { params: { orgId } }).then((one) => isHere.current && setPage(one), () => undefined)
    return () => { isHere.current = false }
  }, [orgId])
  const key = page?.key
  if (!key) return null

  const check = async () => {
    if (isBusy) return
    setBusy(true)
    setProblem(null)
    try {
      const next = await platform.call('customerKey.check', { params: { orgId }, body: { version: key.version } })
      if (!next.key?.trouble?.isLocked) return keyRefusals.forget(slug)
      if (isHere.current) setPage(next)
    } catch (error) {
      if (reasonOf(error) === 'version_conflict') void platform.call('customerKey.get', { params: { orgId } }).then((one) => isHere.current && setPage(one), () => undefined)
      else if (isHere.current) setProblem(codeOf(error) === 'rate_limited' ? { key: 'web.common.rateLimited', seconds: retryAfterOf(error) } : { key: 'web.keyRefused.checkFailed' })
    } finally {
      if (isHere.current) setBusy(false)
    }
  }
  const failed = key.check?.failed
  return (
    <section aria-labelledby="own-key-title" className="flex w-full max-w-md flex-col items-center gap-3 rounded-lg border border-border bg-background px-4 py-4 text-label-sm" data-key-refused-key="">
      <h2 id="own-key-title" className="text-label font-semibold">{t('web.keyRefused.yourKey')}</h2>
      <code dir="ltr" className="max-w-full font-mono wrap-anywhere">{key.settings.key}</code>
      <div role="status" className="flex flex-col gap-1 empty:hidden">
        {!isBusy && failed && <p data-key-refused-fault={failed.fault}>{t(FAULT_KEYS[failed.fault])}</p>}
        {!isBusy && (failed?.said ?? key.trouble?.said) && <p className="wrap-anywhere">{t('web.settings.cloudSignIn.check.says')} <bdi className="font-mono">{failed?.said ?? key.trouble?.said}</bdi></p>}
      </div>
      {problem && <p role="alert" className="text-destructive">{t(problem.key, { seconds: problem.seconds })}</p>}
      <p className="text-foreground/80">{t(mayCheck ? 'web.keyRefused.giveBack' : 'web.keyRefused.askOwner')}</p>
      {mayCheck && <SecondaryButton className="max-sm:min-h-11 pointer-coarse:min-h-11" disabled={isBusy} onClick={() => void check()} data-key-refused-check="">{t(isBusy ? 'web.settings.cloudSignIn.check.busy' : 'web.settings.ownKey.check')}</SecondaryButton>}
    </section>
  )
}
