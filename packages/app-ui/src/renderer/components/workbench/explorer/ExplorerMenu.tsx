/**
 * SHW-6: the menu of a file or a folder in the tree: **Open in VS Code**, and in the browser **Download**, a folder as one .zip file (`cloud.folder_download`).
 * Where there is neither for this person, the tree is as it was, and the browser's own menu opens.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { ContextMenu, ContextMenuTrigger, StyledContextMenuContent, StyledContextMenuItem } from '@/components/ui/styled-context-menu'
import { OpenInVsCodeItem } from '@/components/files/OpenInVsCode'
import { useComputerEditor, useFeatureOn, useWebEditor, type HostEditorPlace } from '@/host'
import { filesAreHere } from '@/lib/file-place'
import { getPathBasename } from '@/lib/platform'

export function ExplorerMenu({ placeOf, children }: { placeOf(path: string): HostEditorPlace | null; children: React.ReactElement }) {
  const { t } = useTranslation()
  const editor = useWebEditor()
  const ownEditor = useComputerEditor()
  const canDownload = useFeatureOn('cloud.folder_download') && !filesAreHere()
  const [place, setPlace] = React.useState<HostEditorPlace | null>(null)
  if (!editor && !ownEditor && !canDownload) return children
  const download = ({ folder, file }: HostEditorPlace) => {
    if (!file) return void (folder && window.electronAPI.downloadFolder?.(folder))
    // eslint-disable-next-line craft-links/no-direct-file-open -- somebody asks for the file itself, not to see it
    window.electronAPI.openFile(file).catch(() => toast.error(t('web.files.downloadFailed', { name: getPathBasename(file) })))
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        onContextMenu={(event) => {
          const path = (event.target as HTMLElement).closest<HTMLElement>('[data-path]')?.dataset.path
          const at = path === undefined ? null : placeOf(path)
          setPlace(at)
          // Beside the rows there is nothing to open
          if (!at) event.preventDefault()
        }}
      >
        {children}
      </ContextMenuTrigger>
      <StyledContextMenuContent>
        <OpenInVsCodeItem place={place} item={StyledContextMenuItem} />
        {canDownload && place && (
          <StyledContextMenuItem onClick={() => download(place)}>
            <Download className="h-3.5 w-3.5" />
            <span className="flex-1">{place.file ? t('web.files.download') : t('web.files.folder.download')}</span>
          </StyledContextMenuItem>
        )}
      </StyledContextMenuContent>
    </ContextMenu>
  )
}
