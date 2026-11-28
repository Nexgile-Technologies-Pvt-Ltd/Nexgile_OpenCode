/**
 * Session Folders (multi-root sessions, E2-10, KR-20): the folders a session works in. The
 * working directory comes first (it is changed from the composer's folder menu); the extra
 * folders can be added and removed here. The agent's file tools, the editor's Explorer, Search
 * and Quick Open, and the Source Control pane work across all of them.
 *
 * Loaded on demand (SessionFoldersDialogHost); "Add Folder to Session…" opens it with the folder
 * picker already showing.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue } from 'jotai'
import { toast } from 'sonner'
import { Folder, FolderPlus, X } from 'lucide-react'
import { MAX_SESSION_ADDITIONAL_DIRECTORIES, isPathWithinFolder } from '@nexgile/shared/protocol'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ServerDirectoryBrowser } from '@/components/ServerDirectoryBrowser'
import { useDirectoryPicker } from '@/hooks/useDirectoryPicker'
import { getPathBasename } from '@/lib/platform'
import { sessionAtomFamily, sessionMetaMapAtom } from '@/atoms/sessions'
import { setSessionAdditionalDirectories } from '@/atoms/session-folders'

export interface SessionFoldersDialogProps {
  sessionId: string
  /** Show the folder picker as soon as the dialog opens */
  pickFolder?: boolean
  onClose: () => void
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '')
}

export default function SessionFoldersDialog({ sessionId, pickFolder, onClose }: SessionFoldersDialogProps) {
  const { t } = useTranslation()
  const session = useAtomValue(sessionAtomFamily(sessionId))
  const meta = useAtomValue(sessionMetaMapAtom).get(sessionId)
  const workingDirectory = session?.workingDirectory ?? meta?.workingDirectory
  const sessionFolderPath = session?.sessionFolderPath
  const primary = workingDirectory && workingDirectory !== sessionFolderPath ? workingDirectory : undefined
  const extras = React.useMemo(
    () => session?.additionalDirectories ?? meta?.additionalDirectories ?? [],
    [session?.additionalDirectories, meta?.additionalDirectories],
  )
  const [busy, setBusy] = React.useState(false)

  const save = React.useCallback(async (next: string[]) => {
    setBusy(true)
    try {
      await setSessionAdditionalDirectories(sessionId, next)
    } catch (error) {
      toast.error(t('sessionFolders.updateFailed', { error: errorText(error) }))
    } finally {
      setBusy(false)
    }
  }, [sessionId, t])

  const addFolder = React.useCallback((path: string) => {
    if ((primary && isPathWithinFolder(primary, path)) || extras.some(dir => isPathWithinFolder(dir, path))) {
      toast.info(t('sessionFolders.alreadyIncluded', { name: getPathBasename(path) || path }))
      return
    }
    void save([...extras, path])
  }, [extras, primary, save, t])

  const picker = useDirectoryPicker(addFolder)
  const { pickDirectory } = picker
  const picked = React.useRef(false)
  React.useEffect(() => {
    if (pickFolder && !picked.current) {
      picked.current = true
      pickDirectory()
    }
  }, [pickFolder, pickDirectory])

  const full = extras.length >= MAX_SESSION_ADDITIONAL_DIRECTORIES

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
        <DialogContent className="sm:max-w-[520px]" data-testid="session-folders-dialog">
          <DialogHeader>
            <DialogTitle>{t('sessionFolders.title')}</DialogTitle>
            <DialogDescription>{t('sessionFolders.description')}</DialogDescription>
          </DialogHeader>
          <ul className="flex flex-col gap-1" aria-label={t('sessionFolders.title')}>
            {primary && (
              <li className="flex min-h-9 items-center gap-2 rounded-md bg-fill-hover px-2" data-testid="session-folder" data-path={primary}>
                <Folder className="size-4 shrink-0 text-secondary" aria-hidden="true" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-label">{getPathBasename(primary) || primary}</span>
                  <span className="truncate text-label-sm text-tertiary" title={primary}>{primary}</span>
                </span>
                <span className="shrink-0 text-label-sm text-secondary">{t('sessionFolders.workingDirectory')}</span>
              </li>
            )}
            {extras.map(dir => {
              const name = getPathBasename(dir) || dir
              return (
                <li key={dir} className="flex min-h-9 items-center gap-2 rounded-md px-2 hover:bg-fill-hover" data-testid="session-folder" data-path={dir}>
                  <Folder className="size-4 shrink-0 text-secondary" aria-hidden="true" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-label">{name}</span>
                    <span className="truncate text-label-sm text-tertiary" title={dir}>{dir}</span>
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={t('sessionFolders.remove', { name })}
                    title={t('sessionFolders.remove', { name })}
                    onClick={() => { void save(extras.filter(d => d !== dir)) }}
                    className="flex size-7 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-pressed hover:text-foreground disabled:pointer-events-none disabled:text-disabled"
                  >
                    <X className="size-4" />
                  </button>
                </li>
              )
            })}
          </ul>
          {!primary && extras.length === 0 && (
            <p className="text-label text-tertiary">{t('sessionFolders.empty')}</p>
          )}
          <DialogFooter className="sm:justify-between">
            <Button variant="secondary" disabled={busy || full} onClick={pickDirectory} data-testid="session-folders-add">
              <FolderPlus className="size-4" aria-hidden="true" />
              {t('sessionFolders.add')}
            </Button>
            <Button variant="primary" onClick={onClose}>{t('common.done')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ServerDirectoryBrowser
        open={picker.showServerBrowser}
        mode={picker.serverBrowserMode}
        onSelect={picker.confirmServerBrowser}
        onCancel={picker.cancelServerBrowser}
        initialPath={primary}
      />
    </>
  )
}
