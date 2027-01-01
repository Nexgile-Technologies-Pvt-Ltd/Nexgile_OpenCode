/**
 * What leaves the app for the rest of the computer: an address that another program opens, and a file that the
 * system's default program opens. Both can come from a stranger: a link in an answer, in a page that is previewed or
 * in the sign-in of a source, a file of a repository that somebody cloned. A page of the web and a document open at
 * once. For the address of another program, and for a file that is a program itself, the person is asked here, in
 * the system's own window, which no page of the app can answer.
 */
import { realpathSync } from 'node:fs'
import { basename } from 'node:path'
import { dialog, shell, type BrowserWindow, type MessageBoxOptions } from 'electron'
import { i18n } from '@nexgile/shared/i18n'
import { opensAsAProgram } from '@nexgile/shared/utils/program-files'
import { asksBeforeOpening, classifyExternalUrl, formatBlockedUrlError } from '@nexgile/shared/utils/url-safety'

const SHOWN = 300
/** As a person can read it: no signs that turn the writing around, hide something or begin a line, and not longer than a window. */
const readable = (text: string): string => {
  const plain = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '\uFFFD')
  return plain.length > SHOWN ? `${plain.slice(0, SHOWN)}…` : plain
}

export interface AskOutside {
  (options: MessageBoxOptions, window?: BrowserWindow | null): Promise<{ response: number; checkboxChecked: boolean }>
}
const askInWindow: AskOutside = (options, window) => (window && !window.isDestroyed() ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options))

/** The kinds of addresses that open without a question until the app is closed. */
const openedFromNowOn = new Set<string>()
/** For tests. */
export const forgetOpenedFromNowOn = (): void => openedFromNowOn.clear()

/** Opens an address, after a question where another program gets it. Rejects one that is never opened. False: the person said no. */
export async function openAddress(url: string, { window, ask = askInWindow, open = (address) => shell.openExternal(address) }: { window?: BrowserWindow | null; ask?: AskOutside; open?: (url: string) => Promise<void> } = {}): Promise<boolean> {
  const classification = classifyExternalUrl(url)
  if (classification.kind === 'dangerous') throw new Error(formatBlockedUrlError(classification))
  const scheme = asksBeforeOpening(url)
  if (scheme !== null && !openedFromNowOn.has(scheme)) {
    const { response, checkboxChecked } = await ask({
      type: 'question',
      title: i18n.t('openOutside.address.title'),
      message: i18n.t('openOutside.address.title'),
      detail: i18n.t('openOutside.address.detail', { scheme, address: readable(url.trim()) }),
      buttons: [i18n.t('openOutside.address.open'), i18n.t('common.cancel')],
      checkboxLabel: i18n.t('openOutside.address.always', { scheme }),
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    }, window)
    if (response !== 0) return false
    if (checkboxChecked) openedFromNowOn.add(scheme)
  }
  await open(url)
  return true
}

/** Opens a file or folder with the system's default program, after a question where that starts a program. Answers an error text, or '' (Electron's `shell.openPath`). */
export async function openFileOutside(path: string, { window, ask = askInWindow, sh = shell }: { window?: BrowserWindow | null; ask?: AskOutside; sh?: Pick<typeof shell, 'openPath' | 'showItemInFolder'> } = {}): Promise<string> {
  let real = path
  try {
    real = realpathSync(path)
  } catch {
    // The system says what is wrong with it
  }
  if (opensAsAProgram(path) || opensAsAProgram(real)) {
    const { response } = await ask({
      type: 'warning',
      title: i18n.t('openOutside.program.title', { name: readable(basename(real)) }),
      message: i18n.t('openOutside.program.title', { name: readable(basename(real)) }),
      detail: i18n.t('openOutside.program.detail', { path: readable(real) }),
      buttons: [i18n.t('openOutside.program.show'), i18n.t('openOutside.program.open'), i18n.t('common.cancel')],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    }, window)
    if (response === 0) sh.showItemInFolder(real)
    if (response !== 1) return ''
  }
  // What was asked about, and not where a link leads meanwhile
  return sh.openPath(real)
}
