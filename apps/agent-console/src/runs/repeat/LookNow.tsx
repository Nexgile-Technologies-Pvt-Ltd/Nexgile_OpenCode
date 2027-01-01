/** Asks the business system whether an action shows there, when a person wants to know before they decide. */
import { useState } from 'react'
import { useSend } from '../../inbox/use-send.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Said } from '../../ui/Voice.tsx'
import { Dot } from '../pages/StateMark.tsx'
import type { Times } from '../times.ts'
import { type LookedAt, lookWords } from './words.ts'

const nothing = async (): Promise<void> => undefined

/** `action`: its receipt in the ledger. `wasDone`: the record says that it was done. `of`: the id of the line about it. */
export function LookNow({ area, action, wasDone, times, of }: { area: string; action: string; wasDone: boolean; times: Times; of: string }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { state, send } = useSend(nothing)
  const [found, setFound] = useState<LookedAt | null>(null)
  const look = (): Promise<void> => send(() => client('actions.look', { params: { area, action } }), setFound)
  const said = found && lookWords(t, found, wasDone, times.time)
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-label" data-look={action}>
      <Button disabled={state.kind === 'sends'} aria-describedby={of} onClick={() => void look()}>
        {t(state.kind === 'sends' ? 'repeat.look.now' : 'repeat.look')}
      </Button>
      <Said isResult when={found?.at}>
        {said && (
          <span className="inline-flex items-center gap-2">
            <Dot tone={said.tone} />
            <span className="min-w-0 break-words">{said.text}</span>
          </span>
        )}
      </Said>
      <div role="alert" className="empty:hidden">
        {state.kind === 'error' && (state.error.reason === 'never_sent' ? t('repeat.look.neverSent') : <ErrorWords error={state.error} />)}
        {state.kind === 'unsure' && t('repeat.look.noAnswer')}
      </div>
    </div>
  )
}
