/** Whether an action can be undone: on the page of the approval and in a conversation. */
import { useTexts } from '../../state/console.tsx'
import type { Approval } from '../words.ts'

/** Its words carry it: the colour and the sign only repeat them. */
export function Undo({ effect, id }: { effect: Approval['effect']; id?: string }) {
  const { t } = useTexts()
  return (
    <p id={id} className={effect === 'final' ? 'font-semibold text-destructive' : 'font-medium'}>
      {effect === 'final' && <span aria-hidden>⚠ </span>}
      {t(`inbox.effect.${effect}`)}
    </p>
  )
}
