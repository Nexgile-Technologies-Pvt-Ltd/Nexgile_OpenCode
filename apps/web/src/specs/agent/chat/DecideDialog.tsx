/**
 * The question before Accept all or Reject all of a chat's suggestions (EDT-1.2, LIV-5): it names the documents and the suggestions, and
 * nothing is decided without its button.
 */
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { counted, type ChangesDecision } from './changes'

export interface Confirming {
  decision: ChangesDecision
  documentId: string | null
  documents: number
  suggestions: number
  title: string | null
  /** `askedUntil`, when the question was asked. */
  until: string
}

export function DecideDialog({ confirming, locale, onClose, onConfirm }: { confirming: Confirming; locale: string; onClose(): void; onConfirm(): Promise<void> }) {
  const { t } = useTranslation()
  const accept = confirming.decision === 'accept'
  const values = counted(t, locale, { suggestions: confirming.suggestions, documents: confirming.documents })
  const title =
    confirming.title === null
      ? t(accept ? 'specs.agent.chat.changes.confirm.acceptAllTitle' : 'specs.agent.chat.changes.confirm.rejectAllTitle', values)
      : t(accept ? 'specs.agent.chat.changes.confirm.acceptOneTitle' : 'specs.agent.chat.changes.confirm.rejectOneTitle', { ...values, title: confirming.title })
  return (
    <ConfirmDialog
      name="agent-chat-changes"
      danger={!accept}
      title={title}
      description={<p>{t(accept ? 'specs.agent.chat.changes.confirm.acceptDescription' : 'specs.agent.chat.changes.confirm.rejectDescription', values)}</p>}
      confirmLabel={t(accept ? 'specs.agent.chat.changes.confirm.accept' : 'specs.agent.chat.changes.confirm.reject', values)}
      busyLabel={t(accept ? 'specs.agent.chat.changes.accepting' : 'specs.agent.chat.changes.rejecting')}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  )
}
