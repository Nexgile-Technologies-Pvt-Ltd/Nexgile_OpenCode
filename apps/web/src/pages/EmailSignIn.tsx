/**
 * The sign-in by email of `/sign-in` and `/sign-up` (ADR 0013): an email field and "Continue with email", then the
 * code of 8 digits the email brings, "Send a new code" and "Use another email". A first sign-in makes the account, so
 * both pages use this form.
 *
 * - An address of an organisation that signs in through its own identity provider goes there (PLT-18). The company step
 *   shows meanwhile, with the domain that was typed: the server never names the organisation of a domain to somebody who
 *   is not signed in. Back here within minutes they did not get in there: then the step waits and offers the code as
 *   well, for the owners' way in past a broken provider (PLT-18's break-glass).
 * - "Use company single sign-on" asks the same question about the typed address and sends no code: an address without a
 *   company sign-in is told so.
 * - The email's button opens `/sign-in#code=<code>`: the form takes the code out of the address bar and signs in at
 *   once. A link opened in another browser than the one that asked says so and asks for a new code here.
 * - A sign-in that is refused (the beta list, sign-ups closed, a suspended account) goes to `/sign-in?error=<code>`,
 *   which shows PLT-03's message for it.
 * - After the sign-in the page loads again at `returnTo`, so the tab reads its session from the start.
 * - A tab that is loaded again while the code is on its way, as a phone does with one that was left for the mail app,
 *   goes on at the code.
 * - While the code step waits, coming back to the tab reads the session again: someone who signed in through the
 *   email's button in another tab goes on here too.
 *
 * Every field has its label, a problem is linked to its field (`aria-describedby`) and takes the focus, the form's
 * problems are read out (`role="alert"`), and it works with the keyboard alone.
 */
import { EMAIL_SIGN_IN_CODE_LENGTH } from '@nexgile/platform-client'
import { afterComposing } from '@nexgile/ui/after-composing'
import { ArrowRight, ChevronRight, KeyRound, Mail } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useFragmentLinks } from '../shell/fragment-link'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { useSession } from '../shell/session'
import { cleanCode, codeFromHash, codeProblemKey, codeSentBefore, companySignInAgain, domainOf, findCompanySignIn, forgetCodeSent, isCompleteCode, keepCodeSent, looksLikeEmail, refusalPath, startEmailSignIn, takeCodeFromHash, verifyEmailCode, type CodeSent, type StartOutcome, type VerifyOutcome } from './email-sign-in'
import { Notice, OrDivider, PrimaryButton, SecondaryButton, TextField } from './page-parts'

/** What the form shows now. The page around it takes its heading from here (`useAuthFrame`). */
export type EmailSignInStep =
  | { at: 'email' }
  /** `email` is null at the code of the email's button, which names no address. */
  | { at: 'code'; email: string | null }
  /** `again`: they were there a moment ago and did not get in. */
  | { at: 'company'; email: string; url: string; again: boolean }

export const EMAIL_STEP: EmailSignInStep = { at: 'email' }

/** The heading and the text under it for a step; `title` and `description` are the page's own, for its first step. */
export function useAuthFrame(step: EmailSignInStep, title: string, description: string): { title: string; description: ReactNode; step: 'start' | 'next' } {
  const { t } = useTranslation()
  if (step.at === 'email') return { title, description, step: 'start' }
  if (step.at === 'company') return { title: t('web.signIn.company.title', { domain: domainOf(step.email) }), description: t('web.signIn.company.description'), step: 'next' }
  return {
    title: t('web.entry.verify'),
    description: step.email ? <>{t('web.signIn.code.sentTo', { digits: EMAIL_SIGN_IN_CODE_LENGTH })} <strong>{step.email}</strong></> : t('web.signIn.code.fromLink'),
    step: 'next',
  }
}

export interface EmailSignInProps {
  returnTo: string
  /** The page's main way in (no account sign-in beside it): its button is the primary one. */
  primary: boolean
  /** The text under the email field. */
  hint: string
  /** Of the email field: whoever was invited may have no work address. */
  label?: string
  /** The address of whoever signs in again: in the field until they type another. */
  knownEmail?: string | null
  /** Told which step the form shows, so the page takes its heading from it and hides its other ways in after the first. */
  onStep?: (step: EmailSignInStep) => void
  client?: Parameters<typeof startEmailSignIn>[0]
}

type Busy = 'sending' | 'finding' | 'resending' | 'checking' | 'sso' | 'leaving' | null

const LINK = 'text-label-sm text-accent underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-sm'

export function EmailSignIn({ returnTo, primary, hint, label, knownEmail, onStep, client = platform }: EmailSignInProps) {
  const { t } = useTranslation()
  const id = useId()
  const { refresh } = useSession()
  // the page was loaded again while its code was on the way, and not by the email's button, which brings a code of its own
  const [before] = useState(() => (codeFromHash(window.location.hash) ? null : codeSentBefore()))
  const [step, setStep] = useState<EmailSignInStep>(before ? { at: 'code', email: before.email } : EMAIL_STEP)
  const [typed, setEmail] = useState<string | null>(null)
  const email = typed ?? knownEmail ?? ''
  /** The address the code went to; null at the code step of the email's button, which names none. */
  const [sentTo, setSentTo] = useState<CodeSent | null>(before)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState<Busy>(null)
  const [emailError, setEmailError] = useState<string | null>(null)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const emailField = useRef<HTMLInputElement>(null)
  const codeField = useRef<HTMLInputElement>(null)
  const tookHash = useRef(false)
  const companyButton = useRef<HTMLButtonElement>(null)
  const focusNext = useRef<EmailSignInStep | null>(before ? step : null)

  const show = (next: EmailSignInStep) => {
    if (next.at !== 'code') forgetCodeSent()
    focusNext.current = next
    setStep(next)
    onStep?.(next)
  }

  // The page's heading goes with the step that it begins with, before anybody sees it; whoever leaves the page needs the code no more
  useLayoutEffect(() => {
    if (before) onStep?.(step)
    return forgetCodeSent
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the step at the start
  }, [])

  // The field or button of the step that just appeared takes the focus (and a field with a problem keeps it)
  useEffect(() => {
    if (focusNext.current !== step) return
    focusNext.current = null
    const first = { email: emailField, code: codeField, company: companyButton }[step.at]
    first.current?.focus()
  }, [step])


  /** Back to the email step with nothing typed as a code; `message` says why. */
  const startOver = (message: string | null) => {
    setCode('')
    setSentTo(null)
    setCodeError(null)
    setInfo(null)
    setProblem(message)
    show(EMAIL_STEP)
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

  /** The company step for `address`; the first time in a while it goes on by itself. */
  const showCompany = (url: string, address: string) => {
    const again = companySignInAgain()
    show({ at: 'company', email: address.trim(), url, again })
    if (again) setBusy(null)
    else goToCompany(url)
  }

  const clear = () => {
    setProblem(null)
    setInfo(null)
    setEmailError(null)
    setCodeError(null)
  }

  async function ask(address: string, again: boolean, byCode = again) {
    setBusy(again ? 'resending' : 'sending')
    clear()
    const out = await startEmailSignIn(client, address, returnTo, { byCode })
    if (out.kind === 'sso') return showCompany(out.url, address)
    setBusy(null)
    if (out.kind === 'sent') {
      setSentTo(keepCodeSent(out.email, out.expiresInSeconds))
      setCode('')
      if (again) setInfo(t('web.signIn.code.resent'))
      show({ at: 'code', email: out.email })
    } else if (out.kind === 'invalidEmail') {
      if (again) startOver(null)
      setEmailError(t('web.signIn.email.invalid'))
      emailField.current?.focus()
    } else if (out.kind === 'refused') refuse(out.error)
    else if (out.kind === 'rateLimited') setProblem(t('web.common.rateLimited', { seconds: out.seconds }))
    else if (out.kind === 'sendFailed') setProblem(t('web.signIn.email.sendFailed'))
    else setProblem(t(out.words.key, out.words.values))
  }

  /** "Use company single sign-on": the typed address decides which company, and no code is sent. */
  async function askCompany() {
    if (busy) return
    clear()
    if (!looksLikeEmail(email)) {
      setEmailError(t('web.signIn.company.needsEmail'))
      emailField.current?.focus()
      return
    }
    setBusy('finding')
    const out = await findCompanySignIn(client, email, returnTo)
    if (out.kind === 'sso') return showCompany(out.url, email)
    setBusy(null)
    if (out.kind === 'none') setProblem(t('web.signIn.company.none', { domain: domainOf(email) }))
    else if (out.kind === 'rateLimited') setProblem(t('web.common.rateLimited', { seconds: out.seconds }))
    else setProblem(t(out.words.key, out.words.values))
  }

  function took(out: VerifyOutcome, fromLink: boolean) {
    if (out.kind === 'signedIn') {
      forgetCodeSent()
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
    else setProblem(t(out.words.key, out.words.values))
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
    show({ at: 'code', email: null })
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
    if (step.at !== 'code') return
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
  const isLooking = busy === 'sending' || busy === 'finding'

  if (step.at === 'company') {
    const domain = domainOf(step.email)
    return (
      <div className="flex flex-col gap-4" data-sign-in-company="">
        {step.again && <Notice tone="info">{t('web.signIn.company.again')}</Notice>}
        {problem && <Notice>{problem}</Notice>}
        <div className="overflow-hidden rounded-xl border border-border">
          <div className="flex items-center gap-3.5 px-4 py-3.5">
            <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-accent-solid text-copy font-semibold text-on-accent">{domain.charAt(0).toUpperCase()}</span>
            <div className="min-w-0">
              <p className="wrap-anywhere text-copy font-semibold">{domain}</p>
              <p className="text-label text-secondary-foreground/80">{t('web.signIn.company.own')}</p>
            </div>
          </div>
          <p className="wrap-anywhere border-t border-border bg-sunken px-4 py-2.5 text-label">{step.email}</p>
        </div>
        <PrimaryButton ref={companyButton} className="auth-button" disabled={busy !== null} aria-busy={busy === 'sso' || undefined} onClick={() => goToCompany(step.url)}>
          {busy === 'sso' ? t('web.signIn.company.going') : t('web.signIn.company.go')}
        </PrimaryButton>
        {step.again && <SecondaryButton className="auth-button" disabled={busy !== null} onClick={() => void ask(step.email, false, true)}>{t('web.signIn.company.code')}</SecondaryButton>}
        <button type="button" className={`${LINK} w-fit`} disabled={busy !== null && busy !== 'sso'} onClick={() => { setBusy(null); startOver(null) }}>{t('web.signIn.code.changeEmail')}</button>
        <p className="border-t border-border pt-4 text-label text-foreground/70">{t('web.signIn.company.help')}</p>
      </div>
    )
  }

  if (step.at === 'code') {
    return (
      <form noValidate onSubmit={submitCode} className="flex flex-col gap-3" data-sign-in-code="">
        {info && <Notice tone="info">{info}</Notice>}
        {problem && <Notice>{problem}</Notice>}
        <TextField
          ref={codeField}
          id={`${id}-code`}
          label={t('web.signIn.code.label')}
          hint={sentTo ? t('web.signIn.code.lasts', { minutes: sentTo.minutes }) : t('web.signIn.code.hint', { digits: EMAIL_SIGN_IN_CODE_LENGTH })}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          // room for the space or dash of a pasted `1234 5678`
          maxLength={EMAIL_SIGN_IN_CODE_LENGTH + 4}
          required
          aria-required="true"
          className="auth-code tabular-nums tracking-[0.12em]"
          value={code}
          error={codeError}
          {...afterComposing(setCode, cleanCode)}
        />
        <PrimaryButton type="submit" disabled={busy !== null} aria-busy={busy === 'checking' || busy === 'leaving' || undefined}>
          {busy === 'checking' || busy === 'leaving' ? t('web.signIn.code.checking') : t('web.signIn.code.submit')}
        </PrimaryButton>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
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
    <form noValidate onSubmit={submitEmail} className="auth-email flex flex-col gap-4" data-sign-in-email="">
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
        label={label ?? t('web.signIn.email.label')}
        inputPrefix={<Mail className="auth-mail" aria-hidden="true" size={18} />}
        placeholder={t('web.signIn.email.placeholder')}
        hint={hint}
        value={email}
        error={emailError}
        onChange={event => {
          setEmail(event.target.value)
          if (emailError) setEmailError(null)
        }}
      />
      <Submit type="submit" disabled={busy !== null} aria-busy={busy === 'sending' || undefined}>
        {busy === 'sending' ? t('web.signIn.email.sending') : t('web.signIn.email.continue')}
        {!busy && <ArrowRight aria-hidden="true" size={17} />}
      </Submit>
      <OrDivider>{t('web.signIn.or')}</OrDivider>
      <SecondaryButton className="auth-button auth-method" disabled={isLooking} aria-busy={busy === 'finding' || undefined} onClick={() => void askCompany()} data-sign-in-company-ask="">
        <span className="auth-method-icon"><KeyRound aria-hidden="true" size={17} strokeWidth={1.8} /></span>
        {busy === 'finding' ? t('web.signIn.company.finding') : t('web.signIn.company.ask')}
        <ChevronRight aria-hidden="true" size={17} />
      </SecondaryButton>
    </form>
  )
}
