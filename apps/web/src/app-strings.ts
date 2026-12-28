/**
 * The strings the web build keeps out of the shell's locale chunk (WEB-12, `build/locale-split.ts`): the shared app's,
 * the Specs area's and the Studio area's.
 *
 * - `loadAppStrings` adds the app's to i18next, once. The workspace page waits for it before it mounts the shared app.
 * - `loadSpecsStrings` and `loadStudioStrings` add an area's. The route table waits for it with the area's page
 *   (`withSpecsStrings`), and so do the organisation's settings with their pages about documents and automations.
 * - `appStringsOptions` makes a key the shell asks for and does not have load all of them, and shows it once they are
 *   in (`bindI18nStore: 'added'` renders the page again). Such a key is a gap in the split, so it is logged as an
 *   error: the end-to-end tests' console guard fails on it.
 *
 * In the development server the shell has every string, and the others are empty sets.
 */
import type { i18n as I18n, InitOptions } from 'i18next'

/** The strings' own module, replaced in tests. */
export type AppStringsSource = () => Promise<{ default: Record<string, string> }>

const appBuild: AppStringsSource = () => import('virtual:nexgile-locale-en-app')
const specsBuild: AppStringsSource = () => import('virtual:nexgile-locale-en-specs')
const studioBuild: AppStringsSource = () => import('virtual:nexgile-locale-en-studio')

type StringsSet = 'app' | 'specs' | 'studio'
const loading = new Map<StringsSet, Promise<void>>()

/** Adds a set of strings to `i18n` (English, the one locale), once; a failed load is tried again on the next call. */
function load(which: StringsSet, i18n: I18n, source: AppStringsSource): Promise<void> {
  const under = loading.get(which)
  if (under) return under
  const started = source().then(({ default: messages }) => {
    if (Object.keys(messages).length > 0) i18n.addResourceBundle('en', 'translation', messages, true, false)
  }).catch((error: unknown) => {
    loading.delete(which)
    throw error
  })
  loading.set(which, started)
  return started
}

export const loadAppStrings = (i18n: I18n, source: AppStringsSource = appBuild): Promise<void> => load('app', i18n, source)
export const loadSpecsStrings = (i18n: I18n, source: AppStringsSource = specsBuild): Promise<void> => load('specs', i18n, source)
export const loadStudioStrings = (i18n: I18n, source: AppStringsSource = studioBuild): Promise<void> => load('studio', i18n, source)

/**
 * Loads a page of the Specs area together with the area's strings: the area itself, and the pages made of its parts that
 * stand at another address. The build leaves what only such a page names out of the shell's strings, so each one is in
 * `SPECS_BOUNDARIES` too (`build/locale-split.ts`), and a test holds the two together.
 */
export const withSpecsStrings = <Page>(i18n: I18n, page: () => Promise<Page>) => async (): Promise<Page> => (await Promise.all([page(), loadSpecsStrings(i18n)]))[0]

/** Forgets the loads (tests). */
export function resetAppStrings(): void {
  loading.clear()
}

/**
 * The i18next options of the web app: a key missing from the shell's strings loads the others, and the page is drawn
 * again when they arrive.
 */
export function appStringsOptions(getI18n: () => I18n, report: (message: string) => void, app: AppStringsSource = appBuild, specs: AppStringsSource = specsBuild, studio: AppStringsSource = studioBuild): InitOptions {
  const reported = new Set<string>()
  return {
    saveMissing: true,
    missingKeyHandler: (_languages, _namespace, key) => {
      if (reported.has(key)) return
      reported.add(key)
      report(`[i18n] "${key}" is not in the shell's strings: loading the others (build/locale-split.ts)`)
      loadAppStrings(getI18n(), app).catch(() => undefined)
      loadSpecsStrings(getI18n(), specs).catch(() => undefined)
      loadStudioStrings(getI18n(), studio).catch(() => undefined)
    },
    react: { bindI18nStore: 'added' },
  }
}
