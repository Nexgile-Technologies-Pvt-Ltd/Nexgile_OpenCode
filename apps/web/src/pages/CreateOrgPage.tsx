/**
 * `/orgs/new` (WEB-03 step 6): the organisation's name (said to be the company's or team's, not the person's own:
 * ADR 0014) and URL name (filled from the name until the person edits it),
 * checked as the person types and again on Create; the rules and the answers' messages are in
 * `create-org.ts`. After a failed submit, focus goes to the first field in error, under the summary of the errors
 * (WEB-12).
 */
import { Building2, LoaderCircle, Plus } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LoadingScreen } from '../shell/LoadingScreen'
import { usePageHeadingFocus } from '../shell/page-heading'
import { navigateShell, wayFromHere } from '../shell/router'
import { orgHomePath, sessionStore, useKnownSession } from '../shell/session'
import { slugFromName, SLUG_MAX_CHARS } from '../shell/slug'
import { checkName, checkSlug, CreateOrgForm, followsName, ORG_NAME_MAX, type CreateOrgProblem } from './create-org'
import { NAME_FAULT_KEYS, SLUG_FAULT_KEYS } from './create-org-messages'
import { useErrorSummary } from './error-summary'
import { RequestError } from '../notifications/RequestError'
import { Notice, PrimaryButton, SecondaryButton, TextField } from './page-parts'
import { TakeFreeSlug } from './TakeFreeSlug'
import { platform } from '../shell/platform'

const ORG_URL_PREFIX = '/o/'

/** Asked first whether the person's company leaves them this: a form that is refused at the end would be filled in for nothing. */
export default function CreateOrgPage() {
  const { t } = useTranslation()
  const { session } = useKnownSession()
  const [mayStart, setMayStart] = useState<boolean | null>(null)
  useEffect(() => {
    // Without an answer the form is there, and the service decides
    platform.call('me.company.get', {}).then(company => setMayStart(company.mayStart), () => setMayStart(true))
  }, [])
  if (mayStart === null) return <LoadingScreen />
  if (mayStart) return <CreateOrg />
  return (
    <div className="flex w-full max-w-full flex-col gap-5 px-4 py-6 font-sans text-foreground [overflow-wrap:anywhere] sm:px-6 sm:py-10 md:px-8" data-create-org="company-only">
      <CreateOrgHeading>{t(session?.isSingleOrg ? 'web.company.single.line' : 'web.company.only.line')}</CreateOrgHeading>
      <div>
        <SecondaryButton className="min-h-11" onClick={() => navigateShell('/')}>{t('web.company.only.back')}</SecondaryButton>
      </div>
    </div>
  )
}

function CreateOrgHeading({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  return (
    <div className="flex flex-col gap-2">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none sm:text-display">{t('web.orgs.create.title')}</h1>
      <p className="text-copy text-secondary">{children}</p>
    </div>
  )
}

function CreateOrg() {
  const { t } = useTranslation()
  const [form] = useState(() => new CreateOrgForm({ client: platform, setCurrentOrg: orgId => sessionStore.setCurrentOrg(orgId) }))
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [touched, setTouched] = useState({ name: false, slug: false })
  const [problem, setProblem] = useState<CreateOrgProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [held, setHeld] = useState(0)
  const nameRef = useRef<HTMLInputElement>(null)
  const slugRef = useRef<HTMLInputElement>(null)

  // A 429's wait: the seconds count down and the button stays disabled until they run out
  const holding = held > 0
  useEffect(() => {
    if (!holding) return
    const timer = setInterval(() => {
      const left = form.heldSeconds()
      setHeld(left)
      if (left === 0) setProblem(was => (was?.retryAfterSeconds ? null : was))
    }, 1000)
    return () => clearInterval(timer)
  }, [holding, form])

  const nameFault = touched.name ? checkName(name) : undefined
  const slugFault = touched.slug ? checkSlug(slug) : undefined
  const nameError = nameFault ? t(NAME_FAULT_KEYS[nameFault], { max: ORG_NAME_MAX }) : problem?.field === 'name' ? t(problem.key, problem.values) : null
  const slugError = slugFault ? t(SLUG_FAULT_KEYS[slugFault], { max: SLUG_MAX_CHARS }) : problem?.field === 'slug' ? t(problem.key, problem.values) : null
  const formProblem = problem && !problem.field ? problem : null
  const errors = useErrorSummary([
    { id: 'org-name', label: t('web.orgs.create.name'), message: nameError },
    { id: 'org-slug', label: t('web.orgs.create.slug'), message: slugError },
  ])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (form.inFlight || form.heldSeconds() > 0) return
    setTouched({ name: true, slug: true })
    const nameNow = checkName(name)
    const slugNow = checkSlug(slug)
    if (nameNow || slugNow) {
      setProblem(null)
      errors.show()
      ;(nameNow ? nameRef : slugRef).current?.focus()
      return
    }
    setBusy(true)
    setProblem(null)
    const leadOn = wayFromHere()
    const outcome = await form.submit({ name, slug })
    setBusy(false)
    if (outcome.kind === 'created') {
      leadOn(orgHomePath(outcome.slug))
      return
    }
    if (outcome.kind === 'failed') {
      setProblem(outcome.problem)
      if (outcome.problem.retryAfterSeconds) setHeld(form.heldSeconds())
      if (outcome.problem.field) errors.show()
      if (outcome.problem.field === 'slug') slugRef.current?.focus()
      else if (outcome.problem.field === 'name') nameRef.current?.focus()
    }
  }

  const heldText = held > 0 && formProblem?.retryAfterSeconds ? t('web.common.rateLimited', { seconds: held }) : null

  const example = t('web.orgs.create.example')
  const slugHint = slug && !checkSlug(slug)
    ? t('web.orgs.create.slugHint', { slug })
    : t('web.orgs.create.slugFormat', { max: SLUG_MAX_CHARS })

  return (
    <div className="flex w-full max-w-full flex-col gap-5 px-4 py-6 font-sans text-foreground [overflow-wrap:anywhere] sm:gap-7 sm:px-6 sm:py-10 md:px-8">
      <CreateOrgHeading>{t('web.orgs.create.description')}</CreateOrgHeading>
      <form noValidate onSubmit={event => void submit(event)} className="flex min-w-0 flex-col rounded-xl border border-border bg-raised shadow-lift-1" aria-label={t('web.orgs.create.title')}>
        <div className="flex flex-col gap-5 p-4 sm:p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent-tint text-accent">
              <Building2 aria-hidden="true" className="size-5" />
            </span>
            <h2 className="text-copy-lg font-semibold">{t('web.orgs.create.details')}</h2>
          </div>
          {errors.summary}
          <div className="grid grid-cols-1 gap-5 sm:gap-6 md:grid-cols-2">
            <TextField
              ref={nameRef}
              id="org-name"
              name="name"
              autoComplete="organization"
              placeholder={example}
              className="min-h-11 min-w-0"
              readOnly={busy}
              label={t('web.orgs.create.name')}
              hint={t('web.orgs.create.nameHint')}
              value={name}
              error={nameError}
              onChange={event => {
                const next = event.target.value
                setName(next)
                setTouched(was => ({ ...was, name: true }))
                if (followsName(slug, name)) setSlug(slugFromName(next))
                if (problem?.field === 'name') setProblem(null)
              }}
            />
            <div className="flex min-w-0 flex-col gap-2">
              <TextField
                ref={slugRef}
                id="org-slug"
                name="slug"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                label={t('web.orgs.create.slug')}
                inputPrefix={ORG_URL_PREFIX}
                placeholder={slugFromName(example)}
                className="min-h-11 font-mono"
                readOnly={busy}
                hint={slugError ? undefined : slugHint}
                value={slug}
                error={slugError}
                onChange={event => {
                  setSlug(event.target.value)
                  setTouched(was => ({ ...was, slug: true }))
                  if (problem?.field === 'slug') setProblem(null)
                }}
              />
              <TakeFreeSlug slug={slugError ? problem?.freeSlug : undefined} field={slugRef} disabled={busy} onTake={(free) => { setSlug(free); setProblem(null) }} />
            </div>
          </div>
          {formProblem && (formProblem.retryAfterSeconds
            ? <Notice>{heldText ?? t(formProblem.key, formProblem.values)}</Notice>
            : <RequestError problem={formProblem} />)}
        </div>
        <div className="flex flex-wrap justify-end gap-3 rounded-b-xl border-t border-border bg-sunken p-4 sm:px-6">
          <SecondaryButton className="min-h-11 max-sm:grow" disabled={busy} onClick={() => navigateShell('/welcome')}>
            {t('web.orgs.create.cancel')}
          </SecondaryButton>
          <PrimaryButton type="submit" className="min-h-11 gap-2 transition-[filter] enabled:hover:brightness-95 max-sm:grow" disabled={busy || held > 0} aria-disabled={busy || held > 0}>
            {busy ? <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin" /> : <Plus aria-hidden="true" className="size-4 shrink-0" />}
            {busy ? t('web.orgs.create.creating') : t('web.orgs.create.submit')}
          </PrimaryButton>
        </div>
      </form>
    </div>
  )
}
