import { useTranslation } from 'react-i18next'
import { ArrowUp, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * Round send control, the same 28px as the toolbar chips beside it (36px ≤ 768px via the
 * `send-btn` hook, like the chips' `input-toolbar-btn`). Neutral while empty (the primary's
 * disabled fill), solid accent when ready, and the same solid accent as Stop while processing —
 * the control morphs instead of going grey, so a running turn reads as live and stoppable.
 * Press scales to .94 (spec §6.3). Every message box uses it (the chat's, and ComposerCard's).
 */
const SEND_BASE = 'send-btn shrink-0 rounded-full enabled:active:[transform:scale(calc(1_-_0.06*var(--motion-scale)))]'

interface SendButtonProps {
  /** Processing: renders Stop instead of Send */
  isProcessing: boolean
  /** Send is not possible (no content, disabled input or tutorial gate) */
  disabled: boolean
  onStop: () => void
  /** Sends on click instead of submitting the form it sits in (a box without a form) */
  onSend?: () => void
  /** Names, tooltips and test ids of a box's own (the chat's when absent) */
  sendLabel?: string
  sendTitle?: string
  stopLabel?: string
  stopTitle?: string
  sendTestId?: string
  stopTestId?: string
}

export function SendButton({ isProcessing, disabled, onStop, onSend, sendLabel, sendTitle, stopLabel, stopTitle, sendTestId, stopTestId }: SendButtonProps) {
  const { t } = useTranslation()

  if (isProcessing) {
    return (
      <Button
        type="button"
        variant="primary"
        size="icon"
        aria-label={stopLabel ?? t('chat.stopResponse')}
        title={stopTitle}
        data-state="stop"
        className={SEND_BASE}
        onClick={onStop}
        data-testid={stopTestId}
      >
        <Square className="size-2.5 fill-current" />
      </Button>
    )
  }

  return (
    <Button
      type={onSend ? 'button' : 'submit'}
      variant="primary"
      size="icon"
      aria-label={sendLabel ?? t('shortcuts.sendMessage')}
      title={sendTitle}
      data-state={disabled ? 'idle' : 'ready'}
      className={SEND_BASE}
      disabled={disabled}
      onClick={onSend}
      data-tutorial={sendTestId ? undefined : 'send-button'}
      data-testid={sendTestId}
    >
      <ArrowUp className="size-4" />
    </Button>
  )
}
