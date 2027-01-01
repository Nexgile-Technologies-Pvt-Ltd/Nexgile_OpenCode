/**
 * The status line (SPC-03 step 6): one sentence per SPC-02 provider status (`statusLine`), announced politely when it
 * changes. `signedOut` links to sign-in with `returnTo` set to this document; `offlineStale` offers **Send them** and
 * **Discard**; a content error from a newer version of the app replaces the line. On the page of a document (`onlyTrouble`)
 * the line is seen only when something is wrong or takes long: no line means that all is stored.
 */
import { formatDateTime } from '../../format'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CollabReadOnlyReason, CollabStatus, SpecDocumentKind } from '@nexgile/spec-editor'
import { signInPathFor } from '../../shell/return-to'
import { statusLine, type StatusTone } from './status'

const TONES: Record<StatusTone, string> = {
  neutral: 'text-foreground/70',
  busy: 'text-foreground/70',
  warning: 'text-foreground',
  danger: 'text-destructive',
}

export interface ConnectionStatusProps {
  status: CollabStatus
  reason: CollabReadOnlyReason | null
  pending: number
  /** Whether the browser keeps what is typed offline. */
  keepsCopy: boolean
  /** The server takes no change at the moment. */
  noChanges?: boolean
  /** The page is shown to read: this person changes nothing now. */
  onlyReads?: boolean
  /** `specs.coediting` is off (from OPS-16's flags, before the socket said so too). */
  featureOff: boolean
  contentError: boolean
  /** When the oldest unsent edit was made (for `offlineStale`). */
  staleSince?: string | null
  returnTo: string
  /** The document's kind, for the size limit `too-large` names. */
  kind?: SpecDocumentKind
  onlyTrouble?: boolean
  onSendStale(): void
  onDiscardStale(): void
}

/** Connecting and saving are not mentioned before this. */
const SLOW_MS = 3_000

function useIsSlow(isBusy: boolean): boolean {
  const [isSlow, setSlow] = useState(false)
  useEffect(() => {
    if (!isBusy) return setSlow(false)
    const timer = setTimeout(() => setSlow(true), SLOW_MS)
    return () => clearTimeout(timer)
  }, [isBusy])
  return isBusy && isSlow
}

export function ConnectionStatus({ status, reason, pending, keepsCopy, noChanges = false, onlyReads = false, featureOff, contentError, staleSince, returnTo, kind, onlyTrouble = false, onSendStale, onDiscardStale }: ConnectionStatusProps) {
  const { t, i18n } = useTranslation()
  const line = contentError
    ? { key: 'specs.editor.status.contentError', tone: 'danger' as const, status: 'content-error' }
    : featureOff && (status === 'synced' || status === 'connected' || status === 'connecting' || status === 'read-only')
      ? { key: 'specs.editor.status.off', tone: 'warning' as const, status }
      : statusLine(status, reason, pending, kind, keepsCopy, onlyReads, noChanges)
  const isSlow = useIsSlow(line.tone === 'busy')
  const isSeen = !onlyTrouble || isSlow || line.tone === 'warning' || line.tone === 'danger'
  const date = staleSince ? formatDateTime(staleSince, { locale: i18n.language || 'en' }) : ''
  return (
    <div className={isSeen ? `flex flex-wrap items-center gap-2 text-label-sm ${TONES[line.tone]}` : 'sr-only'} data-collab-status={line.status}>
      <span role="status" aria-live="polite">{t(line.key, { date })}</span>
      {status === 'signed-out' && !contentError && (
        <a href={signInPathFor(returnTo)} className="text-accent underline underline-offset-2" data-sign-in-again="">
          {t('specs.editor.status.signInAgain')}
        </a>
      )}
      {status === 'offline-stale' && !contentError && (
        <span className="flex gap-2">
          <button type="button" className="rounded border border-border px-2 py-0.5" onClick={onSendStale} data-send-stale="">{t('specs.editor.status.sendStale')}</button>
          <button type="button" className="rounded border border-border px-2 py-0.5" onClick={onDiscardStale} data-discard-stale="">{t('specs.editor.status.discardStale')}</button>
        </span>
      )}
    </div>
  )
}
