/** Where the person writes. What they have written stays until the Runtime has taken it, and the same message counts once, however often it is sent. */
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { ApiError, Unreachable } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Icon } from '../../ui/Icon.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { refusalWords } from '../words.ts'

export interface ComposerProps {
  /** With whom the person talks. */
  agent: string
  /** The name of the request: the same one again is the same message. */
  send(text: string, key: string): Promise<unknown>
  /** What stands in the conversation as the newest message of the person. After an answer that got lost, it says whether the message has come. */
  newest: string | null
  onTaken(): void
  /** What stands beside the button that sends. */
  children?: ReactNode
}

export function Composer({ agent, send, newest, onTaken, children }: ComposerProps) {
  const texts = useTexts()
  const { t } = texts
  const { voice } = useConsole()
  const id = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState('')
  const [isSending, setSending] = useState(false)
  const [error, setError] = useState<ApiError | Unreachable | null>(null)
  /** Of the message as it stands there. Another text is another message. */
  const sent = useRef<{ text: string; key: string } | null>(null)
  const isBusy = useRef(false)
  const words = text.trim()

  const taken = (): void => {
    sent.current = null
    setText('')
    setError(null)
    voice.say(t('chat.sent'))
    onTaken()
  }
  const hasCome = error instanceof Unreachable && sent.current !== null && newest === sent.current.text
  useEffect(() => {
    if (hasCome) taken()
  }, [hasCome])

  const go = async (): Promise<void> => {
    if (isBusy.current) return
    if (words === '') return field.current?.focus()
    if (sent.current?.text !== words) sent.current = { text: words, key: crypto.randomUUID() }
    isBusy.current = true
    setSending(true)
    setError(null)
    try {
      await send(words, sent.current.key)
      taken()
    } catch (why) {
      if (!(why instanceof ApiError || why instanceof Unreachable)) throw why
      setError(why)
    } finally {
      isBusy.current = false
      setSending(false)
      field.current?.focus()
    }
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    void go()
  }
  const press = (event: KeyboardEvent): void => {
    // while somebody writes with an input method, such as for Japanese, Enter chooses a word
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    void go()
  }
  return (
    <form onSubmit={submit} className="space-y-1">
      <div role="alert" className="empty:hidden">
        {error && <Notice kind="bad">{refusalWords(texts, error)}</Notice>}
      </div>
      <label htmlFor={id} className="sr-only">
        {t('chat.write', { agent })}
      </label>
      <textarea
        ref={field}
        id={id}
        rows={2}
        value={text}
        readOnly={isSending}
        placeholder={t('chat.write', { agent })}
        aria-describedby={`${id}-how`}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={press}
        className={`${FIELD} field-sizing-content max-h-60 min-h-16 resize-none py-2`}
      />
      <div className="flex items-start justify-end gap-2">
        <p id={`${id}-how`} className="min-w-0 flex-1 text-label text-secondary">
          {t('chat.send.how')}
        </p>
        {children}
        <Button type="submit" look="main" className="shrink-0" disabled={isSending}>
          <Icon name="send" />
          {t('chat.send')}
        </Button>
      </div>
    </form>
  )
}
