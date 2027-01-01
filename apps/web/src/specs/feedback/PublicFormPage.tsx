/**
 * The public feedback form, `/f/:orgId/:token` (SAG-05 step 3; WEB-01 reserves the route, shown signed out): the
 * project's name and intro text, a title, the text, and (when people may send without signing in) an optional name
 * and email with the consent line saying who sees them.
 *
 * - The link's token finds the form; a wrong or rotated link reads "This form does not exist", and a form switched
 *   off (or `specs.feedback_form` off) "This form is closed for now".
 * - A form that needs a sign-in asks the person to sign in first and comes back here; their post carries the session's
 *   CSRF token (the platform client sends it).
 * - `website` is a hidden honeypot: not shown, not read out by screen readers (`aria-hidden`), not reachable by Tab.
 *   A program that fills it gets the same thanks, and nothing is stored.
 * - Fields are labelled; a field's problem is linked to it and read out, and the first one gets the focus.
 *
 * Nothing on this page calls the sender's organisation a project: the person sending may know nothing about Nexgile.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { checkFeedbackFields, FEEDBACK_LIMITS, type PublicFeedbackForm } from '@nexgile/platform-client'
import { Notice, PageColumn, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { codeOf, statusOf } from '../../shell/errors'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { currentReturnTo, signInPathFor } from '../../shell/return-to'
import type { ShellPageProps } from '../../shell/routes'
import { useSession } from '../../shell/session'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { fieldProblem, publicFormProblem, type FeedbackField, type FeedbackProblem } from './model'
import { TEXTAREA } from './parts'

export interface PublicFormValues {
  title: string
  body: string
  name: string
  email: string
  website: string
}

export const EMPTY_FORM: PublicFormValues = { title: '', body: '', name: '', email: '', website: '' }

export interface PublicFormViewProps {
  form: PublicFeedbackForm
  values: PublicFormValues
  /** The problem of each field, and of the whole post. */
  problems: Partial<Record<FeedbackField, FeedbackProblem>>
  problem?: FeedbackProblem | null
  busy?: boolean
  sent?: boolean
  onChange(values: PublicFormValues): void
  onSubmit(): void
  onAgain(): void
}

function Heading({ children }: { children: ReactNode }) {
  const ref = usePageHeadingFocus()
  return <h1 ref={ref} tabIndex={-1} className="break-words text-title font-semibold outline-none">{children}</h1>
}

export function PublicFormView({ form, values, problems, problem, busy = false, sent = false, onChange, onSubmit, onAgain }: PublicFormViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const errorOf = (field: FeedbackField) => (problems[field] ? t(problems[field]!.key, problems[field]!.values) : null)
  const bodyError = errorOf('body')
  const count = Object.keys(problems).length
  if (sent) {
    return (
      <div className="flex flex-col gap-4" data-public-form-sent="">
        <Heading>{t('specs.feedback.public.thanksTitle')}</Heading>
        <p role="status" className="text-label">{t('specs.feedback.public.thanks')}</p>
        <SecondaryButton onClick={onAgain} className="self-start" data-public-form-again="">{t('specs.feedback.public.again')}</SecondaryButton>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-4" data-public-form="">
      <Heading>{t('specs.feedback.public.title', { name: form.projectName })}</Heading>
      {form.intro && <p className="whitespace-pre-line break-words text-label" data-public-form-intro="">{form.intro}</p>}
      <form
        noValidate
        aria-busy={busy}
        className="flex flex-col gap-4"
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <div aria-live="assertive">{count > 0 && <Notice>{t('specs.feedback.public.fixFields', { count })}</Notice>}</div>
        <TextField id={`${id}-title`} name="title" label={t('specs.feedback.field.title')} autoComplete="off" required maxLength={FEEDBACK_LIMITS.titleChars + 50} value={values.title} readOnly={busy} error={errorOf('title')} onChange={(event) => onChange({ ...values, title: event.target.value })} data-public-field="title" />
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-body`} className="text-label-sm font-medium">{t('specs.feedback.public.body')}</label>
          <textarea
            id={`${id}-body`}
            name="body"
            rows={6}
            required
            maxLength={FEEDBACK_LIMITS.bodyChars + 100}
            value={values.body}
            // what is added while it is sent would not be in it, and would go with the fields
            readOnly={busy}
            aria-invalid={bodyError ? true : undefined}
            aria-describedby={bodyError ? `${id}-body-error` : undefined}
            onChange={(event) => onChange({ ...values, body: event.target.value })}
            className={`${TEXTAREA} ${bodyError ? 'border-destructive' : 'border-border'}`}
            data-public-field="body"
          />
          {bodyError && <p id={`${id}-body-error`} className="text-label-sm text-destructive">{bodyError}</p>}
        </div>
        {form.allowAnonymous && (
          <>
            <TextField id={`${id}-name`} name="name" label={t('specs.feedback.public.name')} autoComplete="name" maxLength={FEEDBACK_LIMITS.nameChars + 20} value={values.name} readOnly={busy} error={errorOf('name')} onChange={(event) => onChange({ ...values, name: event.target.value })} data-public-field="name" />
            <TextField id={`${id}-email`} name="email" type="email" label={t('specs.feedback.public.email')} autoComplete="email" maxLength={FEEDBACK_LIMITS.emailChars + 20} value={values.email} readOnly={busy} error={errorOf('email')} onChange={(event) => onChange({ ...values, email: event.target.value })} data-public-field="email" />
            <p className="text-label-sm text-foreground/70" data-public-form-consent="">{t('specs.feedback.public.consent')}</p>
          </>
        )}
        {/* the honeypot: people never see or reach it; a program that fills it is thanked and nothing is stored */}
        <div aria-hidden="true" className="absolute -left-[10000px] top-auto size-px overflow-hidden" data-public-form-trap="">
          <label htmlFor={`${id}-website`}>{t('specs.feedback.public.website')}</label>
          <input id={`${id}-website`} name="website" type="text" tabIndex={-1} autoComplete="off" value={values.website} onChange={(event) => onChange({ ...values, website: event.target.value })} />
        </div>
        {/* above the button that was pressed: the head of the form is out of sight on a phone */}
        <div aria-live="assertive" className="empty:-mb-4" data-public-form-refused="">{problem && !problem.field && <Notice>{t(problem.key, problem.values)}</Notice>}</div>
        <PrimaryButton type="submit" disabled={busy} className="self-start" data-public-form-send="">{busy ? t('specs.feedback.public.sending') : t('specs.feedback.public.send')}</PrimaryButton>
      </form>
    </div>
  )
}

/** The checks of step 2 before anything is sent: each field's first problem. */
export function publicFormProblems(values: PublicFormValues, allowAnonymous: boolean): Partial<Record<FeedbackField, FeedbackProblem>> {
  const out: Partial<Record<FeedbackField, FeedbackProblem>> = {}
  const found = checkFeedbackFields({ title: values.title, body: values.body, ...(allowAnonymous ? { name: values.name, email: values.email } : {}) })
  for (const p of found) {
    const problem = fieldProblem(p)
    if (problem.field && !out[problem.field]) out[problem.field] = problem
  }
  return out
}

/**
 * The post's body: name and email only when given (and only on a form open to people without a sign-in). The field and the line
 * below it say that the team may write back to the address, so leaving one says yes to it (FDB-3).
 */
export function publicFormBody(values: PublicFormValues, allowAnonymous: boolean) {
  return {
    title: values.title,
    body: values.body,
    ...(allowAnonymous && values.name.trim() ? { name: values.name.trim() } : {}),
    ...(allowAnonymous && values.email.trim() ? { email: values.email.trim(), agreed: true } : {}),
    ...(values.website ? { website: values.website } : {}),
  }
}

type Load = { status: 'loading' } | { status: 'ready'; form: PublicFeedbackForm } | { status: 'problem'; problem: FeedbackProblem }

function FormHolder({ orgId, token, form, client }: { orgId: string; token: string; form: PublicFeedbackForm; client: SpecsClient }) {
  const [values, setValues] = useState<PublicFormValues>(EMPTY_FORM)
  const [problems, setProblems] = useState<Partial<Record<FeedbackField, FeedbackProblem>>>({})
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const holder = useRef<HTMLDivElement>(null)

  const focusFirst = (found: Partial<Record<FeedbackField, FeedbackProblem>>) => {
    const first = (['title', 'body', 'name', 'email'] as const).find((f) => found[f])
    if (first) holder.current?.querySelector<HTMLElement>(`[data-public-field="${first}"]`)?.focus()
  }

  async function submit() {
    if (busy) return
    const found = publicFormProblems(values, form.allowAnonymous)
    setProblems(found)
    setProblem(null)
    if (Object.keys(found).length > 0) return focusFirst(found)
    setBusy(true)
    try {
      await client.call('specs.feedback.publicSubmit', { params: { orgId, token }, body: publicFormBody(values, form.allowAnonymous) })
      setSent(true)
      setValues(EMPTY_FORM)
    } catch (error) {
      const p = publicFormProblem(error)
      if (p.field) {
        const next = { [p.field]: p }
        setProblems(next)
        focusFirst(next)
      } else setProblem(p)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={holder}>
      <PublicFormView
        form={form}
        values={values}
        problems={problems}
        problem={problem}
        busy={busy}
        sent={sent}
        onChange={(next) => {
          setValues(next)
          if (Object.keys(problems).length > 0) setProblems({})
        }}
        onSubmit={() => void submit()}
        onAgain={() => setSent(false)}
      />
    </div>
  )
}

/** A form that needs a sign-in: the session first (read only here, so a form open to everyone sends nothing extra). */
function SignedInOnly({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const { state } = useSession()
  if (state === 'loading') return <LoadingStatus>{t('specs.feedback.public.loading')}</LoadingStatus>
  if (state !== 'signed-in') {
    return (
      <div className="flex flex-col gap-3" data-public-form-sign-in="">
        <p className="text-label">{t('specs.feedback.public.signInNeeded')}</p>
        <a href={signInPathFor(currentReturnTo())} className="self-start rounded-md bg-accent-solid px-4 py-1.5 text-label font-medium text-on-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.feedback.public.signIn')}</a>
      </div>
    )
  }
  return <>{children}</>
}

export function PublicFormPage({ params, client = platform }: ShellPageProps & { client?: SpecsClient }) {
  const { t } = useTranslation()
  const orgId = params.orgId ?? ''
  const token = params.token ?? ''
  const [load, setLoad] = useState<Load>({ status: 'loading' })

  const read = useCallback(async () => {
    setLoad({ status: 'loading' })
    try {
      const form = await client.call('specs.feedback.publicForm', { params: { orgId, token } })
      setLoad({ status: 'ready', form })
    } catch (error) {
      // an address that cannot be a form's (no organisation id: refused before it is sent, or a 400) reads as a wrong link
      const malformed = codeOf(error) === 'validation_failed' || statusOf(error) === 400
      setLoad({ status: 'problem', problem: malformed ? { key: 'specs.feedback.public.notFound', gone: true } : publicFormProblem(error) })
    }
  }, [client, orgId, token])

  useEffect(() => {
    void read()
  }, [read])

  return (
    <PageColumn wide>
      {load.status === 'loading' ? (
        <LoadingStatus>{t('specs.feedback.public.loading')}</LoadingStatus>
      ) : load.status === 'problem' ? (
        <div className="flex flex-col gap-3" data-public-form-problem={load.problem.key}>
          <h1 className="text-title font-semibold">{load.problem.gone ? t(load.problem.key) : t('specs.feedback.public.failedTitle')}</h1>
          {!load.problem.gone && <p className="text-label">{t(load.problem.key, load.problem.values)}</p>}
          {load.problem.retryable && <SecondaryButton onClick={() => void read()} className="self-start">{t('specs.project.retry')}</SecondaryButton>}
        </div>
      ) : load.form.allowAnonymous ? (
        <FormHolder orgId={orgId} token={token} form={load.form} client={client} />
      ) : (
        <SignedInOnly>
          <FormHolder orgId={orgId} token={token} form={load.form} client={client} />
        </SignedInOnly>
      )}
    </PageColumn>
  )
}

export default PublicFormPage
