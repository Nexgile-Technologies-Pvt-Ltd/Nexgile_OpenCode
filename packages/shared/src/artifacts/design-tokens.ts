/**
 * Artifact design tokens (ART-12, #245): one look for every artifact type, in light and dark.
 *
 * The single source of the `--art-*` tokens and the base classes every artifact renderer, the document
 * chrome and the designed states use. Two stylesheets are made from it:
 *
 * - `artifactThemeCss()`: Claude's page-contract shape, for documents of their own (artifact frames,
 *   exports, `kit:artifact-theme.css`): light values on `:root`, dark values under
 *   `@media (prefers-color-scheme: dark)` guarded by `:root:not([data-theme="light"])`, and again under
 *   `:root[data-theme="dark"]`, each with `color-scheme`. Written to
 *   `packages/ui/src/styles/artifact-theme.css` and the kit by `bun run artifacts:theme`; a test fails when
 *   either file differs from this module.
 * - `artifactScopedThemeCss()`: for the app's own document, where `:root` belongs to the app's theme. Only
 *   an element carrying `data-art-theme="light"` or `"dark"` gets the tokens, for its subtree
 *   (ArtifactChrome, the designed states, the viewer's frame), whatever the app's scheme.
 *
 * The default look was checked against ART-06's avoid list (`design-guide.ts`): a neutral paper with a
 * slight green-grey bias and one deep teal accent, a serif display face for titles only; no cream, no
 * terracotta, no gradient and no indigo or violet accent (`__tests__/design-tokens.test.ts` checks the
 * hues). Body text is at least 4.5:1 on paper and well in both themes, chart colours at least 3:1 on paper.
 *
 * Type comes from the offline kit (ART-09): Fraunces for titles, IBM Plex Sans for text, IBM Plex Mono for
 * code, each with a system fallback. Sizes 32 / 22 / 17 / 15 / 13 px, body line height 1.6, reading width
 * 680 px, spacing on an 8 px grid, 150 ms fades and lifts that stop under prefers-reduced-motion.
 * Browser-safe: plain data and strings.
 */

export type ArtifactTheme = 'light' | 'dark'

export const ARTIFACT_THEMES: readonly ArtifactTheme[] = ['light', 'dark']

export function isArtifactTheme(value: unknown): value is ArtifactTheme {
  return value === 'light' || value === 'dark'
}

/** The colour tokens' names, without the `--art-` prefix. */
export const ARTIFACT_COLOR_TOKEN_NAMES = [
  'paper',
  'well',
  'ink',
  'ink-muted',
  'rule',
  'accent',
  'accent-ink',
  'accent-soft',
  'focus',
  'danger',
  'danger-soft',
  'skeleton',
  'chart-1',
  'chart-2',
  'chart-3',
  'chart-4',
  'chart-5',
  'chart-6',
  'chart-7',
  'chart-8',
  'shadow-sm',
  'shadow-md',
] as const

export type ArtifactColorToken = (typeof ARTIFACT_COLOR_TOKEN_NAMES)[number]

/** How many colours the chart palette has. */
export const ARTIFACT_CHART_PALETTE_SIZE = 8

/** Every colour token, per theme. Chart colours are at least 3:1 against paper. */
export const ARTIFACT_COLOR_TOKENS: Readonly<Record<ArtifactTheme, Readonly<Record<ArtifactColorToken, string>>>> = {
  light: {
    paper: '#fbfcfb',
    well: '#f0f3f2',
    ink: '#172120',
    'ink-muted': '#55615e',
    rule: '#d6dedb',
    accent: '#0b6b63',
    'accent-ink': '#ffffff',
    'accent-soft': '#e0efec',
    focus: '#0b6b63',
    danger: '#a3271c',
    'danger-soft': '#fbe9e6',
    skeleton: '#e6ebe9',
    'chart-1': '#0b6b63',
    'chart-2': '#b14a12',
    'chart-3': '#3657b0',
    'chart-4': '#866600',
    'chart-5': '#9a3567',
    'chart-6': '#2e7a33',
    'chart-7': '#6a54a3',
    'chart-8': '#5b6866',
    'shadow-sm': '0 1px 2px rgb(18 33 31 / 0.06), 0 1px 3px rgb(18 33 31 / 0.08)',
    'shadow-md': '0 4px 12px rgb(18 33 31 / 0.08), 0 2px 4px rgb(18 33 31 / 0.06)',
  },
  dark: {
    paper: '#121716',
    well: '#1a2120',
    ink: '#e5ecea',
    'ink-muted': '#9eaca9',
    rule: '#2e3836',
    accent: '#5cc3b6',
    'accent-ink': '#0a1312',
    'accent-soft': '#173330',
    focus: '#5cc3b6',
    danger: '#ff8f80',
    'danger-soft': '#3a1714',
    skeleton: '#222b29',
    'chart-1': '#5cc3b6',
    'chart-2': '#f08c58',
    'chart-3': '#8eaaff',
    'chart-4': '#e1b844',
    'chart-5': '#e783b6',
    'chart-6': '#74cc78',
    'chart-7': '#b9a6f2',
    'chart-8': '#a4b1ae',
    'shadow-sm': '0 1px 2px rgb(0 0 0 / 0.4), 0 1px 3px rgb(0 0 0 / 0.45)',
    'shadow-md': '0 4px 12px rgb(0 0 0 / 0.45), 0 2px 4px rgb(0 0 0 / 0.4)',
  },
}

/** Type, spacing, radii and motion: the same in both themes. */
export const ARTIFACT_STATIC_TOKENS: Readonly<Record<string, string>> = {
  'font-display': '"Fraunces", Georgia, "Times New Roman", serif',
  'font-text': '"IBM Plex Sans", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  'font-mono': '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace',
  'size-1': '32px',
  'size-2': '22px',
  'size-3': '17px',
  'size-4': '15px',
  'size-5': '13px',
  leading: '1.6',
  'leading-tight': '1.25',
  measure: '680px',
  'space-half': '4px',
  'space-1': '8px',
  'space-2': '16px',
  'space-3': '24px',
  'space-4': '32px',
  'space-5': '40px',
  'space-6': '48px',
  'space-7': '56px',
  'space-8': '64px',
  'radius-sm': '4px',
  'radius-md': '6px',
  'radius-lg': '10px',
  duration: '150ms',
  ease: 'cubic-bezier(0.2, 0, 0, 1)',
}

/** The kit stylesheets that hold the three faces the tokens name. */
export const ARTIFACT_FONT_FILES = ['fonts/fraunces.css', 'fonts/ibm-plex-sans.css', 'fonts/ibm-plex-mono.css'] as const

/** The chart palette of a theme, in order: what a renderer hands a chart library. */
export function artifactChartColors(theme: ArtifactTheme): string[] {
  return Array.from({ length: ARTIFACT_CHART_PALETTE_SIZE }, (_, index) => ARTIFACT_COLOR_TOKENS[theme][`chart-${index + 1}` as ArtifactColorToken])
}

/** `var(--art-<name>)`, for inline styles and chart options that take a CSS value. */
export function artVar(name: ArtifactColorToken | keyof typeof ARTIFACT_STATIC_TOKENS): string {
  return `var(--art-${name})`
}

/**
 * The base classes, written with tokens only. `.art-document` is a document's look (doc renderer, pages
 * that link the theme); `.art-table` a sheet's grid; `.art-slide` one 16:9 slide; `.art-chrome` the title
 * block (ArtifactChrome); `.art-state` a designed state (ArtifactState); `.art-skeleton-bar` a loading bar.
 */
const BASE_CSS = `/* The document look: add class="art-document" to a body or a renderer's root. */
.art-document {
\tbackground: var(--art-paper);
\tcolor: var(--art-ink);
\tfont-family: var(--art-font-text);
\tfont-size: var(--art-size-4);
\tline-height: var(--art-leading);
}
.art-document .art-measure {
\tmax-width: var(--art-measure);
\tmargin-inline: auto;
}
.art-document h1 {
\tfont: 600 var(--art-size-1) / var(--art-leading-tight) var(--art-font-display);
\ttext-wrap: balance;
\tmargin: 0 0 var(--art-space-2);
}
.art-document h2 {
\tfont: 600 var(--art-size-2) / var(--art-leading-tight) var(--art-font-text);
\ttext-wrap: balance;
\tmargin: var(--art-space-4) 0 var(--art-space-1);
}
.art-document h3 {
\tfont: 600 var(--art-size-3) / var(--art-leading-tight) var(--art-font-text);
\tmargin: var(--art-space-3) 0 var(--art-space-1);
}
.art-document p,
.art-document ul,
.art-document ol {
\tmargin: 0 0 var(--art-space-2);
}
.art-document blockquote {
\tmargin: 0 0 var(--art-space-2);
\tpadding: var(--art-space-1) var(--art-space-2);
\tbackground: var(--art-well);
\tborder-radius: var(--art-radius-md);
\tcolor: var(--art-ink-muted);
}
.art-document hr {
\tborder: 0;
\tborder-top: 1px solid var(--art-rule);
\tmargin: var(--art-space-4) 0;
}
.art-document small,
.art-document .art-caption {
\tfont-size: var(--art-size-5);
\tcolor: var(--art-ink-muted);
}
.art-document code,
.art-document pre {
\tfont-family: var(--art-font-mono);
\tfont-size: var(--art-size-5);
}
.art-document :not(pre) > code {
\tbackground: var(--art-well);
\tborder-radius: var(--art-radius-sm);
\tpadding: 1px var(--art-space-half);
}
.art-document pre {
\tbackground: var(--art-well);
\tborder: 1px solid var(--art-rule);
\tborder-radius: var(--art-radius-md);
\tpadding: var(--art-space-2);
\toverflow-x: auto;
\toverscroll-behavior-x: contain;
}
.art-document a {
\tcolor: var(--art-accent);
\ttext-underline-offset: 2px;
}
.art-document :focus-visible,
.art-chrome :focus-visible,
.art-state :focus-visible {
\toutline: 2px solid var(--art-focus);
\toutline-offset: 2px;
}

/* A sheet: a grid of cells. Figures go in td.num. */
.art-table {
\tborder-collapse: collapse;
\twidth: 100%;
\tfont-family: var(--art-font-text);
\tfont-size: var(--art-size-5);
\tcolor: var(--art-ink);
\tbackground: var(--art-paper);
}
.art-table th,
.art-table td {
\tborder: 1px solid var(--art-rule);
\tpadding: var(--art-space-half) var(--art-space-1);
\ttext-align: left;
\tvertical-align: top;
}
.art-table thead th {
\tbackground: var(--art-well);
\tfont-weight: 600;
}
.art-table th[scope="row"] {
\tbackground: var(--art-well);
\tcolor: var(--art-ink-muted);
\tfont-weight: 500;
}
.art-table td.num,
.art-table th.num {
\ttext-align: right;
\tfont-variant-numeric: tabular-nums;
}

/* A slide: 16:9, the title in the display face. */
.art-slide {
\taspect-ratio: 16 / 9;
\tbox-sizing: border-box;
\tdisplay: flex;
\tflex-direction: column;
\tjustify-content: center;
\tgap: var(--art-space-2);
\tpadding: var(--art-space-6) var(--art-space-8);
\tbackground: var(--art-paper);
\tcolor: var(--art-ink);
\tborder: 1px solid var(--art-rule);
\tborder-radius: var(--art-radius-md);
\tbox-shadow: var(--art-shadow-sm);
\tfont-family: var(--art-font-text);
\tfont-size: var(--art-size-3);
\tline-height: var(--art-leading);
}
.art-slide .art-slide-kicker {
\tcolor: var(--art-accent);
\tfont-size: var(--art-size-5);
\tfont-weight: 600;
\tletter-spacing: 0.04em;
\ttext-transform: uppercase;
}
.art-slide h1,
.art-slide h2 {
\tfont: 600 var(--art-size-1) / var(--art-leading-tight) var(--art-font-display);
\tmargin: 0;
\ttext-wrap: balance;
}
.art-slide ul {
\tmargin: 0;
\tpadding-left: var(--art-space-3);
}

/* The document chrome: type icon, title, byline, optional summary. */
.art-chrome {
\tdisplay: flex;
\talign-items: flex-start;
\tgap: var(--art-space-2);
\tpadding: var(--art-space-2) var(--art-space-3);
\tbackground: var(--art-paper);
\tcolor: var(--art-ink);
\tfont-family: var(--art-font-text);
\tborder-bottom: 1px solid var(--art-rule);
}
.art-chrome-icon {
\tdisplay: inline-flex;
\talign-items: center;
\tjustify-content: center;
\tflex: none;
\twidth: var(--art-space-5);
\theight: var(--art-space-5);
\tborder-radius: var(--art-radius-md);
\tbackground: var(--art-accent-soft);
\tcolor: var(--art-accent);
}
.art-chrome-icon svg {
\twidth: 20px;
\theight: 20px;
}
.art-chrome-text {
\tmin-width: 0;
\tflex: 1;
}
.art-chrome-title {
\tmargin: 0;
\tfont: 600 var(--art-size-2) / var(--art-leading-tight) var(--art-font-display);
\toverflow-wrap: anywhere;
}
.art-chrome-byline {
\tmargin: var(--art-space-half) 0 0;
\tfont-size: var(--art-size-5);
\tcolor: var(--art-ink-muted);
}
.art-chrome-summary {
\tmargin: var(--art-space-1) 0 0;
\tfont-size: var(--art-size-4);
\tline-height: var(--art-leading);
\tcolor: var(--art-ink-muted);
\tmax-width: var(--art-measure);
}
.art-chrome-actions {
\tdisplay: flex;
\tflex: none;
\tgap: var(--art-space-1);
\talign-items: center;
}

/* Designed states: loading, invalid, empty, too large. Never a blank frame. */
.art-state {
\tbox-sizing: border-box;
\tdisplay: flex;
\tflex-direction: column;
\tgap: var(--art-space-1);
\twidth: 100%;
\tmin-height: 100%;
\tpadding: var(--art-space-4) var(--art-space-3);
\tbackground: var(--art-paper);
\tcolor: var(--art-ink);
\tfont-family: var(--art-font-text);
\tfont-size: var(--art-size-4);
\tline-height: var(--art-leading);
}
.art-state[data-art-state="empty"],
.art-state[data-art-state="too-large"] {
\talign-items: center;
\tjustify-content: center;
\ttext-align: center;
}
.art-state-icon {
\tdisplay: inline-flex;
\tcolor: var(--art-ink-muted);
}
.art-state[data-art-state="invalid"] .art-state-icon {
\tcolor: var(--art-danger);
}
.art-state-title {
\tmargin: 0;
\tfont-size: var(--art-size-3);
\tfont-weight: 600;
}
.art-state-body {
\tmargin: 0;
\tmax-width: var(--art-measure);
\tcolor: var(--art-ink-muted);
}
.art-state-error {
\tmargin: 0;
\tpadding: var(--art-space-1) var(--art-space-2);
\tbackground: var(--art-danger-soft);
\tcolor: var(--art-ink);
\tborder-radius: var(--art-radius-md);
\tfont-size: var(--art-size-5);
\toverflow-wrap: anywhere;
}
.art-state-source {
\tmargin: var(--art-space-1) 0 0;
\tmax-height: 320px;
\toverflow: auto;
\toverscroll-behavior-x: contain;
\tpadding: var(--art-space-2);
\tbackground: var(--art-well);
\tcolor: var(--art-ink);
\tborder: 1px solid var(--art-rule);
\tborder-radius: var(--art-radius-md);
\tfont: var(--art-size-5) / var(--art-leading) var(--art-font-mono);
\twhite-space: pre-wrap;
\toverflow-wrap: anywhere;
}
.art-state-actions {
\tdisplay: flex;
\tflex-wrap: wrap;
\tgap: var(--art-space-1);
\tmargin-top: var(--art-space-1);
}
.art-skeleton {
\tdisplay: flex;
\tflex-direction: column;
\tgap: var(--art-space-2);
\twidth: 100%;
\tmax-width: var(--art-measure);
}
.art-skeleton-bar {
\theight: var(--art-space-2);
\tbackground: var(--art-skeleton);
\tborder-radius: var(--art-radius-sm);
\tanimation: art-shimmer 1.2s ease-in-out infinite;
}
.art-skeleton-bar[data-size="title"] {
\theight: var(--art-space-4);
\twidth: 60%;
}
.art-skeleton-bar[data-size="short"] {
\twidth: 40%;
}

/* Motion: 150 ms fades and lifts, none under reduced motion. */
@keyframes art-fade-in {
\tfrom {
\t\topacity: 0;
\t}
\tto {
\t\topacity: 1;
\t}
}
@keyframes art-lift-in {
\tfrom {
\t\topacity: 0;
\t\ttransform: translateY(4px);
\t}
\tto {
\t\topacity: 1;
\t\ttransform: none;
\t}
}
@keyframes art-shimmer {
\t0%,
\t100% {
\t\topacity: 1;
\t}
\t50% {
\t\topacity: 0.55;
\t}
}
.art-fade-in {
\tanimation: art-fade-in var(--art-duration) var(--art-ease) both;
}
.art-lift-in {
\tanimation: art-lift-in var(--art-duration) var(--art-ease) both;
}
@media (prefers-reduced-motion: reduce) {
\t.art-fade-in,
\t.art-lift-in,
\t.art-skeleton-bar {
\t\tanimation: none;
\t}
}
`

function declarations(values: Readonly<Record<string, string>>, indent: string): string {
  return Object.entries(values)
    .map(([name, value]) => `${indent}--art-${name}: ${value};`)
    .join('\n')
}

function themeBlock(selector: string, theme: ArtifactTheme, indent = ''): string {
  const inner = `${indent}\t`
  return `${indent}${selector} {\n${inner}color-scheme: ${theme};\n${declarations(ARTIFACT_COLOR_TOKENS[theme], inner)}\n${indent}}`
}

const HEADER = `/*
 * Artifact design tokens (ART-12, #245): one look for every artifact type, in light and dark.
 *
 * GENERATED from packages/shared/src/artifacts/design-tokens.ts by \`bun run artifacts:theme\`; edit that
 * file, not this one (a test fails when they differ).
 *
 * Claude's page-contract shape: light values on :root, dark values under
 * @media (prefers-color-scheme: dark) guarded by :root:not([data-theme="light"]), and again under
 * :root[data-theme="dark"]. A page or export links it as kit:artifact-theme.css; the app uses the
 * data-art-theme scoped copy of the same tokens.
 */`

/** The page-contract stylesheet: `packages/ui/src/styles/artifact-theme.css` and `kit:artifact-theme.css`. */
export function artifactThemeCss(): string {
  return [
    HEADER,
    '',
    themeBlock(':root', 'light'),
    '',
    `@media (prefers-color-scheme: dark) {\n${themeBlock(':root:not([data-theme="light"])', 'dark', '\t')}\n}`,
    '',
    themeBlock(':root[data-theme="dark"]', 'dark'),
    '',
    `/* Type, spacing, radii and motion: the same in both themes. */\n:root {\n${declarations(ARTIFACT_STATIC_TOKENS, '\t')}\n}`,
    '',
    BASE_CSS,
  ].join('\n')
}

/**
 * The same tokens for the app's own document: only an element with `data-art-theme="light"` or `"dark"`
 * (and what is inside it) gets them, so the app's `:root` theme is left alone.
 */
export function artifactScopedThemeCss(): string {
  return [
    themeBlock('[data-art-theme="light"]', 'light'),
    themeBlock('[data-art-theme="dark"]', 'dark'),
    `[data-art-theme] {\n${declarations(ARTIFACT_STATIC_TOKENS, '\t')}\n}`,
    BASE_CSS,
  ].join('\n')
}

// ---------------------------------------------------------------------------
// Colour maths, for the contrast and avoid-list checks
// ---------------------------------------------------------------------------

/** `#rgb` or `#rrggbb` as 0-255 channels, or undefined. */
export function parseHexColor(hex: string): [number, number, number] | undefined {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return undefined
  const digits = match[1]!.length === 3 ? [...match[1]!].map(d => d + d).join('') : match[1]!
  return [0, 2, 4].map(at => parseInt(digits.slice(at, at + 2), 16)) as [number, number, number]
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const channel = (value: number) => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** WCAG contrast ratio of two hex colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const ca = parseHexColor(a)
  const cb = parseHexColor(b)
  if (!ca || !cb) throw new Error(`not a hex colour: ${ca ? b : a}`)
  const [hi, lo] = [relativeLuminance(ca), relativeLuminance(cb)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** Hue (0-360), saturation and lightness (0-1) of a hex colour. */
export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const rgb = parseHexColor(hex)
  if (!rgb) throw new Error(`not a hex colour: ${hex}`)
  const [r, g, b] = rgb.map(v => v / 255) as [number, number, number]
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : max === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60
  return { h, s, l }
}
