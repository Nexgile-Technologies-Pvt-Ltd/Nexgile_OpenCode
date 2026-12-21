/**
 * The sign-up of the email list of subprocessor changes (OPS-14, #475), at the end of `/legal/subprocessors`: one email
 * field and a button. The answer is the same for every address (subprocessor-list.ts), so the page never says whether
 * an address is listed. The field has its label, a bad address is named through `aria-describedby` and takes the
 * focus, problems are read out (`role="alert"`) and so is the thanks (`role="status"`).
 */
import { useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice, PrimaryButton, TextField } from '../pages/page-parts'
import { platform } from '../shell/platform'
import { EMAIL_MAX_LENGTH, SUBPROCESSOR_NOTICE_DAYS, subscribeToList, type SubscribeOutcome } from './subprocessor-list'

export function SubprocessorListForm({ client = platform }: { client?: Parameters<typeof subscribeToList>[0] }) {
  const { t } = useTranslation()
  const id = useId()
  const [email, setEmail] = useState('')
  const [sending, setSending] = useState(false)
  const [outcome, setOutcome] = useState<SubscribeOutcome | null>(null)
  const field = useRef<HTMLInputElement | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (sending) return
    setSending(true)
    const result = await subscribeToList(client, email)
    setSending(false)
    setOutcome(result)
    if (result.kind === 'invalid') field.current?.focus()
  }

  const heading = (
    <h2 id="subprocessor-updates" className="mt-4 text-label-lg font-semibold">
      {t('web.legal.subprocessorList.title')}
    </h2>
  )
  if (outcome?.kind === 'received') {
    return (
      <section aria-labelledby="subprocessor-updates" className="flex flex-col gap-2" data-subprocessor-list="">
        {heading}
        <Notice tone="info" id={`${id}-received`}>
          <span data-subprocessor-list-received="">{t('web.legal.subprocessorList.received')}</span>
        </Notice>
      </section>
    )
  }

  const problem =
    outcome?.kind === 'rateLimited'
      ? t('web.common.rateLimited', { seconds: outcome.seconds })
      : outcome?.kind === 'unexpected'
        ? outcome.requestId
          ? t('web.common.unexpectedWithId', { requestId: outcome.requestId })
          : t('web.common.unexpected')
        : null
  return (
    <section aria-labelledby="subprocessor-updates" className="flex flex-col gap-3" data-subprocessor-list="">
      {heading}
      <p>{t('web.legal.subprocessorList.body', { days: SUBPROCESSOR_NOTICE_DAYS })}</p>
      {problem && <Notice>{problem}</Notice>}
      <form noValidate onSubmit={submit} className="flex max-w-md flex-col gap-3">
        <TextField
          ref={field}
          id={`${id}-email`}
          label={t('web.legal.subprocessorList.address')}
          type="email"
          autoComplete="email"
          required
          aria-required="true"
          maxLength={EMAIL_MAX_LENGTH}
          value={email}
          onChange={event => setEmail(event.target.value)}
          error={outcome?.kind === 'invalid' ? t('web.legal.subprocessorList.invalid', { max: EMAIL_MAX_LENGTH }) : null}
        />
        <PrimaryButton type="submit" disabled={sending} aria-busy={sending || undefined} data-subprocessor-list-submit="">
          {sending ? t('web.legal.subprocessorList.sending') : t('web.legal.subprocessorList.submit')}
        </PrimaryButton>
      </form>
    </section>
  )
}
