/**
 * `/sign-in` (WEB-03 step 4): the product's name and one primary button, "Continue with your
 * Nexgile account", which starts PLT-03's sign-in (`/api/v1/auth/sign-in?returnTo=…`); "Use
 * another account" adds `prompt=select_account`. `?error=<code>` (the sign-in came back refused)
 * shows its message and the buttons again. A signed-in visitor goes on to `returnTo`.
 *
 * Until decision D4 lists other providers, the page lists none. When PLT-18 ships, the email field
 * for single sign-on discovery belongs here.
 *
 * OPS-16: `?error=not_in_beta` (a first sign-in by someone not on the beta allow-list) shows
 * `web.beta.notInBeta` and the waitlist form under it; `?error=signup_closed` says new accounts
 * cannot be made right now.
 */
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { SignInError } from '@nexgile/platform-client/schemas/auth'
import { isPlatformPath } from '../../build/dev-proxy'
import { usePageHeadingFocus } from '../shell/page-heading'
import { safeReturnTo } from '../shell/return-to'
import { navigateShell } from '../shell/router'
import { useSession } from '../shell/session'
import { AuthFooter, Notice, PageColumn, PrimaryButton, SecondaryButton } from './page-parts'
import { WaitlistForm } from './WaitlistForm'

/** PLT-03's sign-in start for `returnTo` (checked again by the server). */
export function signInStartUrl(returnTo: string, prompt?: 'login' | 'select_account', loginHint?: string): string {
  const query = new URLSearchParams({ returnTo: safeReturnTo(returnTo) })
  if (prompt) query.set('prompt', prompt)
  if (loginHint) query.set('loginHint', loginHint)
  return `/api/v1/auth/sign-in?${query.toString()}`
}

/** One message per PLT-03 sign-in error code (`/sign-in?error=<code>`). */
export const SIGN_IN_ERROR_KEYS: Readonly<Record<SignInError, string>> = {
  state_invalid: 'web.signIn.error.state_invalid',
  binding_mismatch: 'web.signIn.error.binding_mismatch',
  token_invalid: 'web.signIn.error.token_invalid',
  denied: 'web.signIn.error.denied',
  provider_error: 'web.signIn.error.provider_error',
  provider_unavailable: 'web.signIn.error.provider_unavailable',
  account_exists: 'web.signIn.error.account_exists',
  user_disabled: 'web.signIn.error.user_disabled',
  domain_not_allowed: 'web.signIn.error.domain_not_allowed',
  // OPS-16: the first sign-in of someone not on the beta allow-list (the waitlist form follows),
  // and new accounts switched off by `cloud.signup`
  not_in_beta: 'web.beta.notInBeta',
  signup_closed: 'web.signIn.error.signup_closed',
  // OPS-13: too many new accounts from one address in an hour, and an account an operator suspended
  signup_limited: 'web.signIn.error.signup_limited',
  account_suspended: 'web.signIn.error.account_suspended',
  // PLT-18: single sign-on through an organisation's own identity provider
  sso_unavailable: 'web.signIn.error.sso_unavailable',
  attribute_missing: 'web.signIn.error.attribute_missing',
  seats_full: 'web.signIn.error.seats_full',
}

/** The message key for `?error=<code>`: one per PLT-03 code, `web.signIn.error.unknown` for any other. */
export function signInErrorKey(code: string | null): string | null {
  if (code === null) return null
  return Object.hasOwn(SIGN_IN_ERROR_KEYS, code) ? SIGN_IN_ERROR_KEYS[code as SignInError] : 'web.signIn.error.unknown'
}

/** Goes to `returnTo`: a shell page without a reload, a platform path (`/api/…`) with one. */
export function goTo(returnTo: string): void {
  const safe = safeReturnTo(returnTo)
  if (isPlatformPath(new URL(safe, 'https://web.invalid').pathname)) window.location.replace(safe)
  else navigateShell(safe, { replace: true })
}

export default function SignInPage() {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const { state } = useSession()
  const params = new URLSearchParams(window.location.search)
  const returnTo = safeReturnTo(params.get('returnTo'))
  const errorKey = signInErrorKey(params.get('error'))
  const notInBeta = params.get('error') === 'not_in_beta'

  useEffect(() => {
    // A sign-in that came back refused keeps its message, even for someone still signed in
    if (state === 'signed-in' && !errorKey) goTo(returnTo)
  }, [state, errorKey, returnTo])

  return (
    <PageColumn className="min-h-full justify-center">
      <div className="flex flex-col gap-2 text-center">
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.signIn.title')}</h1>
        <p className="text-label-sm text-foreground/70">{t('web.signIn.description')}</p>
      </div>
      {errorKey && <Notice>{t(errorKey)}</Notice>}
      {notInBeta && <WaitlistForm />}
      <div className="flex flex-col gap-2">
        <PrimaryButton onClick={() => window.location.assign(signInStartUrl(returnTo))}>{t('web.signIn.continue')}</PrimaryButton>
        <SecondaryButton onClick={() => window.location.assign(signInStartUrl(returnTo, 'select_account'))}>{t('web.signIn.anotherAccount')}</SecondaryButton>
      </div>
      <p className="text-center text-label-sm text-foreground/70">
        {t('web.signIn.newHere')}{' '}
        <a href={returnTo === '/' ? '/sign-up' : `/sign-up?returnTo=${encodeURIComponent(returnTo)}`} className="text-accent underline-offset-4 hover:underline">{t('web.signIn.signUpLink')}</a>
      </p>
      <AuthFooter />
    </PageColumn>
  )
}
