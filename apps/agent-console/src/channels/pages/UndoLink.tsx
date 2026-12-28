/** Ends the link between a person of a chat program and their account here, after a second look. */
import { useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Lingers } from '../../ui/Lingers.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { visible } from '../../ui/outside.ts'
import { Question } from '../../ui/Question.tsx'

export interface UndoneLink {
  id: string
  name: string
  channelTitle: string
}

export interface UndoLinkProps<T extends UndoneLink> {
  area: string
  link: T
  /** The link of the person who looks. */
  isOwn?: boolean
  /** When the list came. */
  at: number | null
  refresh(): Promise<void>
  onUndone(link: T): void
  /** No answer came: the list says whether the link is gone. */
  onLost(link: T): void
}

export function UndoLink<T extends UndoneLink>({ area, link, isOwn = false, at, refresh, onUndone, onLost }: UndoLinkProps<T>) {
  const { t } = useTexts()
  const { client, answers } = useConsole()
  const [state, setState] = useState<'idle' | 'asks' | 'sends' | Lost | ApiError>('idle')
  const wasAsked = useRef(false)
  const [name, channel] = [visible(link.name), link.channelTitle]
  const undo = async (): Promise<void> => {
    setState('sends')
    try {
      const which = { params: { area, link: link.id } }
      await (isOwn ? client('my_channel_links.undo', which) : client('channel_links.undo', which))
    } catch (error) {
      // somebody else was faster: the link is gone, and that is what was wanted
      if (!(error instanceof ApiError && error.code === 'not_found')) {
        const failure = failureOf(error)
        setState(failure)
        if (failure instanceof Lost) onLost(link)
        return void refresh()
      }
    }
    onUndone(link)
    // the other parts of the page have it too
    void answers.ask('channels.list', { params: { area } })
    if (!isOwn) void answers.ask('my_channel_links.list', { params: { area } })
    await refresh()
  }
  return (
    <div>
      <Lingers isShown={state === 'idle'}>
        <Button
          autoFocus={wasAsked.current}
          aria-label={t(isOwn ? 'channels.undo.of.own' : 'channels.undo.of', { name, channel })}
          onClick={() => {
            wasAsked.current = true
            setState('asks')
          }}
        >
          {t('channels.undo')}
        </Button>
      </Lingers>
      <Lingers isShown={state !== 'idle'}>
        <Question text={t(isOwn ? 'channels.undo.more.own' : 'channels.undo.more', { name, channel })} sure={t('channels.undo.sure')} isSending={state === 'sends'} onSure={() => void undo()} onBack={() => setState('idle')} />
      </Lingers>
      <div role="alert" className="mt-3 empty:hidden">
        {state instanceof Lost && <NoAnswer text="channels.undo.unsure" at={at} lost={state} />}
      </div>
      {state instanceof ApiError && <ErrorNotice error={state} />}
    </div>
  )
}
