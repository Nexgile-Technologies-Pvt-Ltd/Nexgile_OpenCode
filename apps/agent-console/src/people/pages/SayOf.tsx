/** A button that says something about a person, such as that they have left, and asks once more before it does. */
import { useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Lingers } from '../../ui/Lingers.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { visible } from '../../ui/outside.ts'
import { Question } from '../../ui/Question.tsx'

export interface SayOfProps<T extends { id: string; shownName: string }> {
  person: T
  texts: { label: TextKey; of: TextKey; more: TextKey; sure: TextKey; unsure: TextKey }
  /** When the list came. */
  at: number | null
  send(person: T): Promise<unknown>
  refresh(): Promise<void>
  onDone(person: T): void
  /** No answer came: the list says whether it was done. */
  onLost(person: T): void
}

export function SayOf<T extends { id: string; shownName: string }>({ person, texts, at, send, refresh, onDone, onLost }: SayOfProps<T>) {
  const { t } = useTexts()
  const [state, setState] = useState<'idle' | 'asks' | 'sends' | Lost | ApiError>('idle')
  const wasAsked = useRef(false)
  const name = visible(person.shownName)
  const say = async (): Promise<void> => {
    setState('sends')
    try {
      await send(person)
    } catch (error) {
      // somebody else was faster, and it is as it was wanted
      if (!(error instanceof ApiError && error.code === 'not_found')) {
        const failure = failureOf(error)
        setState(failure)
        if (failure instanceof Lost) onLost(person)
        return void refresh()
      }
    }
    onDone(person)
    await refresh()
  }
  return (
    <div className="min-w-0">
      <Lingers isShown={state === 'idle'}>
        <Button
          autoFocus={wasAsked.current}
          aria-label={t(texts.of, { name })}
          onClick={() => {
            wasAsked.current = true
            setState('asks')
          }}
        >
          {t(texts.label)}
        </Button>
      </Lingers>
      <Lingers isShown={state !== 'idle'}>
        <Question text={t(texts.more, { name })} sure={t(texts.sure)} isSending={state === 'sends'} onSure={() => void say()} onBack={() => setState('idle')} />
      </Lingers>
      <div role="alert" className="mt-3 empty:hidden">
        {state instanceof Lost && <NoAnswer text={texts.unsure} at={at} lost={state} />}
      </div>
      {state instanceof ApiError && <ErrorNotice error={state} />}
    </div>
  )
}
