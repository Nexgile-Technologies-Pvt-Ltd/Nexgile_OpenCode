/**
 * The desktop's file dialogs in the browser (WEB-02 step 5):
 *
 * - `saveTextFile`: a browser download of the same bytes under the suggested name
 *   (`downloadTextFile`, shared with the artifact page); it answers that name, since a browser
 *   gives no path;
 * - `openFolderDialog`: the tab has no dialog for a folder on the runner, so the page shows its own
 *   (`FolderDialogHost` of app-ui registers it with `setFolderDialogHandler`) and this answers the
 *   folder that was picked. Before the page is there, it answers like a cancelled dialog.
 *
 * Picking files (`openFileDialog`) is `client-capabilities.ts`'s, beside the runner's own
 * `client:openFileDialog`.
 */
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { downloadTextFile } from '@/lib/browser-download'
import type { WebHostMethods } from './types'

type FolderDialogHandler = Parameters<NonNullable<ElectronAPI['setFolderDialogHandler']>>[0]

export function dialogMethods(): WebHostMethods {
  let folderDialog: FolderDialogHandler = null
  return ({ log }) => ({
    setFolderDialogHandler: next => {
      folderDialog = next
    },
    openFolderDialog: async () => {
      if (folderDialog) return folderDialog()
      log('[web-host] openFolderDialog answered no folder: the page has no folder dialog yet')
      return null
    },
    saveTextFile: async options => downloadTextFile(options),
  })
}
