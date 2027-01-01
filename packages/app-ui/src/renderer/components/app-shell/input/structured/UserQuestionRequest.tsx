/**
 * The agent's question to the user, in the composer slot (the Coding Agent's follow-up question
 * and its question dialog):
 *
 * - `ask_followup_question`: the question, its suggested answers as buttons (one that switches the
 *   chat to a mode says so), and a box for the user's own answer. An approval question (its "yes"
 *   lets the agent push, deploy, delete data…) says so and is never answered for the user.
 *   With `word` the program asks what a word of the person means (the company map): the question is written in their language, and each
 *   suggestion has a line with what sets it apart.
 * - `spec_checkpoint` (Spec mode): the same question with the spec's card above it (phase and
 *   name, what the document holds, the linter's warnings, Open preview while its preview beside the
 *   chat is closed); its answers are
 *   labelled in the user's language and sent as their wire values, and words typed before Keep
 *   refining go with it.
 * - `ask_questions`: each question with its options (one or several to pick, the default picked
 *   at first) and a "Type your own answer" row; Submit sends the picks, Dismiss (or Esc) closes it.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRightLeft, FileText, ListChecks, MessageCircleQuestion, ShieldAlert, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { TextWithCode } from '@nexgile/ui'
import { useOneAnswer, type AnswerSent } from '@/lib/request-answer'
import { cn } from '@/lib/utils'
import type { UserQuestionAnswer, UserQuestionRequest as UserQuestionRequestData } from '@nexgile/shared/protocol'
import { encodeSpecCheckpointReply, specCheckpointChoiceOf, type SpecCheckpointCard, type SpecCheckpointCounts } from '@nexgile/shared/specs/checkpoint'
import { useOptionalAppShellContext } from '@/context/AppShellContext'
import { OpenSpecPreviewContext, sameSpecPreviewPath } from '@/components/specs/SpecPreviewPanel'
import { DECISION_ACTION, DecisionActions, DecisionBody, DecisionCard, DecisionDetails, DecisionHeader, DecisionSpacer } from './DecisionCard'

interface UserQuestionRequestProps {
  request: UserQuestionRequestData
  /** Answers false when the answer was not sent: the card then takes one again */
  onResponse: (answer: UserQuestionAnswer) => AnswerSent
  /** When true, the composer slot (InputContainer) draws the card material and ring */
  unstyled?: boolean
}

export function UserQuestionRequest({ request, onResponse, unstyled = false }: UserQuestionRequestProps) {
  const { answered, respond } = useOneAnswer(onResponse)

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
  const spec = request.spec
  const approval = request.approval === true && !spec
  const tone = approval ? 'danger' : 'info'
  const specTitle = spec ? t('chat.specCheckpoint.title', { phase: t(`chat.specCheckpoint.phase.${spec.phase}`), name: spec.name }) : ''
  /** A suggestion's label: a checkpoint answer in the user's language, else the answer itself */
  const label = (answer: string) => {
    const choice = spec ? specCheckpointChoiceOf(answer) : undefined
    return choice ? t(`chat.specCheckpoint.choices.${choice}`) : answer
  }
  const choose = (answer: string) => {
    const typed = own.trim()
    // Keep refining with words typed in the box sends them with it (the Coding Agent's review)
    if (spec && typed && specCheckpointChoiceOf(answer) === 'keepRefining') {
      respond({ action: 'answer', text: encodeSpecCheckpointReply({ choice: 'keepRefining', feedback: typed }) })
      return
    }
    respond({ action: 'answer', text: answer })
  }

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
            icon={spec ? <ListChecks /> : approval ? <ShieldAlert /> : <MessageCircleQuestion />}
            title={spec ? specTitle : approval ? t('userQuestion.approvalTitle') : t('userQuestion.title')}
          />
          <DecisionDetails>
            {spec && <SpecCheckpointSummary spec={spec} title={specTitle} />}
            <p className={cn('whitespace-pre-wrap text-label text-foreground', spec && 'mt-3')} data-user-question-text><TextWithCode text={request.word === undefined ? request.question : t('userQuestion.whichMeaning', { word: request.word })} /></p>
            {request.word !== undefined && <p className="mt-1 text-label-sm text-secondary" data-user-question-kept>{t('userQuestion.meaningKept')}</p>}
            {approval && <p className="mt-2 text-label-sm text-secondary">{t('userQuestion.approvalNote')}</p>}
            {request.suggestions.length > 0 && (
              <div className="mt-3 flex flex-col gap-1.5">
                {request.suggestions.map((suggestion, index) => (
                  <button
                    key={`${index}-${suggestion.answer}`}
                    type="button"
                    disabled={answered}
                    onClick={() => choose(suggestion.answer)}
                    className={cn(
                      'flex w-full items-start gap-2 rounded-md border border-border/60 bg-background px-3 py-2 text-left text-label',
                      'hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60',
                      spec && index === 0 && 'border-accent font-medium',
                    )}
                    data-user-question-suggestion={index}
                    data-spec-checkpoint-choice={spec ? specCheckpointChoiceOf(suggestion.answer) : undefined}
                  >
                    <span className="min-w-0 flex-1 whitespace-pre-wrap">
                      <TextWithCode text={suggestion.title ?? label(suggestion.answer)} />
                      {suggestion.about && <span className="block text-label-sm text-secondary" data-user-question-about><TextWithCode text={suggestion.about} /></span>}
                    </span>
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
              placeholder={spec ? t('chat.specCheckpoint.feedbackPlaceholder') : t('userQuestion.ownAnswer')}
              aria-label={spec ? t('chat.specCheckpoint.feedbackPlaceholder') : t('userQuestion.ownAnswer')}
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

const COUNT_ORDER: Array<keyof SpecCheckpointCounts> = ['requirements', 'criteria', 'sections', 'tasks', 'leaves', 'optional']

/** The spec checkpoint's card (the Coding Agent's SpecCheckpointCard): what the document holds and its warnings. */
function SpecCheckpointSummary({ spec, title }: { spec: SpecCheckpointCard; title: string }) {
  const { t } = useTranslation()
  const openFile = useOptionalAppShellContext()?.onOpenFile
  // The spec's preview opens by itself beside the chat: Open preview only while it is closed
  const openPreview = React.useContext(OpenSpecPreviewContext)
  const previewOpen = !!openPreview && sameSpecPreviewPath(openPreview, spec.absolutePath)
  const counts = COUNT_ORDER.flatMap((key) => {
    const count = spec.counts[key]
    // Optional tasks are worth a mention only when there are some
    return count === undefined || (key === 'optional' && count === 0) ? [] : [t(`chat.specCheckpoint.counts.${key}`, { count })]
  })
  const more = spec.moreWarnings ?? 0
  return (
    <div className="flex flex-col gap-1" data-spec-checkpoint={spec.phase} data-spec-checkpoint-name={spec.name}>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 break-all text-label-sm text-tertiary" data-spec-checkpoint-path>{spec.path}</span>
        {openFile && !previewOpen && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => openFile(spec.absolutePath)}
            aria-label={t('chat.specCheckpoint.open', { title })}
            data-spec-checkpoint-open
          >
            <FileText className="size-3.5" aria-hidden />
            {t('overlay.openPreview')}
          </Button>
        )}
      </div>
      {spec.returned && <span className="text-label-sm text-info" data-spec-checkpoint-returned>{t('chat.specCheckpoint.returned')}</span>}
      {counts.length > 0 && <span className="text-label-sm text-secondary" data-spec-checkpoint-counts>{counts.join(' · ')}</span>}
      {spec.warnings.length > 0 && (
        <div className="mt-1 flex flex-col gap-1 text-label-sm" data-spec-checkpoint-warnings>
          <span className="flex items-center gap-1.5 font-medium text-info">
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
            {t('chat.specCheckpoint.warnings', { count: spec.warnings.length + more })}
          </span>
          <ul className="m-0 flex max-h-40 list-none flex-col gap-0.5 overflow-y-auto p-0 text-secondary">
            {spec.warnings.map(warning => (
              <li key={`${warning.file}:${warning.line}:${warning.code}`} className="break-words">
                <span className="font-mono text-label-sm">{warning.file}.md:{warning.line} {warning.code}</span>{' '}
                {warning.message}
              </li>
            ))}
            {more > 0 && <li>{t('chat.specCheckpoint.moreWarnings', { count: more })}</li>}
          </ul>
        </div>
      )}
    </div>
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
                  <p className="whitespace-pre-wrap text-label text-foreground"><TextWithCode text={question.question} /></p>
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
                          <span className="block text-label text-foreground"><TextWithCode text={option.label} /></span>
                          {option.description && <span className="block whitespace-pre-wrap text-label-sm text-tertiary"><TextWithCode text={option.description} /></span>}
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
