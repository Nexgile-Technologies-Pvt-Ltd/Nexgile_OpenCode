/**
 * Build guards of the web app (WEB-01), a Vite plugin that runs on `vite build` only:
 *
 * - no module from `apps/electron/src` (the desktop app's main process and preload code) or
 *   `apps/electron/resources` (the desktop app's own resources) may reach the bundle. The resources
 *   the shared screens import, the theme files and the artifact kit manifest, are in
 *   `packages/agent-resources` since FND-05;
 * - the development runner connection (`DEV_RUNNER_MARKER`) must not reach a production chunk,
 *   nor the call counter of the development and test builds (`PENDING_CALLS_GLOBAL`, WEB-02), nor
 *   their frame reports (`FRAME_REPORTS_GLOBAL`, WEB-13);
 * - what keeps the atoms of Jotai when a file is loaded again (`ATOMS_KEPT_TEXT`) is not in a build, neither in one for
 *   people nor in the one for the browser tests: `chunksWithKeptAtoms`;
 * - a staging or production build (`NEXGILE_ENV`) must not set `NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS`, the local
 *   stack's model addresses the AI connection form accepts (WEB-06);
 * - no code and no string of Studio (STU-1) is in what the app loads at its start: `studioAtStart`;
 * - `dist/bundle-report.json` records the initial JavaScript and CSS of the shell entry and of the
 *   shared app's lazy chunk group, in bytes and gzip bytes (WEB-12 enforces budgets on it).
 */
import { readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { Plugin, Rolldown } from 'vite'

/** Exported by `src/host/connectors/dev-runner.ts`; a production chunk holding it fails the build. */
export const DEV_RUNNER_MARKER_TEXT = 'nexgile-dev-runner'

/** `PENDING_CALLS_GLOBAL` of `src/host/call-counter.ts`: development and test builds only. */
export const PENDING_CALLS_GLOBAL_TEXT = '__nexgileWebPendingCalls'

/** `FRAME_REPORTS_GLOBAL` of `src/host/frames.ts` (WEB-13): development and test builds only. */
export const FRAME_REPORTS_GLOBAL_TEXT = '__nexgileWebFrameReports'

/**
 * What `jotai-babel/plugin-react-refresh` writes into every file it gets. It is for the development server (vite.config.ts): a file with
 * this line counts as one that does something when it is loaded, so a build keeps it, and what it brings, where nobody uses it.
 */
export const ATOMS_KEPT_TEXT = 'globalThis.jotaiAtomCache'

const LOCALE_FILE = resolve(__dirname, '../../../packages/shared/src/i18n/locales/en.json')

const ELECTRON_SOURCE = '/apps/electron/src/'
const ELECTRON_RESOURCES = '/apps/electron/resources/'

const normalise = (id: string) => id.replace(/\\/g, '/').replace(/^\0+/, '').replace(/[?#].*$/, '')

/** The modules of the bundle that must not be there, each with the reason. */
export function findForbiddenWebModules(moduleIds: Iterable<string>): Array<{ id: string; reason: string }> {
  const found: Array<{ id: string; reason: string }> = []
  for (const raw of moduleIds) {
    const id = normalise(raw)
    if (id.includes(ELECTRON_SOURCE)) {
      found.push({ id: raw, reason: 'a module from apps/electron/src (desktop-only code) is in the web bundle' })
    } else if (id.includes(ELECTRON_RESOURCES)) {
      found.push({ id: raw, reason: 'a file from apps/electron/resources (the desktop app\'s own resources) is in the web bundle' })
    }
  }
  return found
}

/** The chunks whose code holds `text` (the development runner marker by default). */
export function chunksWithDevRunnerMarker(bundle: Rolldown.OutputBundle, text = DEV_RUNNER_MARKER_TEXT): string[] {
  return Object.values(bundle)
    .filter(item => (item.type === 'chunk' ? item.code : typeof item.source === 'string' ? item.source : '').includes(text))
    .map(item => item.fileName)
}

/** The chunks that a development plugin wrote into (`ATOMS_KEPT_TEXT`). */
export const chunksWithKeptAtoms = (bundle: Rolldown.OutputBundle): string[] =>
  Object.values(bundle).filter(item => item.type === 'chunk' && item.code.includes(ATOMS_KEPT_TEXT)).map(item => item.fileName)

export interface BundleSizes { files: string[]; bytes: number; gzipBytes: number }
export interface BundleReport {
  /** The shell: `index.html`'s entry chunk and its static imports, and their CSS. */
  shell: { js: BundleSizes; css: BundleSizes }
  /** The shared app (`@/AppRoot`, loaded by the workspace page): its chunk and the static imports the shell does not already load. */
  app: { js: BundleSizes; css: BundleSizes }
  /**
   * The lists of the company map (PRV-6), by the name of their page's module: its chunk and the static imports that the shell does not already load. Their budgets notice when a list waits
   * again for the code of what somebody may open in it, which is many times as much.
   */
  mapPages: Record<string, { js: BundleSizes }>
  /**
   * FND-08's English locale chunk that the shell loads at start (the entry's static import), on its own line and
   * outside the totals above. WEB-12 splits the strings (build/locale-split.ts): this is the shell's part.
   */
  locales: BundleSizes
  /** The shared app's strings, which the workspace page loads before it mounts the app (WEB-12). */
  appLocales: BundleSizes
  /** The Specs area's strings, which load with the area's page and with no other. */
  specsLocales: BundleSizes
  /** The Studio area's strings, which load with the area's page and with no other (STU-1). */
  studioLocales: BundleSizes
  /** The strings of the pages of Cowork that not everybody opens, which load with one of them and with no other page (SCN-1, WIS-3). */
  coworkLocales: BundleSizes
  /** The strings of the settings and the account, which load with those pages and with no other. */
  /** The company map's (GRF-1). */
  mapLocales: BundleSizes
  settingsLocales: BundleSizes
  /** EVR-5: the texts of each other language, all parts together, by its code in small letters. */
  languages: Record<string, BundleSizes>
}

function sizesOf(bundle: Rolldown.OutputBundle, fileNames: Iterable<string>): BundleSizes {
  const files = [...new Set(fileNames)].sort()
  let bytes = 0
  let gzipBytes = 0
  for (const name of files) {
    const item = bundle[name]
    if (!item) continue
    const content = item.type === 'chunk' ? item.code : item.source
    const buffer = typeof content === 'string' ? Buffer.from(content) : Buffer.from(content)
    bytes += buffer.length
    gzipBytes += gzipSync(buffer).length
  }
  return { files, bytes, gzipBytes }
}

const isLocaleChunk = (fileName: string) => /(?:^|\/)locale-[a-z-]+-[\w-]+\.js$/.test(fileName)

/** EVR-5: a part of another language (build/languages.ts), which only its readers load. */
const isOtherLanguage = (fileName: string) => /(?:^|\/)locale-lang-/.test(fileName)
const isSpecsLocale = (fileName: string) => /(?:^|\/)locale-en-specs-/.test(fileName)
const isStudioLocale = (fileName: string) => /(?:^|\/)locale-en-studio-/.test(fileName)
const isCoworkLocale = (fileName: string) => /(?:^|\/)locale-en-cowork-/.test(fileName)
const isMapLocale = (fileName: string) => /(?:^|\/)locale-en-map-/.test(fileName)
const isSettingsLocale = (fileName: string) => /(?:^|\/)locale-en-settings-/.test(fileName)

/** A chunk and everything it imports statically, as file names (locale chunks left out). */
function staticClosure(bundle: Rolldown.OutputBundle, start: Rolldown.OutputChunk): Set<string> {
  const seen = new Set<string>()
  const stack = [start.fileName]
  while (stack.length > 0) {
    const name = stack.pop()!
    if (seen.has(name) || isLocaleChunk(name)) continue
    seen.add(name)
    const item = bundle[name]
    if (item?.type === 'chunk') stack.push(...item.imports)
  }
  return seen
}

function cssOf(bundle: Rolldown.OutputBundle, chunks: Iterable<string>): string[] {
  const css: string[] = []
  for (const name of chunks) {
    const item = bundle[name] as (Rolldown.OutputChunk & { viteMetadata?: { importedCss?: Set<string> } }) | undefined
    if (item?.type === 'chunk') css.push(...(item.viteMetadata?.importedCss ?? []))
  }
  return css
}

/** Of an open entry, what each one needs and what only a number, a thing or a match needs beside it (`company-map/entry-code.ts`). */
const OPEN_ENTRY = ['company-map/open-entry.ts', 'company-map/watched/NumberAtWork.tsx', 'company-map/leads/LeadingFields.tsx', 'company-map/matches/MatchOfEntry.tsx'] as const
const MAP_PAGES = ['company-map/EntriesPage.tsx', ...OPEN_ENTRY, 'company-map/drafts/DraftsPage.tsx', 'company-map/quality/QualityPage.tsx', 'company-map/sources/SourcesPage.tsx'] as const

/**
 * The bundle report. `appModule` is the shared app's root module (`AppRoot.tsx`): the lazy chunk
 * that holds it, and its static imports that the shell does not already load, are the app group.
 */
export function bundleReport(bundle: Rolldown.OutputBundle, appModule = '/packages/app-ui/src/renderer/AppRoot.tsx'): BundleReport {
  const chunks = Object.values(bundle).filter((item): item is Rolldown.OutputChunk => item.type === 'chunk')
  const entry = chunks.find(chunk => chunk.isEntry)
  const shellChunks = entry ? staticClosure(bundle, entry) : new Set<string>()
  /** The chunk that holds this module, and what it brings along that the shell does not already load. */
  const broughtBy = (module: string): Set<string> => {
    const chunk = chunks.find(one => one.moduleIds.some(id => normalise(id).endsWith(module)))
    return new Set([...(chunk ? staticClosure(bundle, chunk) : [])].filter(name => !shellChunks.has(name)))
  }
  const appChunks = broughtBy(appModule)
  const shellCss = new Set(cssOf(bundle, shellChunks))
  // The locale chunks the shell's chunks import statically load at start; the others load later
  const startLocales = new Set([...shellChunks].flatMap(name => {
    const item = bundle[name]
    return item?.type === 'chunk' ? item.imports.filter(isLocaleChunk) : []
  }))
  const everyLocale = chunks.filter(chunk => isLocaleChunk(chunk.fileName)).map(chunk => chunk.fileName)
  const localeChunks = everyLocale.filter(name => !isOtherLanguage(name))
  const languages = Map.groupBy(everyLocale.filter(isOtherLanguage), name => /locale-lang-([a-z-]+)-(?:shell|app|cowork|map|settings)-/.exec(name)?.[1] ?? name)
  return {
    shell: { js: sizesOf(bundle, shellChunks), css: sizesOf(bundle, shellCss) },
    app: { js: sizesOf(bundle, appChunks), css: sizesOf(bundle, cssOf(bundle, appChunks).filter(name => !shellCss.has(name))) },
    mapPages: Object.fromEntries(MAP_PAGES.map(page => [page.slice(page.lastIndexOf('/') + 1).replace(/\.tsx?$/, ''), { js: sizesOf(bundle, broughtBy(`/apps/web/src/${page}`)) }])),
    locales: sizesOf(bundle, localeChunks.filter(name => startLocales.has(name))),
    appLocales: sizesOf(bundle, localeChunks.filter(name => !startLocales.has(name) && !isSpecsLocale(name) && !isStudioLocale(name) && !isCoworkLocale(name) && !isMapLocale(name) && !isSettingsLocale(name))),
    specsLocales: sizesOf(bundle, localeChunks.filter(name => !startLocales.has(name) && isSpecsLocale(name))),
    studioLocales: sizesOf(bundle, localeChunks.filter(name => !startLocales.has(name) && isStudioLocale(name))),
    coworkLocales: sizesOf(bundle, localeChunks.filter(name => !startLocales.has(name) && isCoworkLocale(name))),
    mapLocales: sizesOf(bundle, localeChunks.filter(name => !startLocales.has(name) && isMapLocale(name))),
    settingsLocales: sizesOf(bundle, localeChunks.filter(name => !startLocales.has(name) && isSettingsLocale(name))),
    languages: Object.fromEntries([...languages].map(([code, names]) => [code, sizesOf(bundle, names)])),
  }
}

const STUDIO_SOURCE = '/apps/web/src/studio/'
/** A name that begins with `studio.`, as a string in a chunk (the locale chunks hold their JSON inside a string literal). */
const STUDIO_NAME = /["'`](studio\.[\w.]+)/g
/** The keys of Studio's own texts. A right (`studio.project.view`) or the switch (`studio.enabled`) is not one: the shell knows both. */
export const studioTexts = (): string[] => Object.keys(JSON.parse(readFileSync(LOCALE_FILE, 'utf8')) as Record<string, string>).filter(key => key.startsWith('studio.'))

/** Each name that stands for one of the texts: the whole key, its beginning up to a dot, and what stands before a `_`, such as that of a plural. */
const namesOf = (texts: readonly string[]): ReadonlySet<string> => {
  const known = named.get(texts) ?? new Set(texts.flatMap(text => [text, ...[...text.matchAll(/[._]/g)].map(({ 0: sign, index }) => text.slice(0, sign === '.' ? index + 1 : index))]))
  named.set(texts, known)
  return known
}
const named = new WeakMap<readonly string[], ReadonlySet<string>>()

/** The first text of Studio that `code` names, whole or by the beginning of its key. */
export const studioTextIn = (code: string, texts: readonly string[] = studioTexts()): string | undefined => {
  const names = namesOf(texts)
  return [...code.matchAll(STUDIO_NAME)].map(match => match[1]!).find(name => names.has(name))
}

/**
 * What of the Studio area (STU-1) the page loads before anybody opens it: its modules in the start's chunks, and a chunk of
 * the start (its strings included) that names one of its texts. Empty in a good build. `src/studio/__tests__/start.test.ts` says it before a build.
 */
export function studioAtStart(bundle: Rolldown.OutputBundle, texts: readonly string[] = studioTexts()): string[] {
  const chunks = Object.values(bundle).filter((item): item is Rolldown.OutputChunk => item.type === 'chunk')
  const entry = chunks.find(chunk => chunk.isEntry)
  if (!entry) return []
  const start = staticClosure(bundle, entry)
  for (const name of [...start]) {
    const item = bundle[name]
    if (item?.type === 'chunk') for (const locale of item.imports.filter(isLocaleChunk)) start.add(locale)
  }
  return chunks.filter(chunk => start.has(chunk.fileName)).flatMap((chunk) => {
    const modules = chunk.moduleIds.map(normalise).filter(id => id.includes(STUDIO_SOURCE)).map(id => `${id} (in ${chunk.fileName})`)
    const key = studioTextIn(chunk.code, texts)
    return key ? [...modules, `the text ${key} (in ${chunk.fileName})`] : modules
  })
}

/** The `NEXGILE_ENV` values of builds people use: the local stack's addresses never reach them (WEB-06). */
const DEPLOYED_ENVIRONMENTS = new Set(['production', 'staging'])

/**
 * Why this build may not run (WEB-06 step 4), or null: a staging or production build in which
 * `NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS` is set would let the AI connection form accept local addresses.
 */
export function devEndpointHostsProblem(env: { NEXGILE_ENV?: string; NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS?: string }): string | null {
  const environment = env.NEXGILE_ENV?.trim().toLowerCase()
  if (!environment || !DEPLOYED_ENVIRONMENTS.has(environment) || !env.NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS?.trim()) return null
  return `NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS is set in a ${environment} build (NEXGILE_ENV=${environment}): it lets the AI connection form accept the local stack's addresses and is for development builds only. Unset it.`
}

export interface WebBuildGuardOptions {
  /** Where `bundle-report.json` goes (relative to `build.outDir`). Default `bundle-report.json`. */
  reportFileName?: string
}

/** `vite build --mode tests` (`bun run web:build:tests`): the development version of the app in a few files, for the browser tests. */
export const TESTS_MODE = 'tests'
/** Where that build goes: never to `dist`, which a deployment takes. */
export const TESTS_DIST = 'dist-tests'
/** What its page says of itself in `<meta name="nexgile-build">` (e2e/support/perf.ts). */
export const TESTS_MARK = 'tests'

/** Why a build may not be made: a development version only as the one for the tests, in its own folder and for no environment that people use. */
export function developmentBuildProblem(build: { isProduction: boolean; mode: string; outDir: string; environment: string | undefined }): string | null {
  const isForTests = build.mode === TESTS_MODE && basename(build.outDir) === TESTS_DIST
  if (build.isProduction) return build.mode === TESTS_MODE || basename(build.outDir) === TESTS_DIST ? `The build for the tests is the development version: run \`bun run web:build:tests\`, which sets NODE_ENV=development.` : null
  if (!isForTests) return `NODE_ENV is not "production": only the build for the tests may be the development version (\`bun run web:build:tests\`, into ${TESTS_DIST}).`
  if (build.environment && DEPLOYED_ENVIRONMENTS.has(build.environment)) return `The build for the tests is the development version and may not go to ${build.environment} (NEXGILE_ENV=${build.environment}).`
  return null
}

export function webBuildGuards(options: WebBuildGuardOptions = {}): Plugin {
  let envProblem: string | null = null
  let isProduction = true
  return {
    name: 'nexgile:web-build-guards',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      // Vite's `env` holds the build's NEXGILE_WEB_PUBLIC_ variables from the environment and the .env files
      envProblem = devEndpointHostsProblem({
        NEXGILE_ENV: process.env.NEXGILE_ENV,
        NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS: (config.env as Record<string, string | undefined>).NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS ?? process.env.NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS,
      }) ?? developmentBuildProblem({ isProduction: config.isProduction, mode: config.mode, outDir: config.build.outDir, environment: process.env.NEXGILE_ENV })
      isProduction = config.isProduction
    },
    buildStart() {
      if (envProblem) this.error(envProblem)
    },
    transformIndexHtml() {
      return isProduction ? [] : [{ tag: 'meta', attrs: { name: 'nexgile-build', content: TESTS_MARK }, injectTo: 'head' as const }]
    },
    generateBundle(_outputOptions, bundle) {
      const forbidden = findForbiddenWebModules(this.getModuleIds())
      if (forbidden.length > 0) {
        this.error(
          'The web build may not include these modules:\n'
            + forbidden.map(item => `  ${item.id}: ${item.reason}`).join('\n')
            + '\nImport from packages/app-ui, packages/shared or @nexgile/agent-resources (the shared resources, FND-05) instead.',
        )
      }
      // what only a development version has: the build for the tests has it on purpose
      if (isProduction) {
        const marked = chunksWithDevRunnerMarker(bundle)
        if (marked.length > 0) {
          this.error(`The development runner connection is in a production chunk (${marked.join(', ')}): import it only inside \`if (import.meta.env.DEV)\`.`)
        }
        const counted = chunksWithDevRunnerMarker(bundle, PENDING_CALLS_GLOBAL_TEXT)
        if (counted.length > 0) {
          this.error(`The call counter of development builds is in a production chunk (${counted.join(', ')}): keep it behind \`import.meta.env.DEV\` (src/host/call-counter.ts).`)
        }
        const frameReports = chunksWithDevRunnerMarker(bundle, FRAME_REPORTS_GLOBAL_TEXT)
        if (frameReports.length > 0) {
          this.error(`The frame reports of development builds are in a production chunk (${frameReports.join(', ')}): keep them behind \`import.meta.env.DEV\` (src/host/frames.ts).`)
        }
      }
      const kept = chunksWithKeptAtoms(bundle)
      if (kept.length > 0) {
        this.error(`A plugin for the development server ran in a build and wrote into ${kept.length} files (${kept.slice(0, 3).join(', ')}): the Babel plugins of Jotai belong to \`command === 'serve'\` (vite.config.ts).`)
      }
      const early = studioAtStart(bundle)
      if (early.length > 0) {
        this.error(`Studio is in what the app loads at its start: ${early.join(', ')}. Only its own area may import it (src/shell/routes.tsx loads it when it is opened).`)
      }
      this.emitFile({
        type: 'asset',
        fileName: options.reportFileName ?? 'bundle-report.json',
        source: `${JSON.stringify(bundleReport(bundle), null, 2)}\n`,
      })
    },
  }
}
