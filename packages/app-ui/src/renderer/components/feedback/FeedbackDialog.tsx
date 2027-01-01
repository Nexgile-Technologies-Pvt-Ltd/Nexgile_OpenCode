/**
 * FeedbackDialog — the user-facing "Send feedback" form (issue #89, CW-23).
 *
 * The user picks a type (problem, idea, other), writes a message and chooses
 * whether to attach diagnostics (app version, OS, the open chat's ID; never chat
 * content). The main process saves a copy on this computer and sends it when a
 * feedback endpoint is set.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { SettingsSegmentedControl } from '@/components/settings/SettingsSegmentedControl'
import { useRegisterModal } from '@/context/ModalContext'
import { showFileLabel } from '@/lib/file-place'
import type { FeedbackCategory } from '@nexgile/shared/feedback'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

/** Same limit the main process enforces (MAX_FEEDBACK_LENGTH). */
const MAX_LENGTH = 10_000

interface FeedbackDialogProps {
  open: boolean
  onClose: () => void
  /** The chat that is open, attached with the diagnostics. */
  sessionId?: string
  workspaceId?: string
}

export function FeedbackDialog({ open, onClose, sessionId, workspaceId }: FeedbackDialogProps) {
  const { t } = useTranslation()
  const [category, setCategory] = React.useState<FeedbackCategory>('bug')
  const [message, setMessage] = React.useState('')
  const [includeDiagnostics, setIncludeDiagnostics] = React.useState(true)
  const [sending, setSending] = React.useState(false)
  const [endpointConfigured, setEndpointConfigured] = React.useState<boolean | null>(null)
  const diagnosticsId = React.useId()

  useRegisterModal(open, onClose)

  // Fresh form each time it opens; ask whether feedback is sent or only saved
  React.useEffect(() => {
    if (!open) return
    setCategory('bug')
    setMessage('')
    setIncludeDiagnostics(true)
    setSending(false)
    window.electronAPI.getFeedbackStatus()
      .then(status => setEndpointConfigured(status.endpointConfigured))
      .catch(() => setEndpointConfigured(false))
  }, [open])

  const trimmed = message.trim()
  const canSend = trimmed.length > 0 && trimmed.length <= MAX_LENGTH && !sending

  const sameOpening = useSameOpening(open)
  const handleSend = async () => {
    if (!canSend) return
    setSending(true)
    const isThisOne = sameOpening()
    try {
      const result = await window.electronAPI.submitFeedback({
        category,
        message: trimmed,
        includeDiagnostics,
        sessionId,
        workspaceId,
      })
      const showFile = {
        label: showFileLabel(t),
        onClick: () => { void window.electronAPI.showInFolder(result.filePath) },
      }
      if (result.delivered) {
        toast.success(t('feedback.sent'))
      } else if (result.deliveryError) {
        toast.warning(t('feedback.savedNotSent'), { description: result.deliveryError, action: showFile })
      } else {
        toast.success(t('feedback.saved'), { description: result.filePath, action: showFile })
      }
      if (isThisOne()) onClose()
    } catch (error) {
      toast.error(t('feedback.failed'), { description: error instanceof Error ? error.message : String(error) })
      if (isThisOne()) setSending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('feedback.title')}</DialogTitle>
          <DialogDescription>
            {endpointConfigured === false ? t('feedback.descriptionLocal') : t('feedback.description')}
          </DialogDescription>
        </DialogHeader>

        <SavingFields saving={sending} className="contents">
        <SettingsSegmentedControl<FeedbackCategory>
          aria-label={t('feedback.typeLabel')}
          className="justify-self-start"
          value={category}
          onValueChange={setCategory}
          options={[
            { value: 'bug', label: t('feedback.typeBug') },
            { value: 'idea', label: t('feedback.typeIdea') },
            { value: 'other', label: t('feedback.typeOther') },
          ]}
        />

        <Textarea
          autoFocus
          aria-label={t('feedback.messageLabel')}
          placeholder={category === 'bug' ? t('feedback.placeholderBug') : category === 'idea' ? t('feedback.placeholderIdea') : t('feedback.placeholderOther')}
          value={message}
          maxLength={MAX_LENGTH}
          className="min-h-32 max-h-80"
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            // Cmd/Ctrl+Enter sends; plain Enter is a new line
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              void handleSend()
            }
          }}
        />

        <div className="flex items-start justify-between gap-4">
          <label htmlFor={diagnosticsId} className="min-w-0 flex-1 cursor-pointer select-none">
            <div className="text-label">{t('feedback.includeDiagnostics')}</div>
            <div className="text-caption text-secondary">{t('feedback.includeDiagnosticsDesc')}</div>
          </label>
          <Switch id={diagnosticsId} checked={includeDiagnostics} onCheckedChange={setIncludeDiagnostics} />
        </div>
        </SavingFields>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!canSend} onClick={() => void handleSend()}>
            {t('feedback.send')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
