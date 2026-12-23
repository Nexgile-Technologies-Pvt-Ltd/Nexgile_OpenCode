/**
 * **Delete for legal reasons** (SRC-19), for the organisation's Owners and Admins: what goes with the file is read first and
 * listed (versions, attached files, other copies of its original, quotes of it), with what stays and for how long a
 * backup has it. Then it is gone at once, and its original is never copied again.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeFile, KnowledgeRemovalPreview, PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { sizeWords } from './model'
import { removalProblem } from './removal-model'

export interface LegalDeletionDialogProps {
  orgId: string
  file: Pick<KnowledgeFile, 'id' | 'name'>
  client: Pick<PlatformClient, 'call'>
  /** Every file that went, by its id. */
  onDeleted(fileIds: string[]): void
  /** It is not here any more. */
  onGone(problem: SpecsProblem): void
  onClose(): void
}

export function LegalDeletionDialog({ orgId, file, client, onDeleted, onGone, onClose }: LegalDeletionDialogProps) {
  const { t, i18n } = useTranslation()
  const [preview, setPreview] = useState<KnowledgeRemovalPreview | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [round, setRound] = useState(0)
  const running = useRef(false)
  // one key for the dialog: an answer that got lost is asked for again, not a second deletion
  const key = useRef(crypto.randomUUID())
  const leave = useRef(onGone)
  leave.current = onGone

  useEffect(() => {
    let current = true
    setProblem(null)
    client.call('specs.knowledgeRemovals.preview', { params: { orgId, fileId: file.id } }).then(
      (answer) => {
        if (current) setPreview(answer)
      },
      (error: unknown) => {
        if (!current) return
        const why = removalProblem(error)
        if (why.gone) leave.current(why)
        else setProblem(why)
      },
    )
    return () => {
      current = false
    }
  }, [client, orgId, file.id, round])

  async function remove() {
    if (running.current || !preview) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const { removals } = await client.call('specs.knowledgeRemovals.create', { params: { orgId, fileId: file.id } }, { idempotencyKey: key.current })
      onDeleted(removals.map((r) => r.fileId))
    } catch (error) {
      const why = removalProblem(error)
      if (why.gone) onGone(why)
      else {
        setProblem(why)
        setBusy(false)
      }
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="legal-deletion"
      wide
      scrollBody
      title={t('specs.knowledge.removal.legal.title', { name: file.name })}
      description={<p>{t('specs.knowledge.removal.legal.help')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void remove()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>
            {t('specs.knowledge.cancel')}
          </SecondaryButton>
          <DangerButton type="submit" disabled={busy || !preview} data-legal-deletion="">
            {t(busy ? 'specs.knowledge.removal.legal.deleting' : 'specs.knowledge.removal.legal.confirm')}
          </DangerButton>
        </>
      }
    >
      {!preview && !problem && <SkeletonRows rows={2} label={t('specs.knowledge.removal.legal.loading')} />}
      {preview && <LegalDeletionFacts preview={preview} locale={i18n.language || 'en'} />}
      <SpecsProblemNotice problem={problem} {...(preview ? {} : { onRetry: () => setRound((r) => r + 1) })} />
    </SettingsDialog>
  )
}

/** What goes and what stays, in words. */
export function LegalDeletionFacts({ preview, locale }: { preview: KnowledgeRemovalPreview; locale: string }) {
  const { t } = useTranslation()
  const number = (n: number) => formatNumber(n, { locale })
  return (
    <div className="flex min-w-0 flex-col gap-3 text-label-sm" data-legal-deletion-facts="">
      <div className="flex flex-col gap-1">
        <h3 className="font-medium">{t('specs.knowledge.removal.legal.goes')}</h3>
        <ul className="flex list-disc flex-col gap-1 ps-5">
          <li data-legal-versions={preview.versions}>{t('specs.knowledge.removal.legal.versions', { count: preview.versions, number: number(preview.versions), size: sizeWords(preview.bytes, locale) })}</li>
          {preview.attached > 0 && <li data-legal-attached={preview.attached}>{t('specs.knowledge.removal.legal.attached', { count: preview.attached, number: number(preview.attached) })}</li>}
          {preview.copies > 0 && <li data-legal-copies={preview.copies}>{t('specs.knowledge.removal.legal.copies', { count: preview.copies, number: number(preview.copies) })}</li>}
          {preview.quotes > 0 && <li data-legal-quotes={preview.quotes}>{t('specs.knowledge.removal.legal.quotes', { count: preview.quotes, number: number(preview.quotes) })}</li>}
        </ul>
      </div>
      {preview.hasOriginal && <p data-legal-original="">{t('specs.knowledge.removal.legal.original')}</p>}
      <p>{t('specs.knowledge.removal.legal.stays')}</p>
      <p>{t('specs.knowledge.removal.legal.backups')}</p>
    </div>
  )
}
