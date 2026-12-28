/** A test message to the one who presses the button, in their own chat with the bot. */
import { useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Lost } from '../../state/lost.ts'
import { Button, type Look } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Said } from '../../ui/Voice.tsx'

/** Two of them do no harm, so nobody has to find out whether the first one was sent. */
export function TestMessage({ area, channel: { channel, title }, look, isInBox = false }: { area: string; channel: { channel: string; title: string }; look?: Look; isInBox?: boolean }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const [state, setState] = useState<'idle' | 'sends' | { outcome: Answer<'channels.test'>['outcome'] } | Lost | ApiError>('idle')
  const send = async (): Promise<void> => {
    setState('sends')
    try {
      setState(await client('channels.test', { params: { area, channel }, body: { language } }))
    } catch (error) {
      setState(error instanceof ApiError ? error : new Lost())
    }
  }
  const below = isInBox ? 'order-last basis-full empty:hidden' : 'mt-3 empty:hidden lg:col-span-full'
  const isKnown = typeof state === 'object' && 'outcome' in state
  return (
    <>
      <div className={isInBox ? 'contents' : 'mt-3 lg:mt-0 lg:justify-self-end'}>
        <Button look={look} aria-label={isInBox ? undefined : t('channels.test.of', { channel: title })} disabled={state === 'sends'} onClick={() => void send()}>
          {t(isInBox ? 'channels.test.send' : 'channels.test')}
        </Button>
      </div>
      <Said when={isKnown ? state : null} className={below}>
        {isKnown && <Notice kind={state.outcome === 'sent' ? 'good' : 'info'}>{t(`channels.test.${state.outcome}`, { channel: title })}</Notice>}
      </Said>
      <div role="alert" className={below}>
        {state instanceof Lost && <Notice kind="bad">{t('channels.test.unsure')}</Notice>}
      </div>
      {state instanceof ApiError && <div className={below}><ErrorNotice error={state} /></div>}
    </>
  )
}
