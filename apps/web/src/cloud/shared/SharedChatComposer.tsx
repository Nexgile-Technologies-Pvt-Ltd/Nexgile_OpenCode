/** The box of whoever may write in a shared chat (SHW-4), with what they wrote that is not in the chat yet. */
import { useId, useRef, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { SHARED_CHAT_LIMITS } from '@nexgile/platform-client'
import { sendsMessage } from '@nexgile/ui/send-key'
import { formatList } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import { shortName } from '../../shell/display'
import { FIELD, LINK } from '../looks'
import type { Followed, Outgoing, SharedChatFollow } from './follow'
import { sharedProblem } from './shared-model'

interface ComposerProps {
  follow: SharedChatFollow
  chat: Followed
  outgoing: readonly Outgoing[]
  draft: string
  setDraft(text: string): void
  onSent(): void
}

export function SharedChatComposer({ follow, chat, outgoing, draft, setDraft, onSent }: ComposerProps) {
  const { t } = useTranslation()
  const id = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const { length } = draft.trim()
  const isTooLong = length > SHARED_CHAT_LIMITS.message
  const send = (event?: FormEvent) => {
    event?.preventDefault()
    if (length === 0 || isTooLong) return
    void follow.say(draft.trim())
    setDraft('')
    onSent()
    box.current?.focus()
  }
  const takeBack = (one: Outgoing) => {
    const text = follow.takeBack(one.id)
    setDraft(draft.trim() ? `${text}\n\n${draft}` : text)
    box.current?.focus()
  }
  return (
    <>
      <OnTheirWay chat={chat} outgoing={outgoing} onAgain={(one) => void follow.sayAgain(one.id)} onTakeBack={takeBack} />
      <form onSubmit={send} className="flex min-w-0 items-end gap-2" data-shared-composer="">
        <label htmlFor={id} className="sr-only">{t('cloud.sharedChat.reader.message')}</label>
        <textarea
          ref={box}
          id={id}
          name="shared-chat-message"
          rows={2}
          dir="auto"
          value={draft}
          placeholder={t('cloud.sharedChat.reader.placeholder')}
          enterKeyHint="send"
          aria-invalid={isTooLong || undefined}
          aria-describedby={isTooLong ? `${id}-long` : undefined}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => { if (sendsMessage(event)) { event.preventDefault(); send() } }}
          className={`${FIELD} field-sizing-content max-h-48 min-h-16 flex-1 resize-none px-3 py-2`}
        />
        <PrimaryButton type="submit" disabled={length === 0 || isTooLong}>{t('cloud.sharedChat.reader.send')}</PrimaryButton>
      </form>
      {isTooLong && <p id={`${id}-long`} className="text-label-sm text-destructive">{t('cloud.sharedChat.reader.tooLong', { count: length - SHARED_CHAT_LIMITS.message })}</p>}
    </>
  )
}

function OnTheirWay({ chat: { waiting, wakers, isAwake }, outgoing, onAgain, onTakeBack }: { chat: Followed; outgoing: readonly Outgoing[]; onAgain(one: Outgoing): void; onTakeBack(one: Outgoing): void }) {
  const { t, i18n } = useTranslation()
  if (waiting.length === 0 && outgoing.length === 0) return null
  const waits = isAwake ? t('cloud.sharedChat.reader.onItsWay')
    : wakers.length === 0 ? t('cloud.sharedChat.reader.waits')
      : t('cloud.sharedChat.reader.waitsFor', { names: formatList(wakers.map((name) => shortName(name, 60)), { locale: i18n.language || 'en', type: 'disjunction' }) })
  return (
    <ul className="flex max-h-60 min-w-0 flex-col gap-2 overflow-y-auto" aria-label={t('cloud.sharedChat.reader.notInChat')} data-shared-outgoing="">
      {waiting.map((one) => <Line key={one.id} text={one.text} state="waits">{waits}</Line>)}
      {outgoing.map((one) => {
        if (one.state !== 'failed') return <Line key={one.id} text={one.text} state={one.state}>{one.state === 'sending' ? t('cloud.sharedChat.reader.sending') : waits}</Line>
        const problem = sharedProblem(one.error)
        return (
          <Line key={one.id} id={`unsent-${one.id}`} text={one.text} state="failed">
            <span role="alert" className="text-destructive">{t('cloud.sharedChat.reader.notSent')}{' '}{!problem.silent && t(problem.key, problem.values)}</span>
            <button type="button" aria-describedby={`unsent-${one.id}`} className={LINK} onClick={() => onAgain(one)}>{t('cloud.sharedChat.reader.again')}</button>
            <button type="button" aria-describedby={`unsent-${one.id}`} className={LINK} onClick={() => onTakeBack(one)}>{t('cloud.sharedChat.reader.takeBack')}</button>
          </Line>
        )
      })}
    </ul>
  )
}

function Line({ id, text, state, children }: { id?: string; text: string; state: 'waits' | Outgoing['state']; children: React.ReactNode }) {
  return (
    <li className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-raised px-3 py-2" data-shared-sent={state}>
      <span id={id} dir="auto" className="line-clamp-4 text-label whitespace-pre-wrap wrap-anywhere">{text}</span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label-sm text-tertiary">{children}</span>
    </li>
  )
}

/** What somebody was writing when they lost the right to: their words are theirs. */
export function UnsentWords({ text }: { text: string }) {
  const { t } = useTranslation()
  if (!text.trim()) return null
  return (
    <div className="flex w-full min-w-0 flex-col gap-1 rounded-md border border-border bg-raised px-3 py-2" data-shared-unsent="">
      <p className="text-label-sm font-medium">{t('cloud.sharedChat.reader.unsent')}</p>
      <p dir="auto" className="text-label whitespace-pre-wrap wrap-anywhere select-text">{text}</p>
    </div>
  )
}
