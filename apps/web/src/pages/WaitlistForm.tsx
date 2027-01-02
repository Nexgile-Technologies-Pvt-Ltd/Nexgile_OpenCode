/**
 * The beta waitlist form (OPS-16 step 5), shown on `/sign-in?error=not_in_beta`: the first sign-in
 * of someone who is not on the beta allow-list. Email (required), name, company and what they
 * would use Nexgile Code for; every field has its label, an invalid one names its problem through
 * `aria-describedby` and takes the focus, the form's problems are read out (`role="alert"`) and so
 * is the thanks (`role="status"`). It works with the keyboard alone (Enter sends it from any one-line field).
 */
import { formatNumber } from '../format'
import { useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { platform } from '../shell/platform'
import { Notice, PrimaryButton, TextField } from './page-parts'
import { fieldErrorKey, joinWaitlist, maxLengthOf, WAITLIST_FIELDS, type WaitlistField, type WaitlistInput, type WaitlistOutcome } from './waitlist'

const EMPTY: WaitlistInput = { email: '', name: '', company: '', useCase: '' }

export function WaitlistForm({ client = platform }: { client?: Parameters<typeof joinWaitlist>[0] }) {
  const { t } = useTranslation()
  const id = useId()
  const [input, setInput] = useState<WaitlistInput>(EMPTY)
  const [sending, setSending] = useState(false)
  const [outcome, setOutcome] = useState<WaitlistOutcome | null>(null)
  const fields = useRef<Partial<Record<WaitlistField, HTMLInputElement | HTMLTextAreaElement | null>>>({})
  const fieldId = (field: WaitlistField) => `${id}-${field}`
  const invalid = outcome?.kind === 'invalid' ? outcome.fields : []
  const errorOf = (field: WaitlistField) => (invalid.includes(field) ? t(fieldErrorKey(field), { max: formatNumber(maxLengthOf(field)) }) : null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (sending) return
    setSending(true)
    const result = await joinWaitlist(client, input)
    setSending(false)
    setOutcome(result)
    if (result.kind === 'invalid') {
      const first = WAITLIST_FIELDS.find(f => result.fields.includes(f))
      if (first) fields.current[first]?.focus()
    }
  }

  if (outcome?.kind === 'received') {
    return (
      <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
        <h2 id={`${id}-title`} className="text-label font-semibold">{t('web.waitlist.title')}</h2>
        <Notice tone="info">{t('web.waitlist.thanks')}</Notice>
      </section>
    )
  }

  const problem =
    outcome?.kind === 'invalid'
      ? t('web.waitlist.error.fields')
      : outcome?.kind === 'rateLimited'
        ? t('web.common.rateLimited', { seconds: outcome.seconds })
        : outcome?.kind === 'unexpected'
          ? outcome.requestId
            ? t('web.common.unexpectedWithId', { requestId: outcome.requestId })
            : t('web.common.unexpected')
          : null
  const useCaseError = errorOf('useCase')
  const set = (field: WaitlistField) => (event: { target: { value: string } }) => setInput(prev => ({ ...prev, [field]: event.target.value }))

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="text-label font-semibold">{t('web.waitlist.title')}</h2>
        <p className="text-label-sm text-foreground/70">{t('web.waitlist.body')}</p>
      </div>
      {problem && <Notice>{problem}</Notice>}
      <form noValidate onSubmit={submit} className="flex flex-col gap-3">
        <TextField
          ref={el => {
            fields.current.email = el
          }}
          id={fieldId('email')}
          label={t('web.waitlist.email')}
          type="email"
          autoComplete="email"
          required
          aria-required="true"
          maxLength={maxLengthOf('email')}
          value={input.email}
          readOnly={sending}
          onChange={set('email')}
          error={errorOf('email')}
        />
        <TextField
          ref={el => {
            fields.current.name = el
          }}
          id={fieldId('name')}
          label={t('web.waitlist.name')}
          autoComplete="name"
          maxLength={maxLengthOf('name')}
          value={input.name}
          readOnly={sending}
          onChange={set('name')}
          error={errorOf('name')}
        />
        <TextField
          ref={el => {
            fields.current.company = el
          }}
          id={fieldId('company')}
          label={t('web.waitlist.company')}
          autoComplete="organization"
          maxLength={maxLengthOf('company')}
          value={input.company}
          readOnly={sending}
          onChange={set('company')}
          error={errorOf('company')}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor={fieldId('useCase')} className="text-label-sm font-medium text-foreground">{t('web.waitlist.useCase')}</label>
          <textarea
            ref={el => {
              fields.current.useCase = el
            }}
            id={fieldId('useCase')}
            rows={4}
            maxLength={maxLengthOf('useCase')}
            value={input.useCase}
            readOnly={sending}
            onChange={set('useCase')}
            aria-invalid={useCaseError ? true : undefined}
            aria-describedby={useCaseError ? `${fieldId('useCase')}-error` : undefined}
            className={`rounded-md border bg-background px-3 py-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${useCaseError ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
          />
          {useCaseError && <p id={`${fieldId('useCase')}-error`} className="text-label-sm text-destructive">{useCaseError}</p>}
        </div>
        <PrimaryButton type="submit" disabled={sending} aria-busy={sending || undefined}>
          {sending ? t('web.waitlist.sending') : t('web.waitlist.submit')}
        </PrimaryButton>
      </form>
    </section>
  )
}
