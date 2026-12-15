/**
 * The strings the web build keeps out of the shell's locale chunk (WEB-12, `build/locale-split.ts`): the shared app's.
 *
 * - `loadAppStrings` adds them to i18next, once. The workspace page waits for it before it mounts the shared app.
 * - `appStringsOptions` makes a key the shell asks for and does not have load them too, and shows it once they are
 *   in (`bindI18nStore: 'added'` renders the page again). Such a key is a gap in the split, so it is logged as an
 *   error: the end-to-end tests' console guard fails on it.
 *
 * In the development server the shell has every string, and the app's are an empty set.
 */
import type { i18n as I18n, InitOptions } from 'i18next'

/** The strings' own module, replaced in tests. */
export type AppStringsSource = () => Promise<{ default: Record<string, string> }>

const fromBuild: AppStringsSource = () => import('virtual:nexgile-locale-en-app')

let loading: Promise<void> | undefined

/** Adds the app's strings to `i18n` (English, the one locale), once; a failed load is tried again on the next call. */
export function loadAppStrings(i18n: I18n, source: AppStringsSource = fromBuild): Promise<void> {
  loading ??= source().then(({ default: messages }) => {
    if (Object.keys(messages).length > 0) i18n.addResourceBundle('en', 'translation', messages, true, false)
  }).catch((error: unknown) => {
    loading = undefined
    throw error
  })
  return loading
}

/** Forgets a load (tests). */
export function resetAppStrings(): void {
  loading = undefined
}

/**
 * The i18next options of the web app: a key missing from the shell's strings loads the app's, and the page is drawn
 * again when they arrive.
 */
export function appStringsOptions(getI18n: () => I18n, report: (message: string) => void, source: AppStringsSource = fromBuild): InitOptions {
  const reported = new Set<string>()
  return {
    saveMissing: true,
    missingKeyHandler: (_languages, _namespace, key) => {
      if (reported.has(key)) return
      reported.add(key)
      report(`[i18n] "${key}" is not in the shell's strings: loading the app's (build/locale-split.ts)`)
      loadAppStrings(getI18n(), source).catch(() => undefined)
    },
    react: { bindI18nStore: 'added' },
  }
}
