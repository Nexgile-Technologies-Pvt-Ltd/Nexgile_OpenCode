/**
 * BrowserSignInBar — the sign-in of the page's environment (BRW-12).
 *
 * After a sign-in went through (the agent typed a test account's password by name and the page
 * moved on, or the user signed in during a takeover), the bar asks "Remember this sign-in for
 * {environment}?" with Save (Replace when one is kept already) and Not now. A kept sign-in shows
 * when it was saved, or that this session opened with it, until when it is kept, and Forget.
 *
 * In the web app (WEB-08 step 4) the runner keeps the sign-in in the workspace's credential store, shared by every
 * member's browser sessions there, so the hints say that instead of the person's keychain.
 *
 * SHW-9: an Owner or Admin can share it with the whole organisation, where the host has that. A browser that opened the
 * environment with the organisation's sign-in says so, until when it holds, or that the site wanted one for this workspace alone.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { KeyRound } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { BrowserSignInInfo } from '@nexgile/shared/protocol'
import { useHostCapabilities, useMayShareSignIns, useRightsAllow } from '@/host'

interface BrowserSignInBarProps {
  signIn: BrowserSignInInfo
  onAction: (action: BrowserSignInBarAction) => Promise<void>
}
export type BrowserSignInBarAction = 'save' | 'dismiss' | 'forget' | 'share'

const BUTTON = 'flex h-7 pointer-coarse:h-11 shrink-0 items-center rounded-md px-2.5 text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground disabled:opacity-50'
const PRIMARY = 'state-overlay flex h-7 pointer-coarse:h-11 shrink-0 items-center rounded-md bg-accent-solid px-3 font-medium text-on-accent disabled:opacity-50'

export function BrowserSignInBar({ signIn, onAction }: BrowserSignInBarProps) {
  const { t, i18n } = useTranslation()
  const [busy, setBusy] = React.useState(false)
  const date = (ms: number) => new Date(ms).toLocaleDateString(i18n.resolvedLanguage)
  const ofSession = signIn.session !== 'main'
  const inWorkspace = useHostCapabilities().kind === 'web'
  const mayKeep = useRightsAllow('browser-pane:sign-in')
  const mayShare = useMayShareSignIns() && mayKeep && signIn.mayShare === true
  const run = (action: BrowserSignInBarAction) => {
    setBusy(true)
    void onAction(action).finally(() => setBusy(false))
  }

  const share = mayShare && (
    <button type="button" className={BUTTON} disabled={busy} onClick={() => run('share')} data-browser-sign-in-share="">{t('cloud.browser.signInForAll')}</button>
  )

  // CTL-3: an offer is for whoever may keep a sign-in; others see only that one is in use
  if (signIn.offer && mayKeep) {
    const replace = !!signIn.saved
    const title = replace
      ? (ofSession
          ? t('browser.signIn.offerTitleReplaceSession', { environment: signIn.environment, session: signIn.session, date: date(signIn.saved!.savedAt) })
          : t('browser.signIn.offerTitleReplace', { environment: signIn.environment, date: date(signIn.saved!.savedAt) }))
      : (ofSession
          ? t('browser.signIn.offerTitleSession', { environment: signIn.environment, session: signIn.session })
          : t('browser.signIn.offerTitle', { environment: signIn.environment }))
    return (
      <div role="region" aria-label={t('browser.signIn.region')} data-browser-sign-in="offer" className="flex shrink-0 flex-wrap items-start gap-x-2.5 gap-y-2 border-b border-subtle bg-info-tint px-3 py-2.5 text-[0.8125rem]">
        <KeyRound className="mt-0.5 size-4 shrink-0 text-secondary" aria-hidden="true" />
        <div className="min-w-0 flex-1 basis-60">
          <div className="font-medium text-foreground">{title}</div>
          <div className="text-secondary">
            {inWorkspace
              ? (replace ? t('cloud.browser.signInOfferReplaceHint') : t('cloud.browser.signInOfferHint'))
              : (replace ? t('browser.signIn.offerReplaceHint') : t('browser.signIn.offerHint'))}
          </div>
        </div>
        <div className="ms-auto flex flex-wrap items-center justify-end gap-x-1.5 gap-y-1">
          <button type="button" className={BUTTON} disabled={busy} onClick={() => run('dismiss')}>{t('browser.signIn.notNow')}</button>
          {share}
          <button type="button" className={PRIMARY} disabled={busy} onClick={() => run('save')}>
            {replace ? t('browser.signIn.replace') : t('browser.signIn.save')}
          </button>
        </div>
      </div>
    )
  }

  if (signIn.forAll && !signIn.saved) {
    return (
      <div role="region" aria-label={t('browser.signIn.region')} data-browser-sign-in="for-all" className="flex shrink-0 items-center gap-2 border-b border-subtle px-3 py-1.5 text-[0.75rem]">
        <KeyRound className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-foreground wrap-anywhere">
          {t('cloud.browser.signInOfAll', { environment: signIn.environment })}
          <span className="text-secondary"> · {signIn.forAll.endsAt === null ? t('cloud.browser.signInOwnOfAll') : t('browser.signIn.keptUntil', { date: date(signIn.forAll.endsAt) })}</span>
        </span>
      </div>
    )
  }

  if (!signIn.saved) return null
  const label = signIn.restored
    ? t('browser.signIn.restored', { environment: signIn.environment, date: date(signIn.restored.savedAt) })
    : t('browser.signIn.saved', { environment: signIn.environment, date: date(signIn.saved.savedAt) })
  return (
    <div role="region" aria-label={t('browser.signIn.region')} data-browser-sign-in="saved" className="flex shrink-0 flex-wrap items-center gap-x-2 border-b border-subtle px-3 py-1.5 text-[0.75rem]">
      <KeyRound className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
      <span className={cn('min-w-0 flex-1 truncate text-foreground', share && 'max-sm:basis-60')}>
        {label}
        <span className="text-secondary"> · {t('browser.signIn.keptUntil', { date: date(signIn.saved.expiresAt) })}</span>
      </span>
      {share}
      {mayKeep && (
        <button type="button" className={BUTTON} disabled={busy} title={inWorkspace ? t('cloud.browser.signInForgetHint') : t('browser.signIn.forgetHint')} onClick={() => run('forget')}>
          {t('browser.signIn.forget')}
        </button>
      )}
    </div>
  )
}
