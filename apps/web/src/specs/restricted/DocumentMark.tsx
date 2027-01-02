/**
 * TRC-9: the mark "Rests on restricted sources" above a document, with the strictest label, for everybody who opens it: how many files
 * and never which. An Admin of the project takes it away with a reason; a source that comes later brings it back. On the page of
 * a document with its frame (PGE-2) it is a card over the panel for whoever can do something about it, and a line in the panel
 * for everybody else.
 */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { MARK_REMOVAL_REASON_MAX_CHARS, type DocumentMark as Mark, type DocumentRestricted, type PlatformClient } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { CONFIRM_PROBLEM, ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useLoaded } from '../../settings/components/use-loaded'
import { platform } from '../../shell/platform'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import { InFrame, useDocumentFrame } from '../editor/DocumentFrame'
import { useDocumentAlerts } from '../editor/DocumentAlerts'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'
import { labelOf, removalProblem, restsOn } from './model'

export function DocumentMark({ ctx, client = platform }: { ctx: SpecDocumentContext; client?: Pick<PlatformClient, 'call'> }) {
  const { orgId, documentId } = ctx
  const params = { orgId, documentId }
  const { state, refresh, set } = useLoaded(`mark:${documentId}`, () => client.call('specs.documentMarks.get', { params }))
  // an accepted suggestion, another source, a label that changed
  useProjectEventsOf(orgId, eventsProjectOf(ctx), () => true, refresh)
  useEffect(() => {
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])
  // a mark that cannot be read now is no reason to disturb the document
  if (state.status !== 'ready') return null
  return <DocumentMarkView restricted={state.data} onRemove={async (mark, reason) => set(await client.call('specs.documentMarks.remove', { params, body: { mark, reason } }))} onStale={refresh} />
}

export function DocumentMarkView({ restricted, onRemove, onStale }: { restricted: DocumentRestricted; onRemove(mark: string, reason: string): Promise<void>; onStale?(): void }) {
  const { t, i18n } = useTranslation()
  const [removing, setRemoving] = useState<Mark | null>(null)
  const { mark, mayRemove, removed } = restricted
  const locale = i18n.language || 'en'
  const isFrame = useDocumentFrame() !== null
  const isCard = useDocumentAlerts('restricted-sources', [
    mark && mayRemove && { id: 'restricted-sources', weight: 20, kind: 'warning', title: t('specs.restricted.mark.title', { label: labelOf(mark, t) }), text: restsOn(mark, 'project', t, locale)[0] ?? '', main: { label: t('specs.restricted.mark.remove'), onPress: () => setRemoving(mark) } },
  ]) && mayRemove
  const inPlace = (line: ReactNode) => (isFrame ? <InFrame part="about">{line}</InFrame> : line)
  const dialog = removing && <RemoveMark onClose={() => setRemoving(null)} onRemove={async (reason) => {
    await onRemove(removing.mark, reason)
    setRemoving(null)
  }} onStale={onStale} />
  if (!mark) {
    if (!removed) return null
    return inPlace(
      <p className="min-w-0 text-label-sm text-foreground/70 wrap-anywhere" data-document-mark-removed="">
        {t('specs.restricted.mark.removed', { name: removed.personName ?? t('specs.members.unnamed'), date: formatDate(removed.at, { locale }), reason: removed.reason })}
      </p>,
    )
  }
  if (isCard) return dialog
  return inPlace(
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-info/50 bg-info/10 px-3 py-2 text-label-sm" data-document-mark={mark.label ?? ''}>
      <ShieldAlert aria-hidden="true" className="size-4 shrink-0" />
      <div className="min-w-0 flex-1 basis-48">
        <p className="font-medium wrap-anywhere">{t('specs.restricted.mark.title', { label: labelOf(mark, t) })}</p>
        <p className="text-foreground/70 wrap-anywhere">{restsOn(mark, 'project', t, locale)[0]}</p>
      </div>
      {mayRemove && <SecondaryButton onClick={() => setRemoving(mark)} data-document-mark-remove="">{t('specs.restricted.mark.remove')}</SecondaryButton>}
      {dialog}
    </div>,
  )
}

/** The dialog says that the reason is missing in the place where it says any other refusal. */
const NO_REASON = new Error('A reason is missing.')

function RemoveMark({ onClose, onRemove, onStale }: { onClose(): void; onRemove(reason: string): Promise<void>; onStale?: (() => void) | undefined }) {
  const { t } = useTranslation()
  const id = useId()
  const [reason, setReason] = useState('')
  const [missing, setMissing] = useState(false)
  return (
    <ConfirmDialog
      name="remove-document-mark"
      title={t('specs.restricted.mark.removeTitle')}
      description={<p>{t('specs.restricted.mark.removeHint')}</p>}
      confirmLabel={t('specs.restricted.mark.remove')}
      busyLabel={t('specs.restricted.mark.removing')}
      onClose={onClose}
      describe={(error) => {
        if (error === NO_REASON) return { key: 'specs.restricted.mark.reasonMissing' }
        const problem = removalProblem(error)
        if (problem.key === 'specs.restricted.mark.stale') onStale?.()
        return problem
      }}
      onConfirm={async () => {
        const text = reason.trim()
        setMissing(text === '')
        if (text === '') throw NO_REASON
        await onRemove(text)
      }}
    >
      <label htmlFor={id} className="flex flex-col gap-1 text-label-sm font-medium">{t('specs.restricted.mark.reason')}</label>
      <textarea id={id} rows={3} maxLength={MARK_REMOVAL_REASON_MAX_CHARS} value={reason} onChange={(event) => setReason(event.target.value)} aria-invalid={missing} aria-describedby={missing ? CONFIRM_PROBLEM : undefined} className={`${SPECS_FIELD} py-2`} data-document-mark-reason="" />
    </ConfirmDialog>
  )
}
