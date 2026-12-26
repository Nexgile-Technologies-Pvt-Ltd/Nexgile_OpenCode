/** Asks once more before something is done that cannot be taken back. It takes the place of the button that was pressed, and the focus with it (`Lingers`). */
import { useId } from 'react'
import { useTexts } from '../state/console.tsx'
import { Button } from './Button.tsx'

export interface QuestionProps {
  /** What will happen. */
  text: string
  /** On the button that does it. */
  sure: string
  isSending: boolean
  onSure(): void
  onBack(): void
}

export function Question({ text, sure, isSending, onSure, onBack }: QuestionProps) {
  const { t } = useTexts()
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="space-y-3">
      <p id={id} className="text-label font-medium break-words">
        {text}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button autoFocus look="danger" disabled={isSending} onClick={onSure}>
          {sure}
        </Button>
        <Button disabled={isSending} onClick={onBack}>
          {t('reason.back')}
        </Button>
      </div>
    </div>
  )
}
