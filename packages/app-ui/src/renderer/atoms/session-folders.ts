/**
 * Multi-root sessions (E2-10): the Session Folders dialog, where the user sees the folders a
 * session works in and adds or removes extra folders. The composer's folder menu and the
 * "Add Folder to Session…" action open it; SessionFoldersDialogHost (AppShell) shows it.
 */

import { atom } from 'jotai'

export interface SessionFoldersDialogRequest {
  sessionId: string
  /** Open the folder picker right away ("Add Folder to Session…") */
  pickFolder?: boolean
}

export const sessionFoldersDialogAtom = atom<SessionFoldersDialogRequest | null>(null)

/** Set the session's extra folders on the server (it checks them and keeps the valid ones). */
export async function setSessionAdditionalDirectories(sessionId: string, dirs: string[]): Promise<string[]> {
  const result = await window.electronAPI.sessionCommand(sessionId, { type: 'setAdditionalDirectories', dirs })
  return result?.dirs ?? dirs
}
