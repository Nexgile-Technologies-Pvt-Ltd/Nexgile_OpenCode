/**
 * DRD-14: before a recording is uploaded, the person says that everyone in it agreed. Nothing is sent before that, also
 * nothing of the other files they picked with it. The server asks for the same word, and its audit log keeps whose it is.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { sizeWords } from './model'
import { recordingTypeOf } from './recordings-model'
import type { PickedFile } from './upload'

export interface RecordingsAgreedDialogProps {
  orgId: string
  picked: readonly PickedFile[]
  client: Pick<PlatformClient, 'call'>
  onAgreed(): void
  onClose(): void
}

export function RecordingsAgreedDialog({ orgId, picked, client, onAgreed, onClose }: RecordingsAgreedDialogProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [agreed, setAgreed] = useState(false)
  const [keeps, setKeeps] = useState<boolean | null>(null)
  const recordings = picked.filter((f) => recordingTypeOf(f))
  const others = picked.length - recordings.length

  // what becomes of the recording; when that cannot be read, the sentence says that the organisation decides it
  useEffect(() => {
    let current = true
    client.call('orgs.keepRecordings.get', { params: { orgId } }).then(
      ({ enabled }) => current && setKeeps(enabled),
      () => undefined,
    )
    return () => {
      current = false
    }
  }, [client, orgId])

  return (
    <SettingsDialog
      name="recordings-agreed"
      wide
      scrollBody
      title={t('specs.knowledge.recordings.agree.title')}
      description={<p>{t('specs.knowledge.recordings.agree.help')}</p>}
      onClose={onClose}
      onSubmit={() => {
        if (agreed) onAgreed()
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} data-recordings-cancel="">
            {t('specs.knowledge.cancel')}
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={!agreed} data-recordings-upload="">
            {t('specs.knowledge.recordings.agree.upload')}
          </PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-3 text-label-sm">
        <ul className="flex flex-col gap-1" aria-label={t('specs.knowledge.recordings.agree.files')} data-recordings-picked={recordings.length}>
          {recordings.map((f, i) => (
            <li key={i} className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className="min-w-0 break-all font-medium">{f.name}</span>
              <span className="text-foreground/70">{sizeWords(f.size, i18n.language || 'en')}</span>
            </li>
          ))}
        </ul>
        {others > 0 && <p className="text-foreground/70" data-recordings-others="">{t('specs.knowledge.recordings.agree.others', { count: others })}</p>}
        <p data-recordings-keeps={String(keeps)}>
          {t(keeps === null ? 'specs.knowledge.recordings.agree.keepsUnknown' : keeps ? 'specs.knowledge.recordings.agree.keeps' : 'specs.knowledge.recordings.agree.deletes')}
        </p>
        <label className="flex items-start gap-3 rounded-md border border-border p-3 font-medium">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} aria-describedby={`${id}-record`} data-recordings-agree="" />
          <span className="min-w-0">{t('specs.knowledge.recordings.agree.label', { count: recordings.length })}</span>
        </label>
        <p id={`${id}-record`} className="text-foreground/70">{t('specs.knowledge.recordings.agree.record')}</p>
      </div>
    </SettingsDialog>
  )
}
