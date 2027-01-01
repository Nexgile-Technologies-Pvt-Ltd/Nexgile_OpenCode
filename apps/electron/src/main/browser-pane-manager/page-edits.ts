/**
 * Changes by hand on a page of the desktop's browser (SHW-5): the way into the page for server-core's `browser/page-editor.ts`, which the cloud runner's
 * browser uses too. The scripts run in the picker's isolated world, which the page's own scripts cannot see.
 *
 * Part of BrowserPaneManager. Functions that take `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { PageEditor, PAGE_EDITS_FILE } from '@nexgile/server-core/browser/page-editor'
import type { PageEditCheck } from '@nexgile/shared/protocol'
import type { BrowserPaneManager } from '../browser-pane-manager'
import { mainLog } from '../logger'
import { PICKER_WORLD_ID } from './picker'
import type { BrowserInstance } from './types'

function editorOf(manager: BrowserPaneManager, instance: BrowserInstance): PageEditor {
  const folderOfChat = () => (instance.ownerSessionId ? manager.sessionPathResolver?.(instance.ownerSessionId) ?? null : null)
  return (instance.pageEditor ??= new PageEditor({
    isOpen: () => !instance.pageView.webContents.isDestroyed() && !instance.onInternalPage,
    page: async () => {
      const contents = manager.requireAliveInstance(instance.id).pageView.webContents
      return {
        run: (expression, world) => (world === 'apart' ? contents.executeJavaScriptInIsolatedWorld(PICKER_WORLD_ID, [{ code: expression }]) : contents.executeJavaScript(expression)),
        url: () => contents.getURL(),
        picture: async () => (await manager.capturePageWithRecovery(instance, { mode: 'raw', errorPrefix: 'screenshot', dpr: 1, format: 'png' })).imageBuffer.toString('base64'),
        load: async (url) => { await manager.navigate(instance.id, url) },
      }
    },
    folder: () => manager.projectFolderFor(instance),
    keepIn: folderOfChat,
    onChange: () => manager.emitStateChange(instance),
    warn: message => mainLog.warn(`[browser-pane] ${message} id=${instance.id}`),
  }))
}

/** The changes by hand of a browser. */
export function pageEditor(this: BrowserPaneManager, id: string): PageEditor {
  return editorOf(this, this.requireAliveInstance(id))
}

/** The page was loaded: what was changed by hand is put on it again, also what the chat had before the app was started again. */
export function pageEditsAgain(this: BrowserPaneManager, instance: BrowserInstance): void {
  const folder = instance.ownerSessionId ? this.sessionPathResolver?.(instance.ownerSessionId) : null
  if (!instance.pageEditor && !(folder && existsSync(join(folder, PAGE_EDITS_FILE)))) return
  void editorOf(this, instance).again()
}

export function checkPageEdits(this: BrowserPaneManager, id: string): Promise<PageEditCheck[] | null> {
  return pageEditor.call(this, id).check()
}
