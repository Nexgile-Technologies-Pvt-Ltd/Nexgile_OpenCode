/**
 * `/orgs/new` (WEB-03 step 6): the organisation's name (said to be the company's or team's, not the person's own:
 * ADR 0014) and URL name (filled from the name until the person edits it),
 * checked as the person types and again on Create; the rules and the answers' messages are in
 * `create-org.ts`. After a failed submit, focus goes to the first field in error, under the summary of the errors
 * (WEB-12).
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageHeadingFocus } from '../shell/page-heading'
import { navigateShell } from '../shell/router'
import { sessionStore } from '../shell/session'
import { slugFromName, SLUG_MAX_CHARS } from '../shell/slug'
import { checkName, checkSlug, CreateOrgForm, ORG_NAME_MAX, type CreateOrgProblem, type NameFault, type SlugFault } from './create-org'
import { useErrorSummary } from './error-summary'
import { Notice, PageColumn, PrimaryButton, TextField } from './page-parts'
import { platform } from '../shell/platform'

const NAME_FAULT_KEYS: Record<NameFault, string> = {
  required: 'web.orgs.create.nameRequired',
  tooLong: 'web.orgs.create.nameTooLong',
  invalid: 'web.orgs.create.nameInvalid',
}
const SLUG_FAULT_KEYS: Record<SlugFault, string> = {
  required: 'web.orgs.create.slugRequired',
  invalid: 'web.orgs.create.slugInvalid',
}

export default function CreateOrgPage() {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [form] = useState(() => new CreateOrgForm({ client: platform, setCurrentOrg: orgId => sessionStore.setCurrentOrg(orgId) }))
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugEdited, setSlugEdited] = useState(false)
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
    const outcome = await form.submit({ name, slug })
    setBusy(false)
    if (outcome.kind === 'created') {
      navigateShell(`/o/${encodeURIComponent(outcome.slug)}/agents`)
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

  return (
    <PageColumn>
      <div className="flex flex-col gap-2">
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.orgs.create.title')}</h1>
        <p className="text-label-sm text-foreground/70">{t('web.orgs.create.description')}</p>
      </div>
      <form noValidate onSubmit={event => void submit(event)} className="flex flex-col gap-4" aria-label={t('web.orgs.create.title')}>
        {errors.summary}
        <TextField
          ref={nameRef}
          id="org-name"
          name="name"
          autoComplete="organization"
          label={t('web.orgs.create.name')}
          hint={t('web.orgs.create.nameHint')}
          value={name}
          error={nameError}
          onChange={event => {
            const next = event.target.value
            setName(next)
            setTouched(was => ({ ...was, name: true }))
            if (!slugEdited) setSlug(slugFromName(next))
            if (problem?.field === 'name') setProblem(null)
          }}
        />
        <TextField
          ref={slugRef}
          id="org-slug"
          name="slug"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          label={t('web.orgs.create.slug')}
          hint={t('web.orgs.create.slugHint', { slug: slug || 'my-team' })}
          value={slug}
          error={slugError}
          onChange={event => {
            setSlug(event.target.value)
            setSlugEdited(true)
            setTouched(was => ({ ...was, slug: true }))
            if (problem?.field === 'slug') setProblem(null)
          }}
        />
        {formProblem && <Notice>{heldText ?? t(formProblem.key, formProblem.values)}</Notice>}
        <div>
          <PrimaryButton type="submit" disabled={busy || held > 0} aria-disabled={busy || held > 0}>
            {busy ? t('web.orgs.create.creating') : t('web.orgs.create.submit')}
          </PrimaryButton>
        </div>
      </form>
    </PageColumn>
  )
}
