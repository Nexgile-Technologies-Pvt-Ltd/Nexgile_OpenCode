/**
 * The strings the web build keeps out of the shell's locale chunk (WEB-12, `build/locale-split.ts`): the shared app's,
 * the Specs area's, the Studio area's, those of Cowork's pages that open late (Security, the wikis) and those of the settings and the account.
 *
 * - `loadAppStrings` adds the app's to i18next, once. The workspace page waits for it before it mounts the shared app.
 * - `loadSpecsStrings`, `loadStudioStrings`, `loadCoworkStrings` and `loadSettingsStrings` add an area's. The route table waits for it with the area's page
 *   (`withSpecsStrings`), and so do the organisation's settings with their pages about documents and automations.
 * - `appStringsOptions` makes a key the shell asks for and does not have load all of them, and shows it once they are
 *   in (`bindI18nStore: 'added'` renders the page again). Such a key is a gap in the split, so it is logged as an
 *   error: the end-to-end tests' console guard fails on it.
 * - Without such a key the sets come in silence. i18next's `added` gives every component a new `t`, and what is read in an
 *   effect that names `t` was read again: a list of settings came back as it was saved, and what somebody had typed in it
 *   was gone, because the app's strings are fetched ahead of time while the person already writes.
 *
 * In the development server the shell has every string, and the others are empty sets.
 */
import type { i18n as I18n, InitOptions } from 'i18next'

/** The strings' own module, replaced in tests. */
export type AppStringsSource = () => Promise<{ default: Record<string, string> }>

const appBuild: AppStringsSource = () => import('virtual:nexgile-locale-en-app')
const specsBuild: AppStringsSource = () => import('virtual:nexgile-locale-en-specs')
const studioBuild: AppStringsSource = () => import('virtual:nexgile-locale-en-studio')
const coworkBuild: AppStringsSource = () => import('virtual:nexgile-locale-en-cowork')
const settingsBuild: AppStringsSource = () => import('virtual:nexgile-locale-en-settings')

type StringsSet = 'app' | 'specs' | 'studio' | 'cowork' | 'settings'
const loading = new Map<StringsSet, Promise<void>>()
/** A key was asked for that was not there yet: the page shows the key itself, and is drawn again when strings come. */
let hasGap = false

/** Adds a set of strings to `i18n` (English, the one locale), once; a failed load is tried again on the next call. */
function load(which: StringsSet, i18n: I18n, source: AppStringsSource): Promise<void> {
  const under = loading.get(which)
  if (under) return under
  const started = source().then(({ default: messages }) => {
    // `skipCopy`: nobody else holds the messages. The copy went through JSON, 2 MB for the Specs area, while the page waited
    if (Object.keys(messages).length > 0) i18n.addResourceBundle('en', 'translation', messages, true, false, { silent: !hasGap, skipCopy: true })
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
export const loadCoworkStrings = (i18n: I18n, source: AppStringsSource = coworkBuild): Promise<void> => load('cowork', i18n, source)
export const loadSettingsStrings = (i18n: I18n, source: AppStringsSource = settingsBuild): Promise<void> => load('settings', i18n, source)

/**
 * Loads a page of the Specs area together with the area's strings: the area itself, and the pages made of its parts that
 * stand at another address. The build leaves what only such a page names out of the shell's strings, so each one is in
 * `SPECS_BOUNDARIES` too (`build/locale-split.ts`), and a test holds the two together.
 */
export const withSpecsStrings = <Page>(i18n: I18n, page: () => Promise<Page>) => async (): Promise<Page> => (await Promise.all([page(), loadSpecsStrings(i18n)]))[0]
/** The same for a page of Studio that stands at another address (`STUDIO_BOUNDARIES`). */
export const withStudioStrings = <Page>(i18n: I18n, page: () => Promise<Page>) => async (): Promise<Page> => (await Promise.all([page(), loadStudioStrings(i18n)]))[0]
/** The same for the pages of Cowork that not everybody opens (`COWORK_BOUNDARIES`): they share one set. */
export const withCoworkStrings = <Page>(i18n: I18n, page: () => Promise<Page>) => async (): Promise<Page> => (await Promise.all([page(), loadCoworkStrings(i18n)]))[0]
/** The same for the settings of an organisation, with every page in them, and for the account (`SETTINGS_BOUNDARIES`). */
export const withSettingsStrings = <Page>(i18n: I18n, page: () => Promise<Page>) => async (): Promise<Page> => (await Promise.all([page(), loadSettingsStrings(i18n)]))[0]

/** Forgets the loads (tests). */
export function resetAppStrings(): void {
  loading.clear()
  hasGap = false
}

/**
 * The i18next options of the web app: a key missing from the shell's strings loads the others, and the page is drawn
 * again when they arrive.
 */
export function appStringsOptions(getI18n: () => I18n, report: (message: string) => void, app: AppStringsSource = appBuild, specs: AppStringsSource = specsBuild, studio: AppStringsSource = studioBuild, cowork: AppStringsSource = coworkBuild, settings: AppStringsSource = settingsBuild): InitOptions {
  const reported = new Set<string>()
  return {
    saveMissing: true,
    missingKeyHandler: (_languages, _namespace, key) => {
      if (reported.has(key)) return
      reported.add(key)
      hasGap = true
      report(`[i18n] "${key}" is not in the shell's strings: loading the others (build/locale-split.ts)`)
      loadAppStrings(getI18n(), app).catch(() => undefined)
      loadSpecsStrings(getI18n(), specs).catch(() => undefined)
      loadStudioStrings(getI18n(), studio).catch(() => undefined)
      loadCoworkStrings(getI18n(), cowork).catch(() => undefined)
      loadSettingsStrings(getI18n(), settings).catch(() => undefined)
    },
    react: { bindI18nStore: 'added' },
  }
}
