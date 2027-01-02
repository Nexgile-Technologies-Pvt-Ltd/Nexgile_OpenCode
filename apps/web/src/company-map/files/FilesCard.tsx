/** On the tab Drafts: the whole map as files, out for everybody who reads it, and in again for whoever may write (USE-9, docs/cloud/company-map-as-code.md). */
import { FolderGit2 } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { LoadingStatus } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { fileNameOf } from '../../specs/file-name'
import { CARD, ICON_TILE, SECTION_TITLE } from '../../studio/layout'
import { Problem } from '../../studio/ontology/parts'
import type { FilesClient } from './files-store'

export interface FilesCardProps {
  client: FilesClient
  orgId: string
  /** The page that brings files in. Null: this person may not write. */
  inHref: string | null
  save?: typeof saveBlobAs
}

export function FilesCard({ client, orgId, inHref, save = saveBlobAs }: FilesCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const [status, setStatus] = useState<'packing' | { error: unknown } | null>(null)
  const isBusy = useRef(false)
  const download = async () => {
    if (isBusy.current) return
    isBusy.current = true
    setStatus('packing')
    try {
      const answer = await client.download('companyMapFiles.get', { params: { orgId }, query: { as: 'zip' } })
      save(await answer.blob(), fileNameOf(answer.headers.get('content-disposition'), 'company-map.zip'))
      setStatus(null)
    } catch (error) { setStatus({ error }) } finally { isBusy.current = false }
  }
  return (
    <section aria-labelledby={id} className={CARD} data-map-files="">
      <div className="flex min-w-0 items-start gap-4 max-sm:flex-col">
        <span className={ICON_TILE}><FolderGit2 aria-hidden="true" className="size-5" /></span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h2 id={id} className={SECTION_TITLE}>{t('companyMap.files.title')}</h2>
          <p className="max-w-2xl text-secondary">{t('companyMap.files.about')}</p>
          {status !== null && status !== 'packing' && <Problem error={status.error} />}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <SecondaryButton onClick={() => void download()} aria-disabled={status === 'packing' || undefined} data-map-files-get="">{t('companyMap.files.get')}</SecondaryButton>
            {inHref !== null && <ShellLink href={inHref} className={SECONDARY_BUTTON_CLASS} data-map-files-in="">{t('companyMap.files.in')}</ShellLink>}
            <div role="status" className="empty:sr-only">{status === 'packing' && <LoadingStatus>{t('companyMap.files.doing.packing')}</LoadingStatus>}</div>
          </div>
        </div>
      </div>
    </section>
  )
}
