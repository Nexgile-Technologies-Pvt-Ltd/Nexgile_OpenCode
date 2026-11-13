/**
 * The agent's question to the user, in the composer slot (the Coding Agent's follow-up question
 * and its question dialog):
 *
 * - `ask_followup_question`: the question, its suggested answers as buttons (one that switches the
 *   chat to a mode says so), and a box for the user's own answer. An approval question (its "yes"
 *   lets the agent push, deploy, delete data…) says so and is never answered for the user.
 * - `ask_questions`: each question with its options (one or several to pick, the default picked
 *   at first) and a "Type your own answer" row; Submit sends the picks, Dismiss (or Esc) closes it.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRightLeft, MessageCircleQuestion, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { UserQuestionAnswer, UserQuestionRequest as UserQuestionRequestData } from '@nexgile/shared/protocol'
import { DECISION_ACTION, DecisionActions, DecisionBody, DecisionCard, DecisionDetails, DecisionHeader, DecisionSpacer } from './DecisionCard'

interface UserQuestionRequestProps {
  request: UserQuestionRequestData
  onResponse: (answer: UserQuestionAnswer) => void
  /** When true, the composer slot (InputContainer) draws the card material and ring */
  unstyled?: boolean
}

export function UserQuestionRequest({ request, onResponse, unstyled = false }: UserQuestionRequestProps) {
  const [answered, setAnswered] = React.useState(false)
  const respond = React.useCallback((answer: UserQuestionAnswer) => {
    if (answered) return
    setAnswered(true)
    onResponse(answer)
  }, [answered, onResponse])

  return request.kind === 'followup'
    ? <FollowupQuestion request={request} respond={respond} answered={answered} unstyled={unstyled} />
    : <QuestionSet request={request} respond={respond} answered={answered} unstyled={unstyled} />
}

function FollowupQuestion({
  request,
  respond,
  answered,
  unstyled,
}: {
  request: Extract<UserQuestionRequestData, { kind: 'followup' }>
  respond: (answer: UserQuestionAnswer) => void
  answered: boolean
  unstyled: boolean
}) {
  const { t } = useTranslation()
  const [own, setOwn] = React.useState('')
  const approval = request.approval === true
  const tone = approval ? 'danger' : 'info'

  return (
    <DecisionCard tone={tone} standalone={!unstyled} data-user-question="followup" data-user-question-approval={approval ? 'true' : undefined}>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          if (own.trim()) respond({ action: 'answer', text: own.trim() })
        }}
      >
        <DecisionBody>
          <DecisionHeader
            tone={tone}
            icon={approval ? <ShieldAlert /> : <MessageCircleQuestion />}
            title={approval ? t('userQuestion.approvalTitle') : t('userQuestion.title')}
          />
          <DecisionDetails>
            <p className="whitespace-pre-wrap text-label text-foreground" data-user-question-text>{request.question}</p>
            {approval && <p className="mt-2 text-label-sm text-secondary">{t('userQuestion.approvalNote')}</p>}
            {request.suggestions.length > 0 && (
              <div className="mt-3 flex flex-col gap-1.5">
                {request.suggestions.map((suggestion, index) => (
                  <button
                    key={`${index}-${suggestion.answer}`}
                    type="button"
                    disabled={answered}
                    onClick={() => respond({ action: 'answer', text: suggestion.answer })}
                    className={cn(
                      'flex w-full items-start gap-2 rounded-md border border-border/60 bg-background px-3 py-2 text-left text-label',
                      'hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60',
                    )}
                    data-user-question-suggestion={index}
                  >
                    <span className="min-w-0 flex-1 whitespace-pre-wrap">{suggestion.answer}</span>
                    {suggestion.mode && (
                      <span className="flex shrink-0 items-center gap-1 text-label-sm text-tertiary" data-user-question-mode={suggestion.mode}>
                        <ArrowRightLeft className="size-3.5" aria-hidden />
                        {t('userQuestion.switchesTo', { mode: suggestion.modeName ?? suggestion.mode })}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
            <Input
              className="mt-3"
              value={own}
              onChange={event => setOwn(event.target.value)}
              placeholder={t('userQuestion.ownAnswer')}
              aria-label={t('userQuestion.ownAnswer')}
              disabled={answered}
              data-user-question-own
            />
          </DecisionDetails>
        </DecisionBody>
        <DecisionActions>
          <Button type="submit" size="lg" variant="primary" className={DECISION_ACTION} disabled={answered || !own.trim()} data-user-question-send>
            {t('userQuestion.send')}
          </Button>
        </DecisionActions>
      </form>
    </DecisionCard>
  )
}

function QuestionSet({
  request,
  respond,
  answered,
  unstyled,
}: {
  request: Extract<UserQuestionRequestData, { kind: 'questions' }>
  respond: (answer: UserQuestionAnswer) => void
  answered: boolean
  unstyled: boolean
}) {
  const { t } = useTranslation()
  // Picked labels per question; the default is picked at first (single-select only)
  const [picked, setPicked] = React.useState<string[][]>(() => request.questions.map(q => (q.default ? [q.default] : [])))
  // "Type your own answer" per question
  const [custom, setCustom] = React.useState<string[]>(() => request.questions.map(() => ''))
  const name = React.useId()

  const toggle = (index: number, label: string, multiple: boolean) => {
    setPicked(prev => prev.map((labels, i) => {
      if (i !== index) return labels
      if (!multiple) return [label]
      return labels.includes(label) ? labels.filter(l => l !== label) : [...labels, label]
    }))
    if (!multiple) setCustom(prev => prev.map((value, i) => (i === index ? '' : value)))
  }

  const answers = request.questions.map((q, index) => {
    const typed = custom[index]?.trim()
    if (!typed) return picked[index] ?? []
    return q.multiple ? [...(picked[index] ?? []), typed] : [typed]
  })

  const submit = () => respond({ action: 'answer', answers })

  return (
    <DecisionCard
      tone="info"
      standalone={!unstyled}
      data-user-question="questions"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          respond({ action: 'dismiss' })
        }
      }}
    >
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); submit() }}>
        <DecisionBody>
          <DecisionHeader tone="info" icon={<MessageCircleQuestion />} title={t('userQuestion.questionsTitle')} />
          <DecisionDetails>
            <div className="space-y-4">
              {request.questions.map((question, index) => (
                <fieldset key={index} className="space-y-1.5" data-user-question-item={index}>
                  {question.header && <legend className="text-label-sm font-medium text-tertiary">{question.header}</legend>}
                  <p className="whitespace-pre-wrap text-label text-foreground">{question.question}</p>
                  {question.options.map(option => {
                    const checked = picked[index]?.includes(option.label) ?? false
                    return (
                      <label key={option.label} className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-1 hover:bg-foreground/5" data-user-question-option={option.label}>
                        <input
                          type={question.multiple ? 'checkbox' : 'radio'}
                          name={`${name}-${index}`}
                          className="mt-1"
                          checked={checked}
                          disabled={answered}
                          onChange={() => toggle(index, option.label, question.multiple === true)}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-label text-foreground">{option.label}</span>
                          {option.description && <span className="block whitespace-pre-wrap text-label-sm text-tertiary">{option.description}</span>}
                        </span>
                      </label>
                    )
                  })}
                  <Input
                    value={custom[index] ?? ''}
                    onChange={event => {
                      const value = event.target.value
                      setCustom(prev => prev.map((v, i) => (i === index ? value : v)))
                      if (!question.multiple && value.trim()) setPicked(prev => prev.map((labels, i) => (i === index ? [] : labels)))
                    }}
                    placeholder={t('userQuestion.ownAnswer')}
                    aria-label={`${question.header || question.question}: ${t('userQuestion.ownAnswer')}`}
                    disabled={answered}
                    data-user-question-custom={index}
                  />
                </fieldset>
              ))}
            </div>
          </DecisionDetails>
        </DecisionBody>
        <DecisionActions>
          <Button type="submit" size="lg" variant="primary" className={DECISION_ACTION} disabled={answered} data-user-question-submit>
            {t('userQuestion.submit')}
          </Button>
          <DecisionSpacer />
          <Button type="button" size="lg" variant="ghost" className={DECISION_ACTION} disabled={answered} onClick={() => respond({ action: 'dismiss' })} data-user-question-dismiss>
            {t('userQuestion.dismiss')}
          </Button>
        </DecisionActions>
      </form>
    </DecisionCard>
  )
}
