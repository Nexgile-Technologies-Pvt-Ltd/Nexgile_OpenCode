/**
 * The sign-in by email of `/sign-in` and `/sign-up` (ADR 0013): an email field and "Continue with email", then the
 * code of 8 digits the email brings, "Send a new code" and "Use another email". A first sign-in makes the account, so
 * both pages use this form.
 *
 * - An address of an organisation that signs in through its own identity provider goes there (PLT-18).
 *   Back here within minutes they did not get in there: then the form offers the code as well, for the owners' way in
 *   past a broken provider (PLT-18's break-glass).
 * - The email's button opens `/sign-in#code=<code>`: the form takes the code out of the address bar and signs in at
 *   once. A link opened in another browser than the one that asked says so and asks for a new code here.
 * - A sign-in that is refused (the beta list, sign-ups closed, a suspended account) goes to `/sign-in?error=<code>`,
 *   which shows PLT-03's message for it.
 * - After the sign-in the page loads again at `returnTo`, so the tab reads its session from the start.
 * - While the code step waits, coming back to the tab reads the session again: someone who signed in through the
 *   email's button in another tab goes on here too.
 *
 * Every field has its label, a problem is linked to its field (`aria-describedby`) and takes the focus, the form's
 * problems are read out (`role="alert"`), and it works with the keyboard alone.
 */
import { EMAIL_SIGN_IN_CODE_LENGTH } from '@nexgile/platform-client'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useFragmentLinks } from '../shell/fragment-link'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { useSession } from '../shell/session'
import { cleanCode, codeProblemKey, companySignInAgain, isCompleteCode, looksLikeEmail, refusalPath, startEmailSignIn, takeCodeFromHash, verifyEmailCode, type StartOutcome, type VerifyOutcome } from './email-sign-in'
import { Notice, PrimaryButton, SecondaryButton, TextField } from './page-parts'

export type EmailSignInStep = 'email' | 'code'

export interface EmailSignInProps {
  returnTo: string
  /** The page's main way in (no account sign-in beside it): its button is the primary one. */
  primary: boolean
  /** The text under the email field. */
  hint: string
  /** The address of whoever signs in again: in the field until they type another. */
  knownEmail?: string | null
  /** Told when the form shows the email or the code step, so the page hides its other ways in at the code. */
  onStep?: (step: EmailSignInStep) => void
  client?: Parameters<typeof startEmailSignIn>[0]
}

type Busy = 'sending' | 'resending' | 'checking' | 'sso' | 'leaving' | null

const LINK = 'text-label-sm text-accent underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-sm'

export function EmailSignIn({ returnTo, primary, hint, knownEmail, onStep, client = platform }: EmailSignInProps) {
  const { t } = useTranslation()
  const id = useId()
  const { refresh } = useSession()
  const [step, setStep] = useState<EmailSignInStep>('email')
  const [typed, setEmail] = useState<string | null>(null)
  const email = typed ?? knownEmail ?? ''
  /** The address the code went to; null at the code step of the email's button, which names none. */
  const [sentTo, setSentTo] = useState<{ email: string; minutes: number } | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState<Busy>(null)
  const [emailError, setEmailError] = useState<string | null>(null)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  /** The company's sign-in an address belongs to, while the person chooses between it and a code. */
  const [company, setCompany] = useState<{ url: string; email: string } | null>(null)
  const emailField = useRef<HTMLInputElement>(null)
  const codeField = useRef<HTMLInputElement>(null)
  const tookHash = useRef(false)
  const focusNext = useRef<EmailSignInStep | null>(null)

  const show = (next: EmailSignInStep) => {
    focusNext.current = next
    setStep(next)
    onStep?.(next)
  }

  // The field of the step that just appeared takes the focus (and a field with a problem keeps it)
  useEffect(() => {
    if (focusNext.current !== step) return
    focusNext.current = null
    ;(step === 'code' ? codeField : emailField).current?.focus()
  }, [step])

  const unexpectedText = (requestId: string | undefined) => (requestId ? t('web.common.unexpectedWithId', { requestId }) : t('web.common.unexpected'))

  /** Back to the email step with nothing typed as a code; `message` says why. */
  const startOver = (message: string | null) => {
    setCode('')
    setSentTo(null)
    setCodeError(null)
    setInfo(null)
    setProblem(message)
    show('email')
  }

  const refuse = (error: Extract<StartOutcome, { kind: 'refused' }>['error']) => {
    startOver(null)
    navigateShell(refusalPath(error, returnTo), { replace: true })
  }

  const goToCompany = (url: string) => {
    setBusy('sso')
    window.location.assign(url)
  }

  // Back from the company's sign-in with the browser's button: the page shows as it was left, on its way there
  useEffect(() => {
    if (busy !== 'sso') return
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(null)
    }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [busy])

  async function ask(address: string, again: boolean, byCode = again) {
    setBusy(again ? 'resending' : 'sending')
    setCompany(null)
    setProblem(null)
    setInfo(null)
    setEmailError(null)
    setCodeError(null)
    const out = await startEmailSignIn(client, address, returnTo, { byCode })
    if (out.kind === 'sso') {
      if (!companySignInAgain()) return goToCompany(out.url)
      setBusy(null)
      setCompany({ url: out.url, email: address })
      return
    }
    setBusy(null)
    if (out.kind === 'sent') {
      setSentTo({ email: out.email, minutes: Math.max(1, Math.ceil(out.expiresInSeconds / 60)) })
      setCode('')
      if (again) setInfo(t('web.signIn.code.resent'))
      show('code')
    } else if (out.kind === 'invalidEmail') {
      if (again) startOver(null)
      setEmailError(t('web.signIn.email.invalid'))
      emailField.current?.focus()
    } else if (out.kind === 'refused') refuse(out.error)
    else if (out.kind === 'rateLimited') setProblem(t('web.common.rateLimited', { seconds: out.seconds }))
    else if (out.kind === 'sendFailed') setProblem(t('web.signIn.email.sendFailed'))
    else setProblem(unexpectedText(out.requestId))
  }

  function took(out: VerifyOutcome, fromLink: boolean) {
    if (out.kind === 'signedIn') {
      // A full load: the tab reads its session (and its CSRF token) from the start
      setBusy('leaving')
      window.location.replace(out.returnTo)
      return
    }
    setBusy(null)
    if (out.kind === 'code') {
      const { key, count } = codeProblemKey(out.reason, out.attemptsLeft)
      const message = count === undefined ? t(key) : t(key, { count })
      // A code that is over, and any code of the email's button, starts again at the email
      if (fromLink || out.reason !== 'wrong') startOver(fromLink && out.reason === 'wrong' ? t('web.signIn.code.error.no_request') : message)
      else {
        setCodeError(message)
        codeField.current?.focus()
        codeField.current?.select()
      }
    } else if (out.kind === 'refused') refuse(out.error)
    else if (out.kind === 'rateLimited') setProblem(t('web.common.rateLimited', { seconds: out.seconds }))
    else setProblem(unexpectedText(out.requestId))
  }

  async function check(value: string, fromLink: boolean) {
    setBusy('checking')
    setProblem(null)
    setInfo(null)
    setCodeError(null)
    took(await verifyEmailCode(client, value), fromLink)
  }

  // The email's button: `/sign-in#code=<code>`. Read once; the fragment leaves the address bar.
  function takeLink() {
    const fromLink = takeCodeFromHash()
    if (!fromLink || busy === 'checking') return
    setCode(fromLink)
    show('code')
    void check(fromLink, true)
  }
  useEffect(() => {
    if (tookHash.current) return
    tookHash.current = true
    takeLink()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, at the page load that carries the fragment
  }, [])
  // The email's link pasted into the tab that waits for its code changes only the fragment
  useFragmentLinks(takeLink)

  // Signed in through the email's button in another tab: this one notices when it is looked at again
  useEffect(() => {
    if (step !== 'code') return
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [step, refresh])

  function submitEmail(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!looksLikeEmail(email)) {
      setEmailError(t('web.signIn.email.invalid'))
      emailField.current?.focus()
      return
    }
    void ask(email, false)
  }

  function submitCode(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!isCompleteCode(code)) {
      setCodeError(t('web.signIn.code.incomplete', { digits: EMAIL_SIGN_IN_CODE_LENGTH }))
      codeField.current?.focus()
      return
    }
    void check(code, false)
  }

  const Submit = primary ? PrimaryButton : SecondaryButton

  if (step === 'code') {
    return (
      <form noValidate onSubmit={submitCode} className="flex flex-col gap-3" data-sign-in-code="">
        <Notice tone="info">{sentTo ? t('web.signIn.code.sent', { email: sentTo.email, minutes: sentTo.minutes }) : t('web.signIn.code.fromLink')}</Notice>
        {info && <Notice tone="info">{info}</Notice>}
        {problem && <Notice>{problem}</Notice>}
        <TextField
          ref={codeField}
          id={`${id}-code`}
          label={t('web.signIn.code.label')}
          hint={t('web.signIn.code.hint', { digits: EMAIL_SIGN_IN_CODE_LENGTH })}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          // room for the space or dash of a pasted `1234 5678`
          maxLength={EMAIL_SIGN_IN_CODE_LENGTH + 4}
          required
          aria-required="true"
          className="font-mono tracking-[0.3em]"
          value={code}
          error={codeError}
          onChange={event => setCode(cleanCode(event.target.value))}
        />
        <PrimaryButton type="submit" disabled={busy !== null} aria-busy={busy === 'checking' || busy === 'leaving' || undefined}>
          {busy === 'checking' || busy === 'leaving' ? t('web.signIn.code.checking') : t('web.signIn.code.submit')}
        </PrimaryButton>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          {sentTo && (
            <button type="button" className={LINK} disabled={busy !== null} onClick={() => void ask(sentTo.email, true)}>
              {busy === 'resending' ? t('web.signIn.email.sending') : t('web.signIn.code.resend')}
            </button>
          )}
          <button type="button" className={LINK} disabled={busy !== null} onClick={() => startOver(null)}>
            {t('web.signIn.code.changeEmail')}
          </button>
        </div>
      </form>
    )
  }

  return (
    <form noValidate onSubmit={submitEmail} className="flex flex-col gap-2" data-sign-in-email="">
      {problem && <Notice>{problem}</Notice>}
      <TextField
        ref={emailField}
        id={`${id}-email`}
        type="email"
        autoComplete="email"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={254}
        required
        aria-required="true"
        label={t('web.signIn.email.label')}
        hint={hint}
        value={email}
        error={emailError}
        onChange={event => {
          setEmail(event.target.value)
          if (emailError) setEmailError(null)
          setCompany(null)
        }}
      />
      {busy === 'sso' && <Notice tone="info">{t('web.signIn.workEmail.sso')}</Notice>}
      {company ? (
        <div className="flex flex-col gap-2" data-sign-in-company="">
          <Notice tone="info">{t('web.signIn.company.again')}</Notice>
          <Submit type="button" disabled={busy !== null} onClick={() => goToCompany(company.url)}>{t('web.signIn.company.go')}</Submit>
          <SecondaryButton disabled={busy !== null} onClick={() => void ask(company.email, false, true)}>{t('web.signIn.company.code')}</SecondaryButton>
        </div>
      ) : (
        <Submit type="submit" disabled={busy !== null} aria-busy={busy === 'sending' || undefined}>
          {busy === 'sending' ? t('web.signIn.email.sending') : t('web.signIn.email.continue')}
        </Submit>
      )}
    </form>
  )
}
