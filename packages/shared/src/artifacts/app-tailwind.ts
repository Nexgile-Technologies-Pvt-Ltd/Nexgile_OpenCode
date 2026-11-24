/**
 * Tailwind classes in app artifacts (ART-71, #313). Pure and browser-safe: the theme the app compiler
 * hands Tailwind, the class names it reads from an app's source, and the table the guide and tests use.
 *
 * The compiler's worker (server-core `artifacts/app-tailwind.ts`) runs Tailwind v4's own `compile()` on
 * the candidates `appTailwindCandidates` finds, with `APP_TAILWIND_INPUT_CSS` as its stylesheet, and the
 * page shell puts the CSS after `kit:ui.css`. The spike (written up on the PR) measured 10 to 55 ms and
 * about 29 KB for a 400-line app; a prebuilt subset was 190 KB for the same app's classes with five
 * variants, and silently missed the rest.
 *
 * How it sits beside a design style and `ui.css`:
 *
 * - Theme values point at the style's tokens (`APP_TAILWIND_COLORS` and the fonts, radii and shadows
 *   below), declared `inline reference`: utilities read `var(--accent)` and friends directly and no
 *   theme variable of these names is written, so the twelve styles and their dark values just work.
 *   Tailwind's fixed palette (`bg-blue-500`, `bg-white`) stays Tailwind's own and does not follow a style.
 * - `dark:` matches the system preference unless the page says `data-theme="light"`, and
 *   `data-theme="dark"` on the root or an ancestor, the way the style sheets switch.
 * - Utilities are written outside any layer, after `ui.css`, so `px-8` beats a `ui-btn`'s padding and
 *   `mb-4` beats `.ui :where(h1)`'s margin (same specificity, later wins). Tailwind's theme defaults sit
 *   in `@layer theme`, so a style's own `--radius-md` or `--font-mono` (unlayered) always wins.
 * - Tailwind's reset (preflight) is added only to an app that uses Tailwind, in `@layer base`, so any
 *   `ui.css` rule (unlayered) wins over it and the components keep their look.
 */

/** Tailwind colour names → the style token (or mix of tokens) each one draws. */
export const APP_TAILWIND_COLORS: Readonly<Record<string, string>> = {
  // The names shadcn/ui and most models use
  background: 'var(--paper)',
  foreground: 'var(--ink)',
  card: 'var(--surface)',
  'card-foreground': 'var(--ink)',
  popover: 'var(--surface)',
  'popover-foreground': 'var(--ink)',
  primary: 'var(--accent)',
  'primary-foreground': 'var(--accent-ink)',
  secondary: 'var(--well)',
  'secondary-foreground': 'var(--ink)',
  muted: 'var(--well)',
  'muted-foreground': 'var(--ink-muted)',
  // shadcn's "accent" is a soft highlight ground; the style's strong accent is `primary`
  accent: 'var(--accent-soft)',
  'accent-foreground': 'var(--ink)',
  destructive: 'var(--bad)',
  'destructive-foreground': 'var(--accent-ink)',
  border: 'var(--rule)',
  // A form field's border, as ui.css mixes it (3:1 or more against the surface)
  input: 'color-mix(in srgb, var(--ink-muted) 80%, var(--surface))',
  ring: 'var(--focus)',
  // The style's own token names
  paper: 'var(--paper)',
  surface: 'var(--surface)',
  well: 'var(--well)',
  ink: 'var(--ink)',
  'ink-muted': 'var(--ink-muted)',
  rule: 'var(--rule)',
  'accent-soft': 'var(--accent-soft)',
  'accent-ink': 'var(--accent-ink)',
  'accent-2': 'var(--accent-2)',
  good: 'var(--good)',
  'good-soft': 'var(--good-soft)',
  warn: 'var(--warn)',
  'warn-soft': 'var(--warn-soft)',
  bad: 'var(--bad)',
  'bad-soft': 'var(--bad-soft)',
  focus: 'var(--focus)',
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`chart-${i + 1}`, `var(--chart-${i + 1})`])),
}

/** Fonts, radii and shadows → the style's tokens (Tailwind's names on the left). */
const APP_TAILWIND_THEME_VALUES: Readonly<Record<string, string>> = {
  '--font-sans': 'var(--font-text)',
  '--font-display': 'var(--font-display)',
  '--font-mono': 'var(--font-mono)',
  '--radius-sm': 'var(--radius-sm)',
  '--radius-md': 'var(--radius-md)',
  '--radius-lg': 'var(--radius-lg)',
  '--radius-xl': 'var(--radius-lg)',
  '--radius-2xl': 'calc(var(--radius-lg) * 1.25)',
  '--radius-3xl': 'calc(var(--radius-lg) * 1.5)',
  '--shadow-2xs': 'var(--shadow-sm)',
  '--shadow-xs': 'var(--shadow-sm)',
  '--shadow-sm': 'var(--shadow-sm)',
  '--shadow-md': 'var(--shadow-md)',
  '--shadow-lg': 'var(--shadow-lg)',
  '--shadow-xl': 'var(--shadow-lg)',
  '--shadow-2xl': 'var(--shadow-lg)',
}

/** Where the compiler finds Tailwind's own default theme and reset (it answers these two names only). */
export const APP_TAILWIND_THEME_IMPORT = 'tailwindcss/theme.css'
export const APP_TAILWIND_PREFLIGHT_IMPORT = 'tailwindcss/preflight.css'

/** The `dark:` variant: the system preference unless the page says light, or `data-theme="dark"`. */
const DARK_VARIANT = `@custom-variant dark {
  @media (prefers-color-scheme: dark) {
    &:where(:root:not([data-theme="light"]) *) {
      @slot;
    }
  }
  &:where([data-theme="dark"], [data-theme="dark"] *) {
    @slot;
  }
}`

/** The stylesheet Tailwind compiles an app's utilities from (no reset: see `APP_TAILWIND_PREFLIGHT_CSS`). */
export const APP_TAILWIND_INPUT_CSS = [
  `@import "${APP_TAILWIND_THEME_IMPORT}" layer(theme);`,
  '@theme inline reference {',
  ...Object.entries(APP_TAILWIND_COLORS).map(([name, value]) => `  --color-${name}: ${value};`),
  ...Object.entries(APP_TAILWIND_THEME_VALUES).map(([name, value]) => `  ${name}: ${value};`),
  '}',
  DARK_VARIANT,
  '@tailwind utilities;',
  '',
].join('\n')

/** The stylesheet of Tailwind's reset, in the `base` layer below everything else on the page. */
export const APP_TAILWIND_PREFLIGHT_CSS = `@layer theme, base;\n@import "${APP_TAILWIND_PREFLIGHT_IMPORT}" layer(base);\n`

/** Text between quotes or backticks: where JSX attributes, `cn(…)` arguments and class maps keep classes. */
const STRING_TEXT = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g

/**
 * The class names an app's source may use: every whitespace-separated word of its string literals and
 * template literals (JSX attribute values are strings), with `${…}` pieces split out. Tailwind ignores
 * a candidate that is no utility, so words that are not classes cost nothing; text between JSX tags is
 * not read, so prose ("a flex table") does not turn utilities on.
 */
export function appTailwindCandidates(source: string): string[] {
  const out = new Set<string>()
  for (const match of source.matchAll(STRING_TEXT)) {
    const text = match[0].slice(1, -1)
    for (const word of text.split(/[\s"'`]+|\$\{|\}/)) {
      if (!word) continue
      out.add(word)
      // `cn('a', cond && 'b')` style text inside a template piece: drop the punctuation around a class
      const trimmed = word.replace(/^[^\w!\-[@*]+|[^\w\])%!]+$/g, '')
      if (trimmed && trimmed !== word) out.add(trimmed)
    }
  }
  return [...out]
}

/** CSS made safe to sit inside `<style>`: a `</style` in it (from an arbitrary value) would end the element. */
export function styleTextOf(css: string): string {
  return css.replace(/<\/(style)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')
}
