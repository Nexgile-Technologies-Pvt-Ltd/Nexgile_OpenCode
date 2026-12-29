/** Has a message read once more with the settings of now. A run that began already does not begin twice, so nobody is asked before. */
import { useState } from 'react'
import { type Answer, ApiError } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'

export type TakenAgain = { result: Answer<'event_addresses.take_again'> } | { error: ApiError | null }

export function TakeAgain({ area, address, arrival, label, onTaken }: { area: string; address: string; arrival: string; label?: string; onTaken(done: TakenAgain): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [isSending, setSending] = useState(false)
  const take = async (): Promise<void> => {
    if (isSending) return
    setSending(true)
    try {
      onTaken({ result: await client('event_addresses.take_again', { params: { area, address, arrival } }) })
    } catch (error) {
      onTaken({ error: error instanceof ApiError ? error : null })
    } finally {
      setSending(false)
    }
  }
  return (
    <Button aria-label={label} aria-disabled={isSending || undefined} onClick={() => void take()}>
      {t(isSending ? 'reason.sends' : 'addresses.again')}
    </Button>
  )
}
