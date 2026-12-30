/**
 * The bundled artifact kit (ART-09, #242): the libraries, stylesheets and fonts a page can use with
 * nothing fetched. Claude's pages load pinned libraries from CDNs and fonts from Google Fonts; ours run
 * offline and on small models, so the app ships a pinned, licence-checked set.
 *
 * A page names a kit file as `kit:<file>`: a `<script src>`, a `<link rel="stylesheet" href>`, a CSS
 * `@import` or a CSS `url()`. In the desktop app the read-only `kit:` protocol serves exactly the files
 * `manifest.json` lists, each checked against its sha256 (apps/electron `main/artifact-kit-protocol.ts`);
 * an export puts the files into the page itself (`artifacts/kit.ts` `inlineArtifactKit`), so exported
 * HTML works anywhere. The files live in `packages/agent-resources/resources/artifact-kit/` with their licences.
 *
 * Ported from the Coding Agent (AR-8, #1099, branch feat/artifacts: `packages/types/src/artifact-kit.ts`).
 * `ARTIFACT_KIT_GUIDANCE` is the model-facing text, written once: the artifacts guide (`artifacts.md`,
 * ART-15) carries it, and a test checks every `kit:` file it names is in the manifest. Browser-safe.
 */

import { DESIGN_STYLE_IDS, designStyleFile } from './design-styles.ts'

/** What a page writes before a kit file's path. */
export const ARTIFACT_KIT_SCHEME = 'kit:'

/** The scheme's name, as Electron registers it. */
export const ARTIFACT_KIT_PROTOCOL = 'kit'

/** One entry of `manifest.json`. */
export interface ArtifactKitManifestEntry {
  /** The file's path in the kit, forward slashes: what a page writes after `kit:`. */
  file: string
  name: string
  /** Exact version. */
  version: string
  /** SPDX id: MIT, ISC, Apache-2.0, BSD-3-Clause or OFL-1.1. */
  license: string
  /** The licence text in the kit (`licenses/...`). */
  licenseFile?: string
  /** Where the bytes come from: `npm:<package>@<version>/<path>` or `nexgile-code ...`. */
  source: string
  /** For files copied from an installed dependency at build time: its path under node_modules. */
  copiedFrom?: string
  /**
   * For files built from an installed package at build time (the app libraries, ART-66): the package's
   * name; `scripts/artifact-kit-app.ts` builds them.
   */
  builtFrom?: string
  /** For a built file, the other packages bundled into it, as "name version (licence)". */
  contains?: string[]
  /** The file's size in bytes, for the built files. */
  bytes?: number
  sha256: string
}

export interface ArtifactKitManifest {
  name: string
  description?: string
  files: ArtifactKitManifestEntry[]
}

/** Licences the kit may ship. */
export const ARTIFACT_KIT_LICENCES = ['MIT', 'ISC', 'Apache-2.0', 'BSD-3-Clause', 'OFL-1.1'] as const

/**
 * The problems of a manifest, empty when it is valid: every entry has a safe path, a name, an exact
 * version, a shippable licence and a sha256, and no file is listed twice.
 */
export function validateArtifactKitManifest(value: unknown): string[] {
  const problems: string[] = []
  if (!value || typeof value !== 'object') return ['the manifest is not an object']
  const files = (value as { files?: unknown }).files
  if (!Array.isArray(files) || files.length === 0) return ['the manifest lists no files']
  const seen = new Set<string>()
  for (const [index, entry] of files.entries()) {
    const at = `files[${index}]`
    if (!entry || typeof entry !== 'object') {
      problems.push(`${at} is not an object`)
      continue
    }
    const e = entry as Partial<ArtifactKitManifestEntry>
    if (typeof e.file !== 'string' || !isSafeKitPath(e.file)) problems.push(`${at}: unsafe or missing file path`)
    else if (seen.has(e.file.toLowerCase())) problems.push(`${at}: ${e.file} is listed twice`)
    else seen.add(e.file.toLowerCase())
    if (typeof e.name !== 'string' || !e.name.trim()) problems.push(`${at}: no name`)
    if (typeof e.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(e.version)) problems.push(`${at}: version is not exact`)
    if (!ARTIFACT_KIT_LICENCES.includes(e.license as (typeof ARTIFACT_KIT_LICENCES)[number])) problems.push(`${at}: licence ${String(e.license)} is not one the kit may ship`)
    if (e.licenseFile !== undefined && (typeof e.licenseFile !== 'string' || !isSafeKitPath(e.licenseFile))) problems.push(`${at}: unsafe licence file path`)
    if (typeof e.source !== 'string' || !e.source.trim()) problems.push(`${at}: no source`)
    if (typeof e.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(e.sha256)) problems.push(`${at}: sha256 is not 64 hex characters`)
  }
  return problems
}

/**
 * True for a path that stays inside the kit: relative, forward slashes, no `.` or `..` segment, no
 * backslash, colon, percent sign or control character, at most 200 characters.
 */
export function isSafeKitPath(file: string): boolean {
  if (!file || file.length > 200) return false
  if (/[\\:%?#\u0000-\u001f]/.test(file)) return false
  if (file.startsWith('/')) return false
  return file.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

/**
 * The kit path a reference names (`kit:chart.js`, `KIT:/fonts/x.css`, `kit://chart.js`), or undefined for
 * any other reference. Not a security check by itself: the server looks the result up in the manifest.
 */
export function kitFileOf(reference: string | undefined): string | undefined {
  const match = /^\s*kit:\/*(?:\.\/)?([^?#\s"'()]+)\s*$/i.exec(reference ?? '')
  return match ? match[1] : undefined
}

export interface ArtifactKitLibrary {
  name: string
  version: string
  /** The kit files a page loads for it, in order: stylesheets first. */
  files: readonly string[]
  license: string
}

export const ARTIFACT_KIT_LIBRARIES = {
  stylesheet: { name: 'Nexgile kit stylesheet', version: '1.0.0', files: ['kit.css'], license: 'Apache-2.0' },
  theme: { name: 'Nexgile artifact theme', version: '1.0.0', files: ['artifact-theme.css'], license: 'Apache-2.0' },
  chart: { name: 'Chart.js', version: '4.5.1', files: ['chart.js'], license: 'MIT' },
  mermaid: { name: 'Mermaid', version: '11.10.0', files: ['mermaid.js'], license: 'MIT' },
  katex: { name: 'KaTeX', version: '0.16.33', files: ['katex.css', 'katex.js', 'katex-auto-render.js'], license: 'MIT' },
  highlight: { name: 'highlight.js', version: '11.12.0', files: ['highlight.css', 'highlight.js'], license: 'BSD-3-Clause' },
  icons: { name: 'Lucide', version: '0.561.0', files: ['icons.js'], license: 'ISC' },
  behaviour: { name: 'Nexgile UI kit behaviour', version: '1.0.0', files: ['ui.js'], license: 'Apache-2.0' },
  design: {
    name: 'Nexgile design styles and UI kit',
    version: '1.0.0',
    files: ['ui.css', ...DESIGN_STYLE_IDS.map(designStyleFile)],
    license: 'Apache-2.0',
  },
} as const satisfies Record<string, ArtifactKitLibrary>

/**
 * A library an `app` artifact imports (ART-66, #308): one ES module in the kit, built from the npm package
 * by `scripts/artifact-kit-app.ts` at build time and pinned in the manifest like every kit file. These are
 * not for `<script src>`: the app compiler (ART-67) bundles an app's TSX against them, answering each name
 * in `imports` with the module in `files`.
 */
export interface ArtifactKitAppLibrary extends ArtifactKitLibrary {
  /**
   * The npm package the module is built from; its installed version must equal `version`. For a module
   * built from this repository's own source (`source`), the name an app imports it by.
   */
  package: string
  /**
   * For a module written here, not taken from npm (`@nexgile/ui`, ART-69): its entry file, from the
   * repository's root. Its type declarations are the library's second file.
   */
  source?: string
  /** The import names an app writes that this module answers. */
  imports: readonly string[]
  /** The licence texts of every package in the module. */
  licenseFile: string
}

/**
 * The libraries an `app` artifact may import from the kit, with their exact versions. Each module imports
 * only `react` and `react-dom` from outside itself (and `@nexgile/ui` also `recharts`), so a compiled app
 * has one React and one Recharts.
 */
export const ARTIFACT_KIT_APP_LIBRARIES = {
  react: {
    name: 'React',
    version: '18.3.1',
    package: 'react',
    files: ['app/react.mjs'],
    imports: ['react', 'react/jsx-runtime'],
    license: 'MIT',
    licenseFile: 'licenses/react.txt',
  },
  reactDom: {
    name: 'ReactDOM',
    version: '18.3.1',
    package: 'react-dom',
    files: ['app/react-dom-client.mjs'],
    imports: ['react-dom/client', 'react-dom'],
    license: 'MIT',
    licenseFile: 'licenses/react-dom.txt',
  },
  lucide: {
    name: 'Lucide React',
    version: '0.561.0',
    package: 'lucide-react',
    files: ['app/lucide-react.mjs'],
    imports: ['lucide-react'],
    license: 'ISC',
    licenseFile: 'licenses/lucide-react.txt',
  },
  recharts: {
    name: 'Recharts',
    version: '3.10.1',
    package: 'recharts',
    files: ['app/recharts.mjs'],
    imports: ['recharts'],
    license: 'MIT',
    licenseFile: 'licenses/recharts.txt',
  },
  // ART-69 (#311): components drawn with kit:ui.css, so the design style sets their look. Built from
  // packages/ui/src/artifact-app-ui; imports only react, react-dom and recharts from outside itself.
  ui: {
    name: 'Nexgile UI for apps',
    version: '1.0.0',
    package: '@nexgile/ui',
    source: 'packages/ui/src/artifact-app-ui/index.ts',
    files: ['app/nexgile-ui.mjs', 'app/nexgile-ui.d.ts'],
    imports: ['@nexgile/ui'],
    license: 'Apache-2.0',
    licenseFile: 'licenses/nexgile-ui.txt',
  },
  // ART-70 (#312): hooks over the page capabilities (rows, downloads, project files). Built from
  // packages/ui/src/artifact-app-hooks; imports only react from outside itself.
  artifact: {
    name: 'Nexgile artifact hooks for apps',
    version: '1.0.0',
    package: '@nexgile/artifact',
    source: 'packages/ui/src/artifact-app-hooks/index.ts',
    files: ['app/nexgile-artifact.mjs', 'app/nexgile-artifact.d.ts'],
    imports: ['@nexgile/artifact'],
    license: 'Apache-2.0',
    licenseFile: 'licenses/nexgile-artifact.txt',
  },
} as const satisfies Record<string, ArtifactKitAppLibrary>

/** The kit module that answers an app's import of `name`, or undefined when the kit has none for it. */
export function artifactKitAppModuleOf(name: string): string | undefined {
  for (const library of Object.values(ARTIFACT_KIT_APP_LIBRARIES)) {
    if ((library.imports as readonly string[]).includes(name)) return library.files[0]
  }
  return undefined
}

/**
 * The version of each kit file an app's build bundles (`app/react.mjs` → `18.3.1`): what a shared
 * app records it was built against, so the app that opens it can tell whether its kit is newer
 * (ART-74, #316).
 */
export function artifactKitAppVersions(): Record<string, string> {
  const versions: Record<string, string> = {}
  for (const library of Object.values(ARTIFACT_KIT_APP_LIBRARIES)) {
    for (const file of library.files) if (file.endsWith('.mjs')) versions[file] = library.version
  }
  return versions
}

/** One line naming each app library and its exact version, for the guides. */
export const ARTIFACT_KIT_APP_VERSIONS = Object.values(ARTIFACT_KIT_APP_LIBRARIES)
  .map(library => `${library.name} ${library.version} (${library.imports.map(name => `"${name}"`).join(', ')})`)
  .join(', ')

export type ArtifactKitFontRole = 'display' | 'body' | 'data'

export interface ArtifactKitFont {
  family: string
  /** The stylesheet that declares the family's faces, in the kit. */
  file: string
  role: ArtifactKitFontRole
  /** The whole `font-family` value to write: the family first, then its fallbacks. */
  stack: string
  /** Said when the family lacks the full weight range or italics. */
  faces?: string
}

const SERIF = `Georgia, "Times New Roman", serif`
const SANS = `"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`
const MONO = `ui-monospace, Menlo, Consolas, monospace`

/** The twelve OFL families, Latin subset, as woff2. */
export const ARTIFACT_KIT_FONTS: readonly ArtifactKitFont[] = [
  { family: 'Fraunces', file: 'fonts/fraunces.css', role: 'display', stack: `"Fraunces", ${SERIF}` },
  { family: 'Instrument Serif', file: 'fonts/instrument-serif.css', role: 'display', stack: `"Instrument Serif", ${SERIF}`, faces: 'regular and italic only' },
  { family: 'Bricolage Grotesque', file: 'fonts/bricolage-grotesque.css', role: 'display', stack: `"Bricolage Grotesque", ${SANS}`, faces: 'no italic' },
  { family: 'IBM Plex Sans', file: 'fonts/ibm-plex-sans.css', role: 'body', stack: `"IBM Plex Sans", ${SANS}` },
  { family: 'Source Sans 3', file: 'fonts/source-sans-3.css', role: 'body', stack: `"Source Sans 3", ${SANS}` },
  { family: 'Public Sans', file: 'fonts/public-sans.css', role: 'body', stack: `"Public Sans", ${SANS}` },
  { family: 'Work Sans', file: 'fonts/work-sans.css', role: 'body', stack: `"Work Sans", ${SANS}` },
  { family: 'Atkinson Hyperlegible Next', file: 'fonts/atkinson-hyperlegible-next.css', role: 'body', stack: `"Atkinson Hyperlegible Next", ${SANS}` },
  { family: 'Source Serif 4', file: 'fonts/source-serif-4.css', role: 'body', stack: `"Source Serif 4", ${SERIF}` },
  { family: 'Literata', file: 'fonts/literata.css', role: 'body', stack: `"Literata", ${SERIF}` },
  { family: 'JetBrains Mono', file: 'fonts/jetbrains-mono.css', role: 'data', stack: `"JetBrains Mono", ${MONO}` },
  { family: 'IBM Plex Mono', file: 'fonts/ibm-plex-mono.css', role: 'data', stack: `"IBM Plex Mono", ${MONO}`, faces: '400, 500 and 700, italic at 400' },
]

function fontLine(role: ArtifactKitFontRole, label: string): string {
  const fonts = ARTIFACT_KIT_FONTS.filter(font => font.role === role).map(
    font => `${font.family} (kit:${font.file}${font.faces ? `; ${font.faces}` : ''}): ${font.stack}`,
  )
  return `  ${label}: ${fonts.join('. ')}.`
}

const { stylesheet, theme, chart, mermaid, katex, highlight, icons, behaviour, design } = ARTIFACT_KIT_LIBRARIES

/**
 * The tokens a page's own CSS uses, as the guide names them (`<a>…<b>` a range, `|` a choice). Without the names an agent
 * looked for the styles' files on the whole disk, for a minute, before it wrote its page.
 */
const STYLE_TOKEN_NAMES = '--paper, --surface, --well, --ink, --ink-muted, --rule, --accent, --accent-ink, --accent-soft, --accent-2, --good, --warn and --bad with --good-soft, --warn-soft and --bad-soft, --chart-1…--chart-8, --hero, --focus, --font-display, --font-text, --font-mono, --radius-sm|md|lg|pill, --space-1…--space-9, --shadow-sm|md|lg'

/** The model-facing description of the kit: what is in it, by name, and how a page loads it. */
export const ARTIFACT_KIT_GUIDANCE = `THE BUNDLED KIT (libraries and fonts, offline):
Nothing loads from the network: a CDN script, Google Fonts or any http(s) address is blocked, and the page shows without it. What a page needs beyond its own inline \`<style>\` and \`<script>\` comes from the kit that ships with Nexgile Code, named with \`kit:\` exactly as written here: the app serves the file by that name, and an export puts it into the page. Each library is pinned to the version shown, so write code for that version. Load a library only when it does real work: most pages need none.
- Design styles and components (the way to a finished page): \`<link rel="stylesheet" href="kit:styles/<style>.css">\` then \`<link rel="stylesheet" href="kit:${design.files[0]}">\` and \`<body class="ui">\`. The styles: ${design.files.slice(1).map(file => `kit:${file}`).join(', ')}. Each sets the fonts (its own @font-face), every colour token for light and dark, radii, shadows and spacing, under the same names in every style (${STYLE_TOKEN_NAMES}); ui.css holds the components, form controls included. The kit is part of the app: do not look for its files on the disk. A page with tabs, a toggle group, a sortable table, a modal or toasts adds \`<script src="kit:${behaviour.files[0]}"></script>\`, which gives them their keys and ARIA states (global uiKit: uiKit.toast("Saved", { tone: "good" })). See "Design styles and templates" in the artifacts guide.
- Tokens and components: \`<link rel="stylesheet" href="kit:${stylesheet.files[0]}">\`. Colour tokens (--kit-bg, --kit-surface, --kit-text, --kit-muted, --kit-border, --kit-accent, --kit-good, --kit-warn, --kit-bad, --kit-info) for light and dark, keyed to prefers-color-scheme and data-theme, and components: .kit-table inside .kit-table-wrap (td.num for figures), .kit-tiles of .kit-tile (.kit-tile-label, .kit-tile-value, .kit-tile-note) for metric tiles, .kit-pill for a status, ol.kit-timeline, .kit-callout (.kit-callout-title), and .kit-tabs with role="tablist", "tab" and "tabpanel" (your script sets aria-selected and hidden). data-tone="good", "warn", "bad" or "info" picks a semantic colour. Set the --kit-* tokens on your own :root to give them the page's design.
- The Nexgile artifact look: \`<link rel="stylesheet" href="kit:${theme.files[0]}">\` with the three faces it names (kit:fonts/fraunces.css, kit:fonts/ibm-plex-sans.css, kit:fonts/ibm-plex-mono.css), then \`<body class="art-document">\` and \`<main class="art-measure">\`. Tokens --art-paper, --art-well, --art-ink, --art-ink-muted, --art-rule, --art-accent, --art-accent-ink, --art-accent-soft, --art-danger, --art-chart-1 to --art-chart-8, spacing --art-space-1 to --art-space-8 (8 px steps) and sizes --art-size-1 to --art-size-5 (32, 22, 17, 15, 13 px), light and dark the same way as kit.css; classes .art-table (td.num for figures) and .art-slide. Use it when the page has no look of its own to follow.
- Charts: \`<script src="kit:${chart.files[0]}"></script>\`, ${chart.name} ${chart.version} (global Chart): new Chart(canvas, { type, data, options }), the canvas inside a box with a set height; take the chart's colours from the page's tokens (getComputedStyle).
- Diagrams: \`<script src="kit:${mermaid.files[0]}"></script>\`, ${mermaid.name} ${mermaid.version} (global mermaid): each diagram's source in \`<pre class="mermaid">\`, then mermaid.initialize({ startOnLoad: true }) (theme: "dark" on a dark page).
- Maths: \`<link rel="stylesheet" href="kit:${katex.files[0]}">\` and \`<script src="kit:${katex.files[1]}"></script>\`, ${katex.name} ${katex.version} (global katex): katex.render("E = mc^2", element). Add \`<script src="kit:${katex.files[2]}"></script>\` and call renderMathInElement(document.body) to typeset $$…$$, \\(…\\) and \\[…\\] written in the text.
- Code: \`<link rel="stylesheet" href="kit:${highlight.files[0]}">\` and \`<script src="kit:${highlight.files[1]}"></script>\`, ${highlight.name} ${highlight.version} with the common languages (global hljs): \`<pre><code class="language-ts">…</code></pre>\`, then hljs.highlightAll().
- Icons: \`<script src="kit:${icons.files[0]}"></script>\`, ${icons.name} ${icons.version} (global lucide, about 1,650 icons): write \`<i data-lucide="name" aria-hidden="true"></i>\` with a Lucide name in kebab-case (arrow-right, chart-line, circle-check, users, calendar, shield-check, zap, rocket, file-text, settings), then call lucide.createIcons() once after the markup. Each becomes an inline SVG in currentColor, so it takes the colour of its text and follows the theme. In ui.css put it in \`<span class="ui-icon">\` for a tinted tile, or straight into a button, badge, chip or heading, where it sits at text size. Mark one that only decorates aria-hidden="true", and give an icon-only button an aria-label. A name the set lacks draws nothing, and the contract check names the closest real one.
- Fonts, twelve open-licence families as woff2 (Latin): one \`<link rel="stylesheet" href="kit:fonts/<family>.css">\` per family used, then font-family with exactly the stack given:
${fontLine('display', 'Display')}
${fontLine('body', 'Body')}
${fontLine('data', 'Data and code')}
  Pair a display face used with restraint, a body face and a face for figures or code. A family not listed here has no face in the kit: one the person or the project names is still named first, as written, and falls back to the rest of its stack; for your own choice, use one that is listed, or a system stack.`
