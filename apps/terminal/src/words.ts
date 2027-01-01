/**
 * The words that the program shares with the app (steps, approvals, modes) come from the app's own texts, so that both say the same. All of
 * them are 6 MB: a macro takes the few beginnings that are used here into the program when it is built.
 */
import i18n from 'i18next'
import { textsOf } from './words.macro' with { type: 'macro' }

const TEXTS = textsOf(['turnCard.', 'chat.permission', 'chat.alwaysAsk', 'chat.computerUse', 'chat.hidden.ask.', 'chat.processing.', 'supervised.', 'mode.', 'thinking.', 'slash.', 'editorCommands.', 'plan.approved', 'chat.authCard.title', 'specs.tasks.', 'specs.prompt.', 'specs.designLevel.', 'specs.createFailed', 'settings.memory.types.', 'settings.bringSetup.', 'dataAnswer.', 'companyMap.ask.'])

let isReady = false

/** One of the app's sentences. */
export const t = (key: string, options: Record<string, unknown> = {}): string => useAppWords().t(key, options)

export function useAppWords(): typeof i18n {
  if (!isReady) {
    void i18n.init({ lng: 'en', fallbackLng: 'en', keySeparator: false, nsSeparator: false, initAsync: false, interpolation: { escapeValue: false }, resources: { en: { translation: TEXTS as unknown as Record<string, string> } } })
    isReady = true
  }
  return i18n
}
