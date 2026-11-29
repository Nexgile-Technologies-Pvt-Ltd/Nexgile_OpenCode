/**
 * The desktop's file dialogs in the browser (WEB-02 step 5):
 *
 * - `saveTextFile`: a browser download of the same bytes under the suggested name
 *   (`downloadTextFile`, shared with the artifact page); it answers that name, since a browser
 *   gives no path;
 * - `openFolderDialog`: no folder. The tab cannot pick a folder on the runner: in remote mode the
 *   shared screens open the runner-folder browser instead (`useDirectoryPicker`), so this is
 *   reached only by a screen that forgot to, and answers like a cancelled dialog.
 *
 * Picking files goes through the runner's `file:openDialog`, which asks this tab through
 * `client:openFileDialog` (`client-capabilities.ts`).
 */
import { downloadTextFile } from '@/lib/browser-download'
import type { WebHostMethods } from './types'

export const dialogMethods: WebHostMethods = ({ log }) => ({
  openFolderDialog: async () => {
    log('[web-host] openFolderDialog answered no folder: pick runner folders with the folder browser')
    return null
  },
  saveTextFile: async options => downloadTextFile(options),
})
