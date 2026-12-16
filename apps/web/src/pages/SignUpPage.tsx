/**
 * `/sign-up` (WEB-03 step 5): the sign-in flow with `prompt=login`, and a short text that a Nexgile
 * account is made at the first sign-in. When the build sets `NEXGILE_WEB_PUBLIC_ACCOUNT_SIGNUP_URL`
 * (the account server's own registration page, decision D4), "Create a Nexgile account" opens it.
 *
 * ADR 0013: with the sign-in by email (`GET /api/v1/auth/methods`), signing up is an email field and "Continue with
 * email": the code the email brings makes the account, and the person goes on to create their organisation and
 * invite their team. The account button shows only when the deployment has an account server.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageHeadingFocus } from '../shell/page-heading'
import { safeReturnTo } from '../shell/return-to'
import { useSession } from '../shell/session'
import { EmailSignIn, type EmailSignInStep } from './EmailSignIn'
import { AuthFooter, PageColumn, PrimaryButton, SecondaryButton } from './page-parts'
import { goTo, OrDivider, signInStartUrl, useSignInMethods } from './SignInPage'

/** An http(s) address from the build's settings, or null. */
export function publicUrl(value: string | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null
  } catch {
    return null
  }
}

export default function SignUpPage() {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const { state } = useSession()
  const returnTo = safeReturnTo(new URLSearchParams(window.location.search).get('returnTo'))
  const accountSignUp = publicUrl(import.meta.env.NEXGILE_WEB_PUBLIC_ACCOUNT_SIGNUP_URL)
  const methods = useSignInMethods()
  const [emailStep, setEmailStep] = useState<EmailSignInStep>('email')
  const atCode = emailStep === 'code'
  const AccountButton = methods?.email ? SecondaryButton : PrimaryButton

  useEffect(() => {
    // OPS-14: the page shows the acceptance screen first when the legal documents are to be accepted
    if (state === 'signed-in' || state === 'legal') goTo(returnTo)
  }, [state, returnTo])

  return (
    <PageColumn className="min-h-full justify-center">
      <div className="flex flex-col gap-2 text-center">
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.signUp.title')}</h1>
        <p className="text-label-sm text-foreground/70">{methods?.email ? t('web.signUp.descriptionEmail') : t('web.signUp.description')}</p>
      </div>
      {methods?.email && <EmailSignIn returnTo={returnTo} primary hint={t('web.signUp.email.hint')} onStep={setEmailStep} />}
      {methods?.email && methods.account && !atCode && <OrDivider>{t('web.signIn.or')}</OrDivider>}
      {methods?.account && !atCode && <AccountButton onClick={() => window.location.assign(signInStartUrl(returnTo, 'login'))}>{t('web.signUp.continue')}</AccountButton>}
      {methods?.account && !atCode && accountSignUp && (
        <a href={accountSignUp} rel="noopener noreferrer" className="text-center text-label-sm text-accent underline-offset-4 hover:underline">
          {t('web.signUp.createAccount')}
        </a>
      )}
      {!atCode && (
        <p className="text-center text-label-sm text-foreground/70">
          {t('web.signUp.haveAccount')}{' '}
          <a href={returnTo === '/' ? '/sign-in' : `/sign-in?returnTo=${encodeURIComponent(returnTo)}`} className="text-accent underline-offset-4 hover:underline">{t('web.signUp.signInLink')}</a>
        </p>
      )}
      <AuthFooter />
    </PageColumn>
  )
}
