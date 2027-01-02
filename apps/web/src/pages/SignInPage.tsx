/**
 * `/sign-in` (WEB-03 step 4): the product's name and one primary button, "Continue with your
 * Nexgile account", which starts PLT-03's sign-in (`/api/v1/auth/sign-in?returnTo=…`); "Use
 * another account" adds `prompt=select_account`. `?error=<code>` (the sign-in came back refused)
 * shows its message and the buttons again. A signed-in visitor goes on to `returnTo`.
 *
 * Until decision D4 lists other providers, the page lists none. PLT-18's single sign-on: "Sign in
 * with your work email" asks `POST /api/v1/auth/sso/discover` about the typed email; an address of a
 * domain an organisation verified and signs in through its own identity provider (`method: 'sso'`)
 * says so and goes there, any other goes to the default sign-in with the address as its hint (the
 * server routes by the hint either way, and discovery never names an organisation).
 *
 * OPS-16: `?error=not_in_beta` (a first sign-in by someone not on the beta allow-list) shows
 * `web.beta.notInBeta` and the waitlist form under it; `?error=signup_closed` says new accounts
 * cannot be made right now.
 *
 * OPS-07: `?accountDeleted=<time>` (the person just deleted their account) says so once, with the date after which
 * its data is deleted for good, and leaves the address.
 *
 * ADR 0013: the page asks `GET /api/v1/auth/methods` which sign-ins the deployment offers. With the sign-in by email
 * it shows an email field and "Continue with email" (`EmailSignIn`: a code sent to the address, and the single sign-on
 * discovery above for the typed address); it is the page's main way in when the deployment has no account server, and
 * the account buttons show only when it has one. At the code step the page shows the code form alone. `?again=1` (the
 * server's answer to a sign-in that must be recent from someone who signed in by email, or to "another account" on a
 * deployment without an account server) keeps the form for someone who is signed in, with their address in it, and
 * leaves out the account buttons: the account server refuses an address that has an account here.
 */
import { useEffect, useId, useState, type FormEvent } from 'react'
import { ArrowLeftRight, ArrowRight, ChevronRight, Mail } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SignInError, SignInMethods } from '@nexgile/platform-client/schemas/auth'
import { isPlatformPath } from '../../build/dev-proxy'
import { GUEST_INVITE_PATH } from '../guest/paths'
import { SETUP_STEP_PATH } from '../setup-step/steps'
import { accountDeletedNoticeOf, withoutAccountDeleted } from '../privacy/account-deleted'
import { formatDateTime } from '../settings/format'
import { installationWords } from '../shell/own-installation'
import { platform } from '../shell/platform'
import { safeReturnTo, signInPathFor } from '../shell/return-to'
import { withKeptHash } from '../shell/kept-hash'
import { navigateShell } from '../shell/router'
import { pendingLink } from '../shell/invite-token'
import { hasKeptTyping } from '../shell/kept-typing'
import { useKnownSession, useSession } from '../shell/session'
import { filesWait } from '../shell/unsent-files'
import { AuthCard } from './AuthCard'
import { EMAIL_STEP, EmailSignIn, useAuthFrame, type EmailSignInStep } from './EmailSignIn'
import { loadSignInMethods, looksLikeEmail } from './email-sign-in'
import { senderWords, useLinkSender, type LinkKind } from './link-sender'
import { NoCookies, useKeepsCookies } from './NoCookies'
import { Notice, OrDivider, PrimaryButton, SecondaryButton, TextField } from './page-parts'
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
  too_many: 'web.signIn.error.too_many',
  account_suspended: 'web.signIn.error.account_suspended',
  // PLT-18: single sign-on through an organisation's own identity provider
  sso_unavailable: 'web.signIn.error.sso_unavailable',
  attribute_missing: 'web.signIn.error.attribute_missing',
  seats_full: 'web.signIn.error.seats_full',
}

/** The message key for `?error=<code>`: one per PLT-03 code, `web.signIn.error.unknown` for any other. */
export function signInErrorKey(code: string | null, isSingleOrg = false): string | null {
  if (code === null) return null
  return installationWords(Object.hasOwn(SIGN_IN_ERROR_KEYS, code) ? SIGN_IN_ERROR_KEYS[code as SignInError] : 'web.signIn.error.unknown', isSingleOrg)
}

/** Goes to `returnTo`: a shell page without a reload, a platform path (`/api/…`) with one. */
export function goTo(returnTo: string): void {
  const safe = safeReturnTo(returnTo)
  if (isPlatformPath(new URL(safe, 'https://web.invalid').pathname)) window.location.replace(safe)
  else navigateShell(withKeptHash(safe), { replace: true })
}

export { looksLikeEmail }

/** Which sign-ins the deployment offers (`auth.methods`); null until it has answered. */
export function useSignInMethods(): SignInMethods | null {
  const [methods, setMethods] = useState<SignInMethods | null>(null)
  useEffect(() => {
    let live = true
    void loadSignInMethods(platform).then(answer => {
      if (live) setMethods(answer)
    })
    return () => {
      live = false
    }
  }, [])
  return methods
}

/**
 * Where "Sign in with your work email" goes (PLT-18): discovery says whether the address's organisation signs in
 * through its own provider; the sign-in start carries the address as its hint either way.
 */
export async function workEmailSignIn(email: string, returnTo: string, discover: (email: string) => Promise<{ method: 'sso' | 'default' }>): Promise<{ sso: boolean; url: string }> {
  const address = email.trim()
  let sso = false
  try {
    sso = (await discover(address)).method === 'sso'
  } catch {
    // discovery is a courtesy: the server routes the hint itself
  }
  return { sso, url: signInStartUrl(returnTo, undefined, address) }
}

/** The work email form (PLT-18 single sign-on discovery). */
function WorkEmailForm({ returnTo }: { returnTo: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [email, setEmail] = useState('')
  const [tried, setTried] = useState(false)
  const [state, setState] = useState<'idle' | 'busy' | 'sso'>('idle')
  const invalid = tried && !looksLikeEmail(email)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setTried(true)
    if (!looksLikeEmail(email) || state !== 'idle') return
    setState('busy')
    const next = await workEmailSignIn(email, returnTo, address => platform.call('sso.auth.discover', { body: { email: address } }))
    if (next.sso) setState('sso')
    window.location.assign(next.url)
  }

  return (
    <form noValidate onSubmit={event => void submit(event)} className="auth-work-email flex flex-col gap-2" data-sign-in-work-email="">
      <TextField
        id={`${id}-email`}
        type="email"
        autoComplete="email"
        label={t('web.signIn.workEmail.label')}
        inputPrefix={<Mail className="auth-mail" aria-hidden="true" size={18} />}
        placeholder={t('web.signIn.email.placeholder')}
        hint={t('web.signIn.workEmail.hint')}
        value={email}
        error={invalid ? t('web.signIn.workEmail.invalid') : null}
        onChange={event => setEmail(event.target.value)}
      />
      {state === 'sso' && <Notice tone="info">{t('web.signIn.workEmail.sso')}</Notice>}
      <PrimaryButton type="submit" disabled={state !== 'idle'}>
        {t('web.signIn.workEmail.continue')}
        <ArrowRight aria-hidden="true" size={17} />
      </PrimaryButton>
    </form>
  )
}

/** Beside who sent the link, and without a name. */
const INVITED_KEYS: Readonly<Record<LinkKind, { opens: string; hint: string }>> = {
  invite: { opens: 'web.invite.opens', hint: 'web.invite.signInHint' },
  guest: { opens: 'web.guest.invite.opens', hint: 'web.guest.invite.signInHint' },
  step: { opens: 'web.setupStep.opens', hint: 'web.setupStep.signInHint' },
}

export default function SignInPage() {
  const { t, i18n } = useTranslation()
  const { state, session } = useSession()
  const { ended, owesSignOut, signedOutLate } = useKnownSession()
  const params = new URLSearchParams(window.location.search)
  const returnTo = safeReturnTo(params.get('returnTo'))
  const methods = useSignInMethods()
  const keepsCookies = useKeepsCookies()
  // without cookies each try comes back with a reason that is not the real one
  const errorKey = keepsCookies ? signInErrorKey(params.get('error'), methods?.isSingleOrg) : null
  const notInBeta = params.get('error') === 'not_in_beta'
  const again = params.get('again') === '1'
  // From the link of an invitation, whose person may have no account yet
  const invited: LinkKind | null = returnTo === GUEST_INVITE_PATH ? 'guest' : returnTo === '/invite' ? 'invite' : returnTo === SETUP_STEP_PATH ? 'step' : null
  const [link] = useState(() => (invited ? pendingLink() : null))
  const from = useLinkSender(link)
  const sender = invited && from.status === 'known' ? senderWords(invited, from.sender) : null
  const [emailStep, setEmailStep] = useState<EmailSignInStep>(EMAIL_STEP)

  const isLater = emailStep.at !== 'email'
  const frame = useAuthFrame(emailStep, t('web.signIn.title'), t(!methods?.email ? 'web.signIn.description' : invited ? 'web.signIn.descriptionInvited' : 'web.signIn.descriptionEmail'))
  const byAccount = !!methods?.account && !(again && methods.email)
  const [accountDeleted] = useState(() => accountDeletedNoticeOf(window.location.search))
  // Shown once: the date leaves the address, so a reload or Back does not repeat it
  useEffect(() => {
    if (accountDeleted) navigateShell(withoutAccountDeleted(window.location.search), { replace: true })
  }, [accountDeleted])

  useEffect(() => {
    // A sign-in that came back refused keeps its message, even for someone still signed in. Someone who has the legal
    // documents to accept (OPS-14) goes too: the page shows the acceptance screen first
    // `again` keeps the page too: the sign-in must be a new one (ADR 0013)
    if ((state === 'signed-in' || state === 'legal') && !errorKey && !again) goTo(returnTo)
  }, [state, errorKey, returnTo, again])

  return (
    <AuthCard {...frame}>
      {accountDeleted && (
        <Notice tone="info">
          {accountDeleted.until
            ? t('web.privacy.delete.done', { date: formatDateTime(accountDeleted.until, i18n.language || 'en') })
            : t('web.privacy.delete.doneNoDate')}
        </Notice>
      )}
      {!keepsCookies && <NoCookies />}
      {errorKey && !isLater && <Notice>{t(errorKey)}</Notice>}
      {notInBeta && !isLater && <WaitlistForm />}
      {again && !isLater && !errorKey && <Notice tone="info">{t('web.signIn.again')}</Notice>}
      {owesSignOut && !isLater && !errorKey && <Notice>{t('web.signIn.notSignedOut')}</Notice>}
      {signedOutLate && !isLater && !errorKey && <Notice tone="info">{t('web.signIn.signedOutLate')}</Notice>}
      {ended && !again && !isLater && !errorKey && (
        <Notice tone="info">
          {t(hasKeptTyping() ? 'web.signIn.endedKept' : 'web.signIn.ended')}
          {filesWait() && <p className="mt-2" data-files-wait="">{t('web.signIn.endedFiles')} <a href={signInPathFor(returnTo)} target="_blank" rel="noopener" className="font-medium text-accent underline underline-offset-2">{t('web.signIn.endedFilesOpen')}</a></p>}
        </Notice>
      )}
      {invited && !isLater && !errorKey && from.status !== 'loading' && (
        <Notice tone="info">
          {sender ? <><strong className="block wrap-anywhere" data-sent-by="">{t(sender.key, sender.values)}</strong>{t(INVITED_KEYS[invited].opens)}</> : t(INVITED_KEYS[invited].hint)}
        </Notice>
      )}
      {methods?.email && <EmailSignIn returnTo={returnTo} primary knownEmail={again ? session?.user.email ?? null : null} hint={t('web.signIn.email.hint')} label={invited ? t('web.signIn.email.labelInvited') : undefined} onStep={setEmailStep} />}
      {methods?.account && !methods.email && !methods.isSingleOrg && (
        <>
          <WorkEmailForm returnTo={returnTo} />
          <OrDivider>{t('web.signIn.or')}</OrDivider>
        </>
      )}
      {byAccount && !isLater && (
        <div className="auth-accounts flex flex-col gap-2">
          <SecondaryButton className="auth-button auth-method" onClick={() => window.location.assign(signInStartUrl(returnTo))}>
            <span className="auth-method-icon"><img src="/favicon.svg" width="20" height="20" alt="" /></span>
            {t(installationWords('web.signIn.continue', methods?.isSingleOrg))}
            <ChevronRight aria-hidden="true" size={17} />
          </SecondaryButton>
          <button type="button" className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md text-label-sm font-medium text-accent hover:underline" onClick={() => window.location.assign(signInStartUrl(returnTo, 'select_account'))}>
            <ArrowLeftRight aria-hidden="true" size={15} />
            {t('web.signIn.anotherAccount')}
          </button>
        </div>
      )}
      {/* By email a first sign-in makes the account, so the page itself is the way in for somebody new */}
      {methods && !methods.email && !methods.isSingleOrg && (
        <p className="auth-alternate text-label-sm">
          {t('web.signIn.newHere')}{' '}
          <a href={returnTo === '/' ? '/sign-up' : `/sign-up?returnTo=${encodeURIComponent(returnTo)}`} className="font-semibold text-accent underline-offset-4 hover:underline">
            {t('web.signIn.signUpLink')}
          </a>
        </p>
      )}
    </AuthCard>
  )
}
