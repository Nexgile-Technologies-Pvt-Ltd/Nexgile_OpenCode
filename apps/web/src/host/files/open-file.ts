/**
 * Opening and showing runner files in the browser (WEB-09 step 4). On the desktop `openFile` opens
 * a file in its own app and `showInFolder` in Finder or Explorer; a browser has neither, so:
 *
 * - `openFile(path)`: a file one read carries is read (`readFileBinary`, after the size check)
 *   and downloaded under its own name as `application/octet-stream`, so it is saved and never
 *   drawn in the app's origin. A larger one goes to WEB-14's download when there is one, else a
 *   notice with its size and the limit. A folder gets a notice with **Copy path** and **Download as .zip**. A read that
 *   fails saves nothing (the download is made only from every byte) and offers **Retry**.
 * - `showInFolder(path)`: a notice with the path, **Copy path** and **Download** (a folder's as above).
 * - The runner's own requests (`client:openPath`, `client:showItemInFolder`: a skill's, spec's or
 *   plugin's "open in editor") come without the person's click, so the tab never downloads for
 *   them by itself: both show the notice, whose **Download** is the person's choice. An agent can
 *   ask for any file of the workspace this way, and nothing lands in the person's downloads unasked.
 *
 * Failures note a breadcrumb with the error code (`area: 'files'`), never a path or a name.
 */
import { personFileName } from '@nexgile/core/utils'
import { i18n } from '@nexgile/shared/i18n'
import { formatAttachmentBytes } from '@nexgile/shared/protocol'
import type { FileStat } from '@nexgile/shared/protocol'
import { fileErrorText } from '@/lib/file-error'
import type { HostLog, WebPage } from '../methods/types'
import { errorCodeOf, HostFileTooLargeError, type FileBreadcrumb, type LimitedReads } from './read-limits'

/** WEB-14's download of a file over the read limit (HTTP through the gateway), when it exists. */
export type LargeFileDownload = (path: string, stat: FileStat) => Promise<void>

export interface FileOpenerDeps {
  page: Pick<WebPage, 'toast' | 'writeClipboardText'>
  log: HostLog
  reads: Pick<LimitedReads, 'check' | 'read' | 'limit' | 'stat'>
  readBinary(path: string): Promise<Uint8Array>
  /** Saves the bytes as a download (`downloadBytes`) */
  download(bytes: Uint8Array, fileName: string): void
  breadcrumb(crumb: FileBreadcrumb): void
  /** WEB-14 sets it; until then a file over the limit cannot be downloaded */
  largeFileDownload?: () => LargeFileDownload | undefined
  /** A folder as one .zip file; undefined while `cloud.folder_download` is off */
  folderDownload?: () => ((path: string) => Promise<void>) | undefined
}

export interface FileOpener {
  openFile(path: string): Promise<void>
  showInFolder(path: string): Promise<void>
  /** The runner asked to open a file (`client:openPath`): the notice, never a download unasked */
  runnerOpenPath(path: string): void
  /** The runner asked to show a file in its folder (`client:showItemInFolder`) */
  runnerShowInFolder(path: string): void
}

/**
 * A path's last part, for Windows and POSIX paths alike (a runner's paths are POSIX). A file sent
 * with a message has the name it was sent with, without the id it is stored under.
 */
export function fileNameOf(path: string): string {
  return personFileName(String(path).replace(/[\\/]+$/, '')) || 'download'
}

export function createFileOpener(deps: FileOpenerDeps): FileOpener {
  const { page, log } = deps

  const copyPath = (path: string) => ({
    label: i18n.t('web.files.copyPath'),
    // The notice stays: after copying the path the person may still want Download
    keepOpen: true,
    onClick: () => {
      page.writeClipboardText(path).catch(error => log('[web-host] Could not copy the path', error))
    },
  })

  const tooLargeNotice = (error: HostFileTooLargeError, path: string) => {
    page.toast({ kind: 'error', message: i18n.t('web.files.tooLargeToDownload', { limit: formatAttachmentBytes(error.limit) }), description: `${path} (${formatAttachmentBytes(error.size)})`, action: copyPath(path) })
  }

  const folderNotice = (path: string) => {
    const downloadFolder = deps.folderDownload?.()
    if (!downloadFolder) {
      page.toast({ message: i18n.t('web.files.folderNotice'), description: path, action: copyPath(path) })
      return
    }
    page.toast({
      message: i18n.t('web.files.folder.here'),
      description: path,
      action: copyPath(path),
      sticky: true,
      secondaryAction: { label: i18n.t('web.files.folder.download'), onClick: () => { void downloadFolder(path) } },
    })
  }

  const download = async (path: string): Promise<void> => {
    let stat: FileStat | null
    try {
      stat = await deps.reads.check(path, 'download')
    } catch (error) {
      if (error instanceof HostFileTooLargeError) {
        const large = deps.largeFileDownload?.()
        if (large) return large(path, { size: error.size, mtimeMs: 0, kind: 'file' })
        tooLargeNotice(error, path)
        return
      }
      deps.breadcrumb({ message: 'file_read_failed', data: { area: 'files', code: errorCodeOf(error) } })
      throw error
    }
    if (stat && stat.kind !== 'file') {
      folderNotice(path)
      return
    }
    let bytes: Uint8Array
    try {
      // `read` maps a file that grew past the limit, and notes the failure
      bytes = await deps.reads.read(path, 'download', () => deps.readBinary(path), stat)
    } catch (error) {
      if (error instanceof HostFileTooLargeError) {
        tooLargeNotice(error, path)
        return
      }
      // Nothing was saved; the person can try again once the connection is back
      failedNotice(path, error)
      return
    }
    deps.download(bytes, fileNameOf(path))
  }

  /** A download that saved nothing: the reason and Retry. */
  const failedNotice = (path: string, error: unknown) => {
    page.toast({
      kind: 'error',
      message: i18n.t('web.files.downloadFailed', { name: fileNameOf(path) }),
      description: fileErrorText(i18n.t, error, path),
      action: { label: i18n.t('web.files.retry'), onClick: () => { void downloadFromNotice(path) } },
      // Retry is for when the connection is back, which can take longer than a toast's few seconds
      sticky: true,
    })
  }

  /**
   * A download a notice's button started (Retry, Download). Nothing else would show its failure
   * (for example a Retry while the connection is still coming back), so it shows the notice again.
   */
  const downloadFromNotice = (path: string): Promise<void> => download(path).catch((error: unknown) => {
    log('[web-host] The download failed', error)
    failedNotice(path, error)
  })

  const pathNotice = (path: string, message: string) => {
    if (!path) {
      page.toast({ message })
      return
    }
    page.toast({
      message,
      description: path,
      action: copyPath(path),
      // The path is there to be read and copied: it stays until the person closes it
      sticky: true,
      secondaryAction: { label: i18n.t('web.files.download'), onClick: () => { void downloadFromNotice(path) } },
    })
  }

  const showInFolder = async (path: string): Promise<void> => {
    // A path the runner refuses still shows (the person can copy it); Download then says why.
    const stat = await deps.reads.stat(path).catch(() => null)
    if (stat && stat.kind !== 'file') {
      folderNotice(path)
      return
    }
    pathNotice(path, i18n.t('web.files.showInFolder'))
  }

  return {
    openFile: download,
    showInFolder,
    runnerOpenPath: path => {
      const shown = typeof path === 'string' ? path : ''
      pathNotice(shown, shown ? i18n.t('web.files.runnerOpen', { name: fileNameOf(shown) }) : i18n.t('web.files.showInFolder'))
    },
    runnerShowInFolder: path => pathNotice(typeof path === 'string' ? path : '', i18n.t('web.files.showInFolder')),
  }
}
