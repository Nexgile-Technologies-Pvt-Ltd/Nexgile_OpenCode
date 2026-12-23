/**
 * **Remove** one source of a connection (SRC-4.2, #902), for the people who decide about it: what happens to its copies,
 * with their number; nothing is picked beforehand. The connection and its other sources stay.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeSourceDeleteQuery, PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { Choice } from '../../settings/components/form-fields'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { isLetGo, sourceProblem, type ConnectedSource } from './sources-model'

export type Copies = NonNullable<KnowledgeSourceDeleteQuery['copies']>

export interface RemoveSourceDialogProps {
  source: ConnectedSource
  orgId: string
  client: Pick<PlatformClient, 'call'>
  onRemoved(copies: Copies): void
  onClose(): void
}

export function RemoveSourceDialog({ source, orgId, client, onRemoved, onClose }: RemoveSourceDialogProps) {
  const { t, i18n } = useTranslation()
  const files = source.fileCount
  const [copies, setCopies] = useState<Copies | null>(files === 0 ? 'keep' : null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  const values = { count: files, number: formatNumber(files, { locale: i18n.language || 'en' }) }

  async function remove() {
    if (running.current || !copies) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.knowledge.sources.delete', { params: { orgId, sourceId: source.id }, query: { copies } })
      onRemoved(copies)
    } catch (error) {
      setProblem(sourceProblem(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="remove-source"
      wide
      scrollBody={false}
      title={t('specs.knowledge.remove.title', { source: source.name })}
      description={<p>{t(isLetGo(source) ? 'specs.knowledge.remove.helpLetGo' : 'specs.knowledge.remove.help')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void remove()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>
            {t('specs.knowledge.cancel')}
          </SecondaryButton>
          <DangerButton type="submit" disabled={busy || !copies} data-remove-source="">
            {t(busy ? 'specs.knowledge.remove.removing' : 'specs.knowledge.remove.confirm')}
          </DangerButton>
        </>
      }
    >
      {files === 0 ? (
        <p className="text-label-sm">{t('specs.knowledge.remove.noFiles')}</p>
      ) : (
        <Choice
          legend={t('specs.knowledge.remove.question', values)}
          name="copies"
          value={copies}
          busy={busy}
          onPick={(next: Copies) => setCopies(next)}
          options={[
            { value: 'keep', label: t('specs.knowledge.remove.keep'), hint: t(isLetGo(source) ? 'specs.knowledge.remove.keepHintLetGo' : 'specs.knowledge.remove.keepHint') },
            { value: 'delete', label: t('specs.knowledge.remove.delete', values), hint: t('specs.knowledge.remove.deleteHint') },
          ]}
        />
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
