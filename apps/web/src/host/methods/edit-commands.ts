/**
 * The Edit menu's commands in a browser (WEB-02): undo, redo, cut, copy and select all run as
 * `document.execCommand` on the focused element, as the desktop's menu does on the focused web
 * contents. Paste reads the clipboard (`navigator.clipboard.readText`, which a browser may ask the
 * person about or refuse) and inserts the text into the focused field; when the browser says no,
 * a toast asks for Ctrl+V or Cmd+V, which always works.
 */
import { i18n } from '@nexgile/shared/i18n'
import type { WebHostMethods } from './types'

export const editCommandMethods: WebHostMethods = ({ page }) => ({
  menuUndo: async () => {
    page.execCommand('undo')
  },
  menuRedo: async () => {
    page.execCommand('redo')
  },
  menuCut: async () => {
    page.execCommand('cut')
  },
  menuCopy: async () => {
    page.execCommand('copy')
  },
  menuSelectAll: async () => {
    page.execCommand('selectAll')
  },
  menuPaste: async () => {
    let text: string
    try {
      text = await page.readClipboardText()
    } catch {
      page.toast({ message: i18n.t('web.host.pasteWithKeys') })
      return
    }
    if (text && !page.execCommand('insertText', text)) page.toast({ message: i18n.t('web.host.pasteWithKeys') })
  },
})
