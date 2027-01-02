/**
 * The web build's English strings in seven chunks (WEB-12, the 160 KB locale budget).
 *
 * `en.json` holds the words of the desktop app, the shared app and the web shell, 274 KB gzipped on 19 Dec 2026
 * and 452 KB on 23 Dec, 250 KB of them the Specs pages' `specs.*`. The web shell, which every page loads first, shows few
 * of them. So the build splits the file in seven:
 *
 * - `locale-en-<hash>.js`, loaded at start (FND-08's chunk, a modulepreload of the entry): every key a module of the
 *   shell names. The shell is everything the entry reaches, by static or lazy imports, before the Specs area
 *   (`SPECS_BOUNDARIES`), the Studio area (`STUDIO_BOUNDARIES`), the late pages of Cowork
 *   (`COWORK_BOUNDARIES`), the company map (`MAP_BOUNDARIES`), the settings and the account (`SETTINGS_BOUNDARIES`) and the shared app's mount modules (`APP_BOUNDARIES`). A key is named when a string in the module's code equals it, or starts it in a
 *   template or a concatenation (`web.titles.settings.${page}`, `'model.' + id`): then every key under that prefix
 *   goes in. A named key takes its plural forms and its other wordings (`<key>_personalSpace`, ADR 0014) with it:
 *   the code never names those, and i18next falls back to the key without asking for a chunk, so a wording left
 *   in the other chunk would silently not be shown.
 * - `locale-en-specs-<hash>.js`: every other key a module of the Specs area names. The area's page and these strings load
 *   together (`shell/routes.tsx`, `loadSpecsStrings` of `src/app-strings.ts`).
 * - `locale-en-studio-<hash>.js`: the same for the Studio area (STU-1, `loadStudioStrings`).
 * - `locale-en-cowork-<hash>.js`: the same for the pages of Cowork that not everybody opens: Security (SCN-1), the wikis of repositories (WIS-3), chat programs (DOR-4), the card that shares an app (SHW-2), the question of a chat that goes on at the person's computer (CLI-6), the panel that shares a chat (SHW-4), the panel of the editor (SHW-6) a person's own sign-in at a source (CTL-7) and the tour of Cowork (LST-6; `withCoworkStrings`).
 * - `locale-en-map-<hash>.js`: the same for the company map (GRF-1, `withMapStrings`).
 * - `locale-en-settings-<hash>.js`: the same for the settings of an organisation and the account, a quarter of the shell's strings
 *   on 31 Dec 2026 (`withSettingsStrings`).
 * - `locale-en-app-<hash>.js`: every other key, and those of the areas that the shared app may show too: all but the
 *   `specs.*`, `studio.*` and `web.*` that none of its modules names. The workspace page loads it before it mounts the shared app
 *   (`src/app-strings.ts`), and a key the shell asks for that is not in its chunk loads both (`appStringsOptions`).
 *
 * The other languages (EVR-5) are split the same way into chunks of their own (`languages.ts`).
 *
 * In the development server the file is not split: the shell gets all of `en.json` and the others are empty.
 * `en.json` stays the one source, so the i18n lints are unchanged.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { Plugin } from 'vite'
import type { TranslatedLanguage } from '@nexgile/shared/i18n/app-languages'
import { DYNAMIC_KEYS } from '@nexgile/shared/i18n/prefixes'
import { keysNamed } from '../../../scripts/build/keys-in-code'
import { languageChunk, languageModule, languagesCode, languagesState, LANGUAGES_STATE_ID, LANGUAGES_STATE_IMPORT, LANGUAGES_STATE_TOKEN, languageToken, LANGUAGE_PARTS, LANGUAGES_IMPORT, partOf, partOfModule, readTexts } from './languages'

/** What `src/app-strings.ts` imports: the strings the shell's chunk leaves out. */
export const APP_STRINGS_IMPORT = 'virtual:nexgile-locale-en-app'
export const SPECS_STRINGS_IMPORT = 'virtual:nexgile-locale-en-specs'
export const STUDIO_STRINGS_IMPORT = 'virtual:nexgile-locale-en-studio'
export const COWORK_STRINGS_IMPORT = 'virtual:nexgile-locale-en-cowork'
export const MAP_STRINGS_IMPORT = 'virtual:nexgile-locale-en-map'
export const SETTINGS_STRINGS_IMPORT = 'virtual:nexgile-locale-en-settings'

const SHELL_ID = '\0nexgile-locale:en'
const APP_ID = '\0nexgile-locale:en-app'
const SPECS_ID = '\0nexgile-locale:en-specs'
const STUDIO_ID = '\0nexgile-locale:en-studio'
const COWORK_ID = '\0nexgile-locale:en-cowork'
const MAP_ID = '\0nexgile-locale:en-map'
const SETTINGS_ID = '\0nexgile-locale:en-settings'
/** The part of the strings each module stands for, by the placeholder its chunk is built with. */
const PARTS = { [SHELL_ID]: 'shell', [SPECS_ID]: 'specs', [STUDIO_ID]: 'studio', [COWORK_ID]: 'cowork', [MAP_ID]: 'map', [SETTINGS_ID]: 'settings', [APP_ID]: 'app' } as const
type Part = (typeof PARTS)[keyof typeof PARTS]
const tokenOf = (part: Part) => `__NEXGILE_LOCALE_EN_${part.toUpperCase()}__`

/** The shared app's mount modules: what the workspace page and a creation's tab import to show the app. */
export const APP_BOUNDARIES: readonly string[] = [
  '/packages/app-ui/src/renderer/mount.tsx',
  '/packages/app-ui/src/renderer/artifact-web-mount.tsx',
]

/**
 * The Specs area, the pages of a guest, who sees documents with its parts, and the other pages made of them: whoever
 * loads one loads the area's strings with it (`withSpecsStrings` of `src/app-strings.ts`). A page that is not here has
 * its strings in the file that every page loads first.
 */
export const SPECS_BOUNDARIES: readonly string[] = [
  '/apps/web/src/specs/routes.tsx',
  '/apps/web/src/specs/page-code.ts',
  '/apps/web/src/guest/GuestPages.tsx',
  '/apps/web/src/specs/items/run/RunLinkPage.tsx',
  '/apps/web/src/specs/question-sets/MemberAnswerPage.tsx',
  '/apps/web/src/specs/connection-tries/TriesPage.tsx',
  '/apps/web/src/specs/knowledge/OrgKnowledgePage.tsx',
  '/apps/web/src/specs/automations/OrgAutomationsPage.tsx',
  '/apps/web/src/settings/pages/ConnectionsPage.tsx',
  '/apps/web/src/settings/pages/UnreadFilesPage.tsx',
  '/apps/web/src/dev/PiecesPage.tsx',
]
/** The Studio area (STU-1), the page of a project, which comes with it, and its pages among the settings of an organisation, loaded the same way (`withStudioStrings`). */
export const STUDIO_BOUNDARIES: readonly string[] = [
  '/apps/web/src/studio/routes.tsx',
  '/apps/web/src/studio/project/ProjectPage.tsx',
  '/apps/web/src/studio/parts/PartsPage.tsx',
  '/apps/web/src/studio/mail-designs/DesignsPage.tsx',
]
/** The pages of Cowork that not everybody opens, with everything they open, loaded the same way (`withCoworkStrings`): Security (SCN-1), the alerts and incidents (AUT-6), the searches (SCN-2) with the checks of public code (SCN-7), the attack tests (SCN-6), and the wikis (WIS-3) of repositories, their pull requests (PRQ-4), the list of all work (CLI-8), a talk with the agent (EVR-4), the databases that a chat can ask (WIS-4) and the answers that people keep (WIS-5), the card that shares an app (SHW-2) and a person's own sign-in at a source (CTL-7). */
export const COWORK_BOUNDARIES: readonly string[] = ['/apps/web/src/cloud/security/SecurityPage.tsx', '/apps/web/src/cloud/searches/SearchesPage.tsx', '/apps/web/src/cloud/attack-tests/AttackTestsPage.tsx', '/apps/web/src/cloud/incidents/IncidentsPage.tsx', '/apps/web/src/cloud/wiki/WikiPage.tsx', '/apps/web/src/cloud/data/AnswersPage.tsx', '/apps/web/src/cloud/chat-programs/ConnectChatPage.tsx', '/apps/web/src/cloud/all-work/AllWorkPage.tsx', '/apps/web/src/talk/TalkPage.tsx', '/apps/web/src/cloud/pull-requests/PullRequestsPage.tsx', '/apps/web/src/cloud/computers/ComputersPage.tsx', '/apps/web/src/cloud/published/PublishedPagesPage.tsx', '/apps/web/src/cloud/published/PublishedCreationPage.tsx', '/apps/web/src/cloud/shared/SharedChatsPage.tsx', '/apps/web/src/cloud/data/DataPage.tsx', '/apps/web/src/cloud/chat-programs/ChatProgramsPage.tsx', '/apps/web/src/cloud/data/DataPanel.tsx', '/apps/web/src/cloud/data/AnswerActions.tsx', '/apps/web/src/cloud/data/KeptPage.tsx', '/apps/web/src/cloud/previews/ShareCard.tsx', '/apps/web/src/cloud/chat-moves/ToComputerQuestion.tsx', '/apps/web/src/cloud/web-editor/EditorPane.tsx', '/apps/web/src/cloud/source-sign-ins/CardSignIn.tsx', '/apps/web/src/cloud/source-sign-ins/OfSource.tsx', '/apps/web/src/cloud/shared/SharePanel.tsx', '/apps/web/src/cloud/shared/ReadingAlong.tsx', '/apps/web/src/cloud/computers/SourceRows.tsx', '/apps/web/src/cloud/tunnels/OnYourComputer.tsx', '/apps/web/src/cloud/tours/CoworkTours.tsx', '/apps/web/src/cloud/tours/NewInCowork.tsx', '/apps/web/src/cloud/tasks/AddressPart.tsx', '/apps/web/src/cloud/tasks/check/CheckPart.tsx', '/apps/web/src/cloud/tasks/CameInPart.tsx', '/apps/web/src/cloud/tasks/triggers/WhenPart.tsx']
/** The company map (#2424): its page, and what other pages open of it, with everything they open (`withMapStrings`). Its texts begin with `companyMap.`. */
export const MAP_BOUNDARIES: readonly string[] = [
  '/apps/web/src/company-map/MapPage.tsx',
  // asked for with the page of the map, and not after it
  '/apps/web/src/company-map/EntriesPage.tsx',
  '/apps/web/src/company-map/open-entry.ts',
  '/apps/web/src/dev/MapPage.tsx',
  '/apps/web/src/company-map/ask/AskedInChat.tsx',
  '/apps/web/src/company-map/chat/FromTheMap.tsx',
  '/apps/web/src/company-map/ask/AskedOnComputer.tsx',
  '/apps/web/src/company-map/versions/WorkedOutWith.tsx',
  '/apps/web/src/company-map/notes/BesideText.tsx',
  '/apps/web/src/company-map/wrong/ThisIsWrong.tsx',
]
/**
 * The settings of an organisation and the account, which the route table loads with their strings (`withSettingsStrings`). The pages of
 * the settings are here too: the shell's links to them come from the list that also loads them (`settings/pages/index.ts`), so they would
 * count as pages of the shell. One that is made of the Specs area's parts or of Studio's is a boundary of that area.
 */
export const SETTINGS_BOUNDARIES: readonly string[] = [
  '/apps/web/src/settings/OrgSettingsPage.tsx',
  '/apps/web/src/account/AccountLayout.tsx',
  '/apps/web/src/settings/pages/SetupPage.tsx',
  '/apps/web/src/settings/pages/EnvironmentsPage.tsx',
  '/apps/web/src/settings/pages/GeneralPage.tsx',
  '/apps/web/src/settings/pages/LanguagesPage.tsx',
  '/apps/web/src/privacy/OrgDataPage.tsx',
  '/apps/web/src/settings/pages/MembersPage.tsx',
  '/apps/web/src/settings/pages/GuestsPage.tsx',
  '/apps/web/src/groups/GroupsPage.tsx',
  '/apps/web/src/roles/RolesPage.tsx',
  '/apps/web/src/settings/pages/WorkspacesPage.tsx',
  '/apps/web/src/settings/pages/MachinesPage.tsx',
  '/apps/web/src/settings/pages/automatic-review/ReviewPage.tsx',
  '/apps/web/src/settings/pages/GitPage.tsx',
  '/apps/web/src/settings/pages/SecretsPage.tsx',
  '/apps/web/src/settings/pages/CloudSignInPage.tsx',
  '/apps/web/src/settings/AiSettingsOrgPage.tsx',
  '/apps/web/src/settings/pages/NetworkAccessPage.tsx',
  '/apps/web/src/settings/pages/ApiTokensPage.tsx',
  '/apps/web/src/settings/pages/UsagePage.tsx',
  '/apps/web/src/settings/pages/BenefitPage.tsx',
  '/apps/web/src/settings/pages/BillingPage.tsx',
  '/apps/web/src/settings/pages/BrowserSignInsPage.tsx',
  '/apps/web/src/settings/pages/AuditPage.tsx',
  '/apps/web/src/settings/pages/SsoPage.tsx',
  '/apps/web/src/settings/pages/ActivityPage.tsx',
  '/apps/web/src/settings/pages/PreviewsPage.tsx',
  '/apps/web/src/settings/pages/PublishedPagesPage.tsx',
  '/apps/web/src/settings/pages/OwnComputersPage.tsx',
  '/apps/web/src/settings/pages/SshAccessPage.tsx',
  '/apps/web/src/settings/pages/SharedChatsPage.tsx',
  '/apps/web/src/settings/pages/SignInDataPage.tsx',
  '/apps/web/src/rule-sets/RuleSetsPage.tsx',
  '/apps/web/src/rule-sets/WorkspaceRules.tsx',
  '/apps/web/src/settings/pages/MessageRulesPage.tsx',
  '/apps/web/src/settings/pages/PluginsPage.tsx',
  // what of a page is kept in code (CLI-10), which also stands on pages of Cowork and Specs, and the question before somebody changes it
  '/apps/web/src/settings/kept-in-code/KeptCard.tsx',
  '/apps/web/src/settings/kept-in-code/KeptQuestionDialog.tsx',
]
/**
 * Lists that the whole app loads with the client and whose texts only areas show: they come with each area that reaches the list, and not at the
 * start. What a token may do is read where one is made.
 */
export const LISTS_OF_AREAS: readonly string[] = ['/packages/platform-client/src/schemas/api-tokens.ts']
/** The keys of the web app: where an area names one, the app's chunk leaves it out unless a module of the app names it too. */
const AREA_PREFIXES = ['companyMap.', 'specs.', 'studio.', 'web.']

const normalise = (id: string) => id.replace(/^\0/, '').replace(/[?#].*$/, '').replace(/\\/g, '/')

/** The chunk of a module of this split (`locale-en`, `locale-en-specs`, `locale-en-studio`, `locale-en-cowork`, `locale-en-map`, `locale-en-settings`, `locale-en-app`), for `manualChunks`; `undefined` for any other. */
export function localeSplitChunk(id: string): string | undefined {
  if (id === SHELL_ID) return 'locale-en'
  if (id === SPECS_ID) return 'locale-en-specs'
  if (id === STUDIO_ID) return 'locale-en-studio'
  if (id === COWORK_ID) return 'locale-en-cowork'
  if (id === MAP_ID) return 'locale-en-map'
  if (id === SETTINGS_ID) return 'locale-en-settings'
  if (id === APP_ID) return 'locale-en-app'
  return languageChunk(id)
}

export interface GraphModule {
  importedIds: readonly string[]
  dynamicallyImportedIds: readonly string[]
}

/**
 * The shell's modules: those the entries reach by static or lazy imports without going through a boundary module.
 * The boundaries themselves, and what only they reach, are the app's.
 */
export function shellModules(graph: ReadonlyMap<string, GraphModule>, entries: Iterable<string>, boundaries: readonly string[] = [...SPECS_BOUNDARIES, ...STUDIO_BOUNDARIES, ...COWORK_BOUNDARIES, ...MAP_BOUNDARIES, ...SETTINGS_BOUNDARIES, ...APP_BOUNDARIES]): Set<string> {
  const isBoundary = (id: string) => boundaries.some(boundary => normalise(id).endsWith(boundary))
  const seen = new Set<string>()
  const stack = [...entries]
  while (stack.length > 0) {
    const id = stack.pop()!
    if (seen.has(id) || isBoundary(id)) continue
    seen.add(id)
    const module = graph.get(id)
    if (module) stack.push(...module.importedIds, ...module.dynamicallyImportedIds)
  }
  return seen
}

/**
 * Splits `messages`, each part in the file's order: the keys the shell's code names (`shell`), the others the Specs
 * area's names (`specs`), the Studio area's (`studio`), that of the late pages of Cowork (`cowork`), the company map's (`map`) and those of the settings and the account
 * (`settings`), and what the shared app may ask for (`app`): every key that is not the shell's, without the `companyMap.*`, `specs.*`, `studio.*` and
 * `web.*` of an area that no module of the app names. A key that two of them name is in both.
 */
export function splitMessages(messages: Readonly<Record<string, string>>, shellCode: Iterable<string>, specsCode: Iterable<string> = [], appCode: Iterable<string> = [], studioCode: Iterable<string> = [], coworkCode: Iterable<string> = [], settingsCode: Iterable<string> = [], mapCode: Iterable<string> = []): Record<Part, Record<string, string>> {
  const named = keysNamed(messages)
  const inShell = named(shellCode)
  const inSpecs = named(specsCode)
  const inStudio = named(studioCode)
  const inCowork = named(coworkCode)
  const inSettings = named(settingsCode)
  const inMap = named(mapCode)
  const inApp = named(appCode)
  const parts: Record<Part, Record<string, string>> = { shell: {}, specs: {}, studio: {}, cowork: {}, map: {}, settings: {}, app: {} }
  for (const [key, message] of Object.entries(messages)) {
    if (inShell(key)) {
      parts.shell[key] = message
      continue
    }
    const specs = inSpecs(key)
    const studio = inStudio(key)
    // the key of a text that is data is made of the text, so no code names it: it says itself where it is shown (`BUILT_IN_AREAS`)
    const cowork = inCowork(key) || key.startsWith('builtIn.cowork.')
    const settings = inSettings(key) || key.startsWith('builtIn.settings.')
    const map = inMap(key)
    if (specs) parts.specs[key] = message
    if (studio) parts.studio[key] = message
    if (cowork) parts.cowork[key] = message
    if (settings) parts.settings[key] = message
    if (map) parts.map[key] = message
    if (!(specs || studio || cowork || settings || map) || !AREA_PREFIXES.some(prefix => key.startsWith(prefix)) || inApp(key)) parts.app[key] = message
  }
  return parts
}

/**
 * The texts of Studio that no module of it names, although it is their only user. They would be in the shared app's chunk, so a page of Studio
 * would show the key until that chunk is there. In the development server everything is there, so only the build can say it.
 * What platform-api writes itself (the headings of a file for a spreadsheet) no page shows: `DYNAMIC_KEYS` says who names it.
 */
export function studioTextsNobodyNames(messages: Readonly<Record<string, string>>, codes: Iterable<string>): string[] {
  const isNamed = keysNamed(messages)(codes)
  return Object.keys(messages).filter((key) => key.startsWith('studio.') && !isNamed(key) && !isWrittenByServer(key))
}

/**
 * The texts whose key a module of the web app puts together (`DYNAMIC_KEYS`) in a way that `keysNamed` does not see, such as `` `${KEY}.title` ``
 * with the beginning in a constant: they too would come with the shared app's chunk only. `isInBuild`: whether a module of the web app is part of
 * this build. A page that is written and that no other one opens yet is not, and nobody misses its texts.
 */
export function textsBuiltUnseen(messages: Readonly<Record<string, string>>, codes: Iterable<string>, isInBuild: (file: string) => boolean = () => true): string[] {
  const isNamed = keysNamed(messages)(codes)
  const isBuiltHere = dynamicIn('apps/web/', isInBuild)
  return Object.keys(messages).filter((key) => isBuiltHere(key) && !isNamed(key))
}

const dynamicIn = (folder: string, isInBuild: (file: string) => boolean = () => true) => {
  const names = Object.entries(DYNAMIC_KEYS).filter(([, file]) => file.startsWith(folder) && isInBuild(file)).map(([key]) => key)
  return (key: string) => names.some((name) => (name.endsWith('*') ? key.startsWith(name.slice(0, -1)) : key === name))
}
const isWrittenByServer = dynamicIn('apps/platform-api/')

/** The JavaScript for a chunk's placeholder: `JSON.parse` of a string literal, which engines read faster than an object. */
const asModuleValue = (messages: object) => JSON.stringify(JSON.stringify(messages))

export interface LocaleSplitOptions {
  /** The locale file to split. Default: `packages/shared/src/i18n/locales/en.json`. */
  localeFile?: string
  /** Where the shared app starts: `APP_BOUNDARIES` by default. */
  boundaries?: readonly string[]
  /** Where the Specs area starts: `SPECS_BOUNDARIES` by default. */
  specsBoundaries?: readonly string[]
  /** Where the Studio area starts: `STUDIO_BOUNDARIES` by default. */
  studioBoundaries?: readonly string[]
  /** Where the late pages of Cowork start: `COWORK_BOUNDARIES` by default. */
  coworkBoundaries?: readonly string[]
  /** Where the company map starts: `MAP_BOUNDARIES` by default. */
  mapBoundaries?: readonly string[]
  /** Where the settings and the account start: `SETTINGS_BOUNDARIES` by default. */
  settingsBoundaries?: readonly string[]
  listsOfAreas?: readonly string[]
}

/** The Vite plugin. Put it before the others: it takes the locale file's import from Vite's JSON plugin. */
export function webLocaleSplit(options: LocaleSplitOptions = {}): Plugin {
  const localeFile = options.localeFile ?? resolve(__dirname, '../../../packages/shared/src/i18n/locales/en.json')
  const boundaries = options.boundaries ?? APP_BOUNDARIES
  const specsBoundaries = options.specsBoundaries ?? SPECS_BOUNDARIES
  const studioBoundaries = options.studioBoundaries ?? STUDIO_BOUNDARIES
  const coworkBoundaries = options.coworkBoundaries ?? COWORK_BOUNDARIES
  const mapBoundaries = options.mapBoundaries ?? MAP_BOUNDARIES
  const settingsBoundaries = options.settingsBoundaries ?? SETTINGS_BOUNDARIES
  const listsOfAreas = options.listsOfAreas ?? LISTS_OF_AREAS
  let build = false
  let split: ReturnType<typeof splitMessages> | undefined
  /** Said for every chunk with texts: to find it again for each of them took ten minutes. */
  let fault = ''
  const english = () => JSON.parse(readFileSync(localeFile, 'utf8')) as Record<string, string>
  const translated = new Map<string, Record<string, string>>()
  const textsOf = (language: TranslatedLanguage) => {
    const there = translated.get(language) ?? readTexts(language, english(), dirname(localeFile))
    translated.set(language, there)
    return there
  }
  return {
    name: 'nexgile:web-locale-split',
    enforce: 'pre',
    configResolved(config) {
      build = config.command === 'build'
      split = undefined
      fault = ''
    },
    buildStart() {
      split = undefined
      fault = ''
      translated.clear()
    },
    resolveId(source, importer) {
      if (source === APP_STRINGS_IMPORT) return APP_ID
      if (source === SPECS_STRINGS_IMPORT) return SPECS_ID
      if (source === STUDIO_STRINGS_IMPORT) return STUDIO_ID
      if (source === COWORK_STRINGS_IMPORT) return COWORK_ID
      if (source === MAP_STRINGS_IMPORT) return MAP_ID
      if (source === SETTINGS_STRINGS_IMPORT) return SETTINGS_ID
      if (source === LANGUAGES_STATE_IMPORT) return LANGUAGES_STATE_ID
      const other = languageModule(source)
      if (other) return other
      if (build && importer && source.endsWith('.json') && normalise(resolve(dirname(normalise(importer)), source)) === normalise(localeFile)) return SHELL_ID
      return null
    },
    load(id) {
      if (id === languageModule(LANGUAGES_IMPORT)) return languagesCode()
      const other = partOfModule(id)
      if (other) {
        if (build) return `export default JSON.parse(${JSON.stringify(languageToken(other))})`
        // As in English, the development server gives every text to the shell
        if (other.part !== LANGUAGE_PARTS[0]) return 'export default {}'
        this.addWatchFile(resolve(dirname(localeFile), `${other.language}.json`))
        return `export default JSON.parse(${asModuleValue(readTexts(other.language, english(), dirname(localeFile)))})`
      }
      if (id === LANGUAGES_STATE_ID) return `export default JSON.parse(${build ? JSON.stringify(LANGUAGES_STATE_TOKEN) : asModuleValue(languagesState(english(), null, dirname(localeFile)))})`
      if (!Object.hasOwn(PARTS, id)) return null
      // The development server's shell has every string: its locale file is not this module
      if (!build) return 'export default {}'
      return `export default JSON.parse(${JSON.stringify(tokenOf(PARTS[id as keyof typeof PARTS]))})`
    },
    renderChunk(code, chunk) {
      const id = chunk.moduleIds.find((module) => Object.hasOwn(PARTS, module) || partOfModule(module) || module === LANGUAGES_STATE_ID)
      if (!id) return null
      const other = partOfModule(id)
      const part = other?.part ?? PARTS[id as keyof typeof PARTS]
      if (fault) this.error(fault)
      if (!split) {
        const graph = new Map<string, GraphModule>()
        const entries: string[] = []
        for (const id of this.getModuleIds()) {
          const info = this.getModuleInfo(id)
          if (!info) continue
          graph.set(id, info)
          if (info.isEntry) entries.push(id)
        }
        const from = (names: readonly string[]) => [...graph.keys()].filter(module => names.some(name => normalise(module).endsWith(name)))
        const reached = (starts: string[], stops: readonly string[], without: readonly string[] = []) =>
          [...shellModules(graph, starts, stops)].filter(module => !Object.hasOwn(PARTS, module) && !without.some(name => normalise(module).endsWith(name))).map(module => this.getModuleInfo(module)?.code ?? '')
        const messages = english()
        const shell = reached(entries, [...specsBoundaries, ...studioBoundaries, ...coworkBoundaries, ...mapBoundaries, ...settingsBoundaries, ...boundaries], listsOfAreas)
        // An area reaches the shell's route table, and through it the other areas: those have their own strings
        const specs = reached(from(specsBoundaries), [...studioBoundaries, ...coworkBoundaries, ...mapBoundaries, ...settingsBoundaries, ...boundaries])
        const app = reached(from(boundaries), [])
        const studio = reached(from(studioBoundaries), [...specsBoundaries, ...coworkBoundaries, ...mapBoundaries, ...settingsBoundaries, ...boundaries])
        const cowork = reached(from(coworkBoundaries), [...specsBoundaries, ...studioBoundaries, ...mapBoundaries, ...settingsBoundaries, ...boundaries])
        const map = reached(from(mapBoundaries), [...specsBoundaries, ...studioBoundaries, ...coworkBoundaries, ...settingsBoundaries, ...boundaries])
        const settings = reached(from(settingsBoundaries), [...specsBoundaries, ...studioBoundaries, ...coworkBoundaries, ...mapBoundaries, ...boundaries])
        // most modules are in several of them
        const all = new Set([...shell, ...specs, ...app, ...studio, ...cowork, ...map, ...settings])
        const lost = from(studioBoundaries).length > 0 ? studioTextsNobodyNames(messages, all) : []
        const files = new Set([...graph.keys()].map(normalise).map(module => module.slice(module.lastIndexOf('/apps/web/') + 1)))
        if (from(specsBoundaries).length > 0) lost.push(...textsBuiltUnseen(messages, all, file => files.has(file)).filter((key) => !lost.includes(key)))
        if (lost.length > 0) {
          fault = `No module names these texts, so the pages that need them would show their keys at first. Write the whole key, or a template that begins with it, or take the text out: ${lost.slice(0, 20).join(', ')}${lost.length > 20 ? ` and ${lost.length - 20} more` : ''}`
          this.error(fault)
        }
        split = splitMessages(messages, shell, specs, app, studio, cowork, settings, map)
      }
      // The placeholder is a one-line string literal, in whichever quotes the printer chose: the chunk's source map is
      // otherwise unchanged
      const token = other ? languageToken(other) : id === LANGUAGES_STATE_ID ? LANGUAGES_STATE_TOKEN : tokenOf(part)
      const placeholder = new RegExp(`(["'\`])${token}\\1`)
      if (!placeholder.test(code)) this.error(`${chunk.fileName} has lost the placeholder ${token} of the locale split`)
      const parts = split
      const texts = other ? partOf(textsOf(other.language), english(), parts[part]) : id === LANGUAGES_STATE_ID ? languagesState(english(), new Set(LANGUAGE_PARTS.flatMap((name) => Object.keys(parts[name]))), dirname(localeFile)) : parts[part]
      return { code: code.replace(placeholder, () => asModuleValue(texts)), map: null }
    },
  }
}
