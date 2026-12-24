/**
 * Browse… on the card of a page's file field (`BrowserPageCard`).
 *
 * On the desktop the browser runs on the person's computer, and the main process shows the system's file dialog. In the
 * web app it runs on the workspace's machine, which has no dialog to show and holds none of the person's files: their
 * own browser's chooser opens, what they choose is copied to the workspace, and the page gets that copy.
 */
import type { BrowserFileChooserCard, BrowserPageCardAnswer } from '../../../shared/types'
import type { ElectronAPI } from '../../../shared/types'

type Answered = { ok: boolean; result?: string } | void

export interface BrowseOptions {
  /** The browser runs on the person's own computer (`hostShowsSavedFiles`) */
  ownComputer: boolean
  projectFolder?: string
  pickFiles: ElectronAPI['openFileDialog']
  onAnswer: (answer: BrowserPageCardAnswer) => Promise<Answered> | Answered
}

/** Nothing is answered when the person closes the chooser without a file: the page still asks. */
export async function browseForPage(card: Pick<BrowserFileChooserCard, 'id' | 'multiple' | 'accept'>, options: BrowseOptions): Promise<Answered> {
  if (options.ownComputer) {
    return await options.onAnswer({ type: 'file', id: card.id, action: 'browse', ...(options.projectFolder ? { defaultPath: options.projectFolder } : {}) })
  }
  const paths = await options.pickFiles({ multiple: card.multiple, accept: card.accept })
  if (paths.length > 0) return await options.onAnswer({ type: 'file', id: card.id, action: 'files', paths })
}
