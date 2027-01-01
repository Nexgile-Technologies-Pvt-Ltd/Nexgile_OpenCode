/**
 * "New feedback" for members (SAG-05 step 3's member intake, source Member): a title and the text. Everyone with a
 * role on the project may send feedback (`feedback.submit`); the checks are the server's step 2 limits
 * (`checkFeedbackFields`), shown under their field before anything is sent, and the server's 422 names the same field.
 */
import { useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { checkFeedbackFields, FEEDBACK_LIMITS } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { useRequestKey } from '../hooks/useRequestKey'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { feedbackProblem, fieldProblem, type FeedbackProblem } from './model'
import { FeedbackProblemNotice, TEXTAREA } from './parts'

export interface NewFeedbackFormProps {
  client: SpecsClient
  orgId: string
  projectId: string
  onSent(item: { id: string; key: string }): void
  onClose(): void
}

export function NewFeedbackForm({ client, orgId, projectId, onSent, onClose }: NewFeedbackFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  // one key per filled form: a retry after a lost answer is the same item
  const keyFor = useRequestKey()
  const titleRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)

  const fieldError = (field: 'title' | 'body') => (problem?.field === field ? t(problem.key, problem.values) : null)

  async function send(event?: FormEvent) {
    event?.preventDefault()
    if (busy) return
    const found = checkFeedbackFields({ title, body })
    if (found.length > 0) {
      const first = fieldProblem(found[0]!)
      setProblem(first)
      ;(first.field === 'body' ? bodyRef : titleRef).current?.focus()
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      const answer = await client.call('specs.feedback.submit', { params: { orgId, projectId }, body: { title, body } }, { idempotencyKey: keyFor({ title, body }) })
      setTitle('')
      setBody('')
      onSent(answer.item)
    } catch (error) {
      const found = feedbackProblem(error)
      setProblem(found)
      if (found.field === 'title') titleRef.current?.focus()
      else if (found.field === 'body') bodyRef.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  const bodyError = fieldError('body')
  const formProblem = problem && !problem.field ? problem : null
  return (
    <form noValidate onSubmit={(event) => void send(event)} className="flex flex-col gap-3 rounded-lg border border-border p-4" aria-labelledby={`${id}-title`} aria-busy={busy} data-new-feedback="">
      <h3 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.feedback.new.title')}</h3>
      <TextField
        autoFocus
        ref={titleRef}
        id={`${id}-item-title`}
        name="title"
        label={t('specs.feedback.field.title')}
        autoComplete="off"
        maxLength={FEEDBACK_LIMITS.titleChars + 50}
        value={title}
        // what is added while it is sent would not be in it, and would go with the fields
        readOnly={busy}
        error={fieldError('title')}
        onChange={(event) => {
          setTitle(event.target.value)
          if (problem?.field === 'title') setProblem(null)
        }}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-body`} className="text-label-sm font-medium">{t('specs.feedback.field.body')}</label>
        <textarea
          ref={bodyRef}
          id={`${id}-body`}
          name="body"
          rows={5}
          maxLength={FEEDBACK_LIMITS.bodyChars + 100}
          value={body}
          readOnly={busy}
          aria-invalid={bodyError ? true : undefined}
          aria-describedby={bodyError ? `${id}-body-error` : undefined}
          onChange={(event) => {
            setBody(event.target.value)
            if (problem?.field === 'body') setProblem(null)
          }}
          className={`${TEXTAREA} ${bodyError ? 'border-destructive' : 'border-border'}`}
        />
        {bodyError && <p id={`${id}-body-error`} className="text-label-sm text-destructive">{bodyError}</p>}
      </div>
      <FeedbackProblemNotice problem={formProblem} onRetry={() => void send()} busy={busy} />
      {problem?.field && <Notice>{t('specs.feedback.errors.checkFields')}</Notice>}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} data-new-feedback-send="">{busy ? t('specs.feedback.new.sending') : t('specs.feedback.new.send')}</PrimaryButton>
        <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.feedback.new.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}
