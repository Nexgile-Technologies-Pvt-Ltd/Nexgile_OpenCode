/**
 * DOC-7: the specification, or one folder with everything in it, as a file: Markdown at once (**Download as one file**), or Word and
 * PDF through the dialog of SGN-3. The file is in the order of the contents, with a heading and its number for each folder
 * (apps/platform-api/src/specs/repo-sync/combined.ts, module `complete`).
 *
 * `usePartDownloads` is for a page that has its own menu; `PartDownloadMenu` is the button of the index page.
 */
import { useEffect, useRef, useState } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Download, FileDown, FileText } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { menuRow } from '../components/SpecMenu'
import { DOCUMENT_FILES_FLAG } from '../doc-files/model'
import { openFileDialog } from '../doc-files/request'
import { combinedProblem, fetchCombined, type CombinedDownloadClient } from '../repo/CombinedDownload'
import type { SpecsProblem } from '../specs-errors'
import type { PartRow } from './model'

export interface PartDownloads {
  /** Word and PDF are offered. */
  files: boolean
  busy: boolean
  problem: SpecsProblem | null
  /** One Markdown file of a folder; of the whole specification for null. */
  one(folder: DownloadFolder | null): Promise<void>
  /** Opens the dialog for Word and PDF. */
  file(folder: DownloadFolder | null): void
}

/** `title` is what the dialog says: the folder's number and name. */
export interface DownloadFolder {
  id: string
  title: string
}

export const downloadFolder = (row: Pick<PartRow, 'number' | 'title' | 'folder'>): DownloadFolder => ({ id: row.folder!.id, title: `${row.number} ${row.title}`.trim() })

export interface PartDownloadScope {
  orgId: string
  projectId: string
  projectKey: string
  client?: CombinedDownloadClient
  /** Saves the file (tests); a download link by default. */
  save?(blob: Blob, fileName: string): void
}

export function usePartDownloads({ orgId, projectId, projectKey, client = platform, save = saveBlobAs }: PartDownloadScope): PartDownloads {
  const files = useFlag(DOCUMENT_FILES_FLAG, orgId)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  return {
    files,
    busy,
    problem,
    async one(folder) {
      if (running.current) return
      running.current = true
      setBusy(true)
      setProblem(null)
      try {
        const file = await fetchCombined(client, { orgId, projectId, projectKey, module: 'complete', folderId: folder?.id })
        save(file.blob, file.fileName)
      } catch (error) {
        if (mounted.current) setProblem(combinedProblem(error))
      } finally {
        running.current = false
        if (mounted.current) setBusy(false)
      }
    },
    file: (folder) => openFileDialog(orgId, { of: 'page', projectId, modules: ['complete', 'specs', 'requirements'], folder: folder ?? undefined }),
  }
}

/** **Download**, with the two kinds of file. */
export function PartDownloadMenu({ downloads, folder, describedBy }: { downloads: PartDownloads; folder: DownloadFolder | null; describedBy?: string }) {
  const { t } = useTranslation()
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger asChild disabled={downloads.busy}>
        <SecondaryButton className="h-9 gap-2 px-2.5" aria-busy={downloads.busy} aria-describedby={describedBy} data-part-download="">
          <Download aria-hidden="true" className="size-4 shrink-0" />
          {downloads.busy ? t('specs.repo.combined.preparing') : t('specs.contents.download')}
          <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
        </SecondaryButton>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={4} collisionPadding={12} data-specs-segments="spacious" className="z-dropdown w-max max-w-[calc(100vw-1.5rem)] min-w-48 border border-border bg-background shadow-elev-2">
          <Menu.Item className={menuRow} onSelect={() => void downloads.one(folder)}><FileDown aria-hidden="true" className="size-4 shrink-0" />{t('specs.repo.combined.button')}</Menu.Item>
          {downloads.files && <Menu.Item className={menuRow} onSelect={() => downloads.file(folder)}><FileText aria-hidden="true" className="size-4 shrink-0" />{t('specs.docFiles.action')}</Menu.Item>}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
