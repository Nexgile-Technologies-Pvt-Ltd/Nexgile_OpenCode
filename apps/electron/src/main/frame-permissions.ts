/**
 * What a frame inside of the app's windows may ask the system for: nothing. The frames hold creations and previewed
 * pages of strangers. Without a handler Electron says yes to every request: a creation could show notifications in
 * the name of the app, and a click anywhere in a previewed page could start a program with an address of the page's
 * choice, past the look at links that the window takes (window-manager.ts). The app's own pages go on as they were.
 */
import { BrowserWindow, type Session } from 'electron'
import { mainLog } from './logger'
import { openAddress } from './open-outside'

export function limitPermissionsOfFrames(session: Pick<Session, 'setPermissionRequestHandler' | 'setPermissionCheckHandler'>, open: typeof openAddress = openAddress): void {
  session.setPermissionRequestHandler((contents, permission, answer, details) => {
    // A link to another program, or for a mail: it goes the way of every link, with its question
    if (permission === 'openExternal') {
      answer(false)
      const { externalURL } = details as { externalURL?: string }
      if (externalURL) void open(externalURL, { window: contents && BrowserWindow.fromWebContents(contents) }).catch((error: unknown) => mainLog.warn('[url-safety] Blocked a link of a frame:', error instanceof Error ? error.message : String(error)))
      return
    }
    answer(details.isMainFrame)
  })
  session.setPermissionCheckHandler((_contents, _permission, _origin, details) => details.isMainFrame)
}
