/**
 * `openFile` and `showInFolder` in the browser (WEB-09 step 4): a download of the runner file, and
 * a notice with its path, Copy path and Download (`files/open-file.ts`). They are answered here, in
 * the call stack of the person's click, never sent to the runner (which would ask this tab back
 * through `client:openPath` and lose the click).
 */
import type { FileOpener } from '../files/open-file'
import type { WebHostMethods } from './types'

export const fileMethods = (opener: FileOpener): WebHostMethods => () => ({
  openFile: (path: string) => opener.openFile(path),
  showInFolder: (path: string) => opener.showInFolder(path),
})
