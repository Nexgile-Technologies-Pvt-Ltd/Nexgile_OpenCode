/**
 * The desktop app and the program for the terminal on one computer (CLI-1, docs/terminal/README.md): one process at a time writes the
 * chats. When the app opens while the terminal's engine runs, it takes that engine's place, and the open terminals go on as its clients.
 */
import { app, dialog } from 'electron'
import { ServerRunningError, takePlaceOfTerminalEngine } from '@nexgile/server-core/bootstrap'
import { i18n } from '@nexgile/shared/i18n'
import { mainLog } from './logger'

/** How often the app tries again when a terminal's engine starts in the same moment as the app. */
const ATTEMPTS = 20
const NAMES_SHOWN = 5

async function askAboutWorkingChats(names: string[]): Promise<'wait' | 'stop'> {
  // Before the first window: on macOS the app may be behind the terminal
  app.focus({ steal: true })
  const { response } = await dialog.showMessageBox({
    type: 'question',
    title: i18n.t('menu.terminalChats.title', { count: names.length }),
    message: i18n.t('menu.terminalChats.title', { count: names.length }),
    detail: [
      names.slice(0, NAMES_SHOWN).map((name) => `• ${name}`).join('\n') + (names.length > NAMES_SHOWN ? '\n…' : ''),
      i18n.t('menu.terminalChats.detail'),
    ].join('\n\n'),
    buttons: [i18n.t('menu.terminalChats.wait'), i18n.t('menu.terminalChats.stop')],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  return response === 1 ? 'stop' : 'wait'
}

/** Starts the app's own engine once the terminal's made room. */
export async function startInPlaceOfTerminalEngine<T>(start: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    await takePlaceOfTerminalEngine({ ask: askAboutWorkingChats, log: mainLog })
    try {
      return await start()
    } catch (error) {
      // An engine that starts holds the lock some seconds before it says where it answers
      if (!(error instanceof ServerRunningError) || attempt >= ATTEMPTS) throw error
      await new Promise((resolve) => { setTimeout(resolve, 500) })
    }
  }
}
