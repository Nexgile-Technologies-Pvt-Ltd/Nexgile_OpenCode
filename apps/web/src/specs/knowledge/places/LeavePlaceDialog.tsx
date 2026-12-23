/**
 * **Stop copying** (SRC-3.2, #899): nothing more is copied from the source, and what happens to the copies that are here,
 * with their number. Nothing is picked beforehand, unless there are none. The originals stay where they are.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeConnectionKind, KnowledgeSource, PlatformClient } from '@nexgile/platform-client'
import { DangerButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { CopiesQuestion } from '../../../settings/pages/ConnectionParts'
import { SpecsProblemNotice } from '../../components/parts'
import { placeProblem, type PlaceProblem } from './places-model'

export interface LeavePlaceDialogProps {
  orgId: string
  source: KnowledgeSource
  client: Pick<PlatformClient, 'call'>
  onLeft(copies: 'keep' | 'delete'): void
  onClose(): void
}

export function LeavePlaceDialog({ orgId, source, client, onLeft, onClose }: LeavePlaceDialogProps) {
  const { t } = useTranslation()
  const [copies, setCopies] = useState<'keep' | 'delete' | null>(source.fileCount === 0 ? 'keep' : null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PlaceProblem | null>(null)
  const running = useRef(false)

  async function leave() {
    if (running.current || !copies) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.knowledgePlaces.leave', { params: { orgId, sourceId: source.id }, query: { copies } })
      onLeft(copies)
    } catch (error) {
      setProblem(placeProblem(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="knowledge-leave"
      wide
      title={t('specs.knowledge.places.leave.title', { source: source.name })}
      description={<p>{t('specs.knowledge.places.leave.help')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void leave()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>
            {t('specs.knowledge.cancel')}
          </SecondaryButton>
          <DangerButton type="submit" disabled={busy || !copies} aria-disabled={busy || !copies} data-place-leave="">
            {t(busy ? 'specs.knowledge.places.leave.stopping' : 'specs.knowledge.places.leave.confirm')}
          </DangerButton>
        </>
      }
    >
      <CopiesQuestion kind={source.kind as KnowledgeConnectionKind} files={source.fileCount} value={copies} busy={busy} onPick={setCopies} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
