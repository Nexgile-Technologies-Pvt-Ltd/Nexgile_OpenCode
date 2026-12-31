/** What a shared chat waits for (SHW-4): a question of the agent, answered by whoever may write in it; the first answer counts, wherever it comes from. */
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { SHARED_CHAT_LIMITS, type SharedChatAsk } from '@nexgile/platform-client'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import { CARD, FIELD, LABEL } from '../looks'
import type { SharedChatFollow } from './follow'
import { sharedProblem } from './shared-model'

type State = { status: 'open' } | { status: 'sending' } | { status: 'taken' } | { status: 'over' } | { status: 'failed'; error: unknown }

export function SharedChatQuestion({ ask, mayAnswer, follow }: { ask: SharedChatAsk; mayAnswer: boolean; follow: SharedChatFollow }) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState<readonly (readonly string[])[]>([])
  const [words, setWords] = useState('')
  const [state, setState] = useState<State>({ status: 'open' })
  if (ask.kind === 'member') return <p className={`${CARD} px-4 py-3 text-label`} data-shared-ask="member">{t('cloud.sharedChat.reader.ask.member')}</p>
  const { questions } = ask
  const own = words.trim()
  const isChosen = questions.every(({ choices }, n) => choices.length > 0 && (chosen[n]?.length ?? 0) > 0)
  const isReady = own ? own.length <= SHARED_CHAT_LIMITS.message : isChosen
  const isBusy = state.status === 'sending' || state.status === 'taken'
  const choose = (n: number, label: string, isMultiple: boolean, isOn: boolean) => {
    setChosen(questions.map((_, other) => {
      const before = chosen[other] ?? []
      if (other !== n) return before
      if (!isMultiple) return isOn ? [label] : []
      // In the order of the choices, whatever was ticked first
      return questions[n]!.choices.map((choice) => choice.label).filter((one) => (one === label ? isOn : before.includes(one)))
    }))
    // Whoever chooses does not mean the words that they began before
    if (words) setWords('')
  }
  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (!isReady || isBusy) return
    setState({ status: 'sending' })
    try {
      const { result } = await follow.answer({ askId: ask.id, answer: own ? { text: own } : { choices: chosen.map((labels) => [...labels]) } })
      setState({ status: result })
    } catch (error) {
      setState({ status: 'failed', error })
    }
  }
  const problem = state.status === 'failed' ? sharedProblem(state.error) : null
  return (
    <form onSubmit={(event) => void send(event)} aria-labelledby={`${id}-title`} className={`${CARD} flex flex-col gap-4 px-4 py-3`} data-shared-ask="question">
      <h2 id={`${id}-title`} className="text-label font-semibold">{t(mayAnswer ? 'cloud.sharedChat.reader.ask.title' : 'cloud.sharedChat.reader.ask.titleRead')}</h2>
      {questions.map(({ header, text, choices, isMultiple }, n) => (
        <fieldset key={n} disabled={isBusy || !mayAnswer} className="flex min-w-0 flex-col gap-2" data-shared-question={n}>
          <legend className="mb-1 text-label wrap-anywhere whitespace-pre-wrap">{header && header !== text && <span className="block text-label-sm text-tertiary">{header}</span>}{text}</legend>
          {choices.map(({ label, description }) => (mayAnswer
            ? (
              <label key={label} className="flex min-w-0 items-start gap-2 text-label">
                <input
                  type={isMultiple ? 'checkbox' : 'radio'} name={`${id}-${n}`} value={label} className="mt-1 shrink-0 accent-(--accent)"
                  checked={chosen[n]?.includes(label) ?? false} onChange={(event) => choose(n, label, isMultiple, event.target.checked)}
                />
                <span className="min-w-0 wrap-anywhere">{label}{description && <span className="block text-label-sm text-tertiary">{description}</span>}</span>
              </label>
            )
            : <p key={label} className="ms-1 border-s-2 border-border ps-3 text-label wrap-anywhere">{label}{description && <span className="block text-label-sm text-tertiary">{description}</span>}</p>))}
        </fieldset>
      ))}
      {mayAnswer && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-own`} className={LABEL}>{t(questions.some(({ choices }) => choices.length > 0) ? 'cloud.sharedChat.reader.ask.ownInstead' : 'cloud.sharedChat.reader.ask.own')}</label>
          <textarea id={`${id}-own`} name="shared-chat-answer" rows={2} dir="auto" value={words} disabled={isBusy} onChange={(event) => { setWords(event.target.value); if (event.target.value.trim()) setChosen([]) }} className={`${FIELD} field-sizing-content max-h-40 min-h-16 resize-none px-3 py-2`} />
        </div>
      )}
      {state.status === 'over' && <Notice tone="info">{t('cloud.sharedChat.reader.ask.over')}</Notice>}
      {problem && !problem.silent && <Notice>{t(problem.key, problem.values)}</Notice>}
      {mayAnswer && <PrimaryButton type="submit" className="self-start" disabled={!isReady || isBusy}>{t(state.status === 'taken' ? 'cloud.sharedChat.reader.ask.taken' : state.status === 'sending' ? 'cloud.sharedChat.reader.ask.sending' : 'cloud.sharedChat.reader.ask.send')}</PrimaryButton>}
    </form>
  )
}
