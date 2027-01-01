/** The files that Studio keeps for the tries of a project (FIL-1), with who handed them in and when they go. Whoever may change the package can delete one before. */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioKeptFile } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatBytes, formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SUMMARY } from '../tests/parts'
import { tryFileProblem } from './errors'
import { useKeptFiles, type KeptFiles } from './kept-files'

export function HandedIn({ kept }: { kept: KeptFiles }) {
  const { t } = useTranslation()
  const { files } = useKeptFiles(kept)
  const [asked, setAsked] = useState<StudioKeptFile | null>(null)
  const box = useRef<HTMLDetailsElement>(null)
  if (!files?.length) return null
  return (
    <details ref={box} className="min-w-0" data-handed-in={files.length}>
      <summary className={SUMMARY}>{t('studio.files.kept.title', { count: files.length })}</summary>
      <div className="mt-2 flex min-w-0 flex-col gap-2">
        <p className="text-label-sm text-secondary">{t('studio.files.kept.about')}</p>
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
          {files.map((one) => (
            <li key={one.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" data-kept-file={one.id}>
              <span className="flex min-w-0 flex-1 basis-48 flex-col">
                <span dir="auto" className="font-medium wrap-anywhere">{written(one.name)}</span>
                <span className="text-label-sm text-secondary wrap-anywhere">{t(one.addedBy?.name ? 'studio.files.kept.one' : 'studio.files.kept.oneOfSomebody', { size: formatBytes(one.bytes), name: one.addedBy?.name, date: formatDate(one.goneAt) })}</span>
              </span>
              <SecondaryButton onClick={() => setAsked(one)} aria-label={t('studio.files.kept.deleteOne', { name: one.name })} data-delete-kept="">{t('studio.files.kept.delete')}</SecondaryButton>
            </li>
          ))}
        </ul>
      </div>
      {asked && (
        <ConfirmDialog
          name="studio-delete-try-file" title={t('studio.files.kept.deleteOne', { name: asked.name })} description={<p>{t('studio.files.kept.deleteAbout')}</p>} danger
          confirmLabel={t('studio.files.kept.delete')} busyLabel={t('studio.files.kept.deleting')} describe={tryFileProblem} onClose={() => setAsked(null)}
          onConfirm={async () => {
            await kept.delete(asked.id)
            setAsked(null)
            focusSoon(() => box.current?.querySelector<HTMLElement>('[data-delete-kept]') ?? box.current?.querySelector<HTMLElement>('summary'))
          }}
        />
      )}
    </details>
  )
}
