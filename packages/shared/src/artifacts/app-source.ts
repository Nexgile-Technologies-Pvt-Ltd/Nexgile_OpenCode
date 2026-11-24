/**
 * The source rules of an `app` artifact (ART-67, #309). Pure and browser-safe: the content check, the
 * compiler (server-core `artifacts/app-build.ts`) and its worker all read them from here.
 *
 * An app is one TSX module with `export default function App()`. It imports only from the allowlist
 * (`react`, `lucide-react`, `recharts`, `@nexgile/ui`, `@nexgile/artifact`), each answered by a pinned
 * kit module (`artifactKitAppModuleOf`). A comment `@style <id>` at the top picks the design style its
 * page links (default Studio). Messages here are model-facing, so English.
 */

import { DESIGN_STYLE_IDS, getDesignStyle, type DesignStyleId } from './design-styles.ts'
import type { ArtifactContentCheck } from './content-checks.ts'

/** The five names an app may import from, as the guides and refusals name them. */
export const APP_IMPORT_ALLOWLIST = ['react', 'lucide-react', 'recharts', '@nexgile/ui', '@nexgile/artifact'] as const

/**
 * Every specifier an app's source may write: the allowlist plus the entry points of React it needs
 * (`react/jsx-runtime` for the automatic JSX transform, `react-dom` for portals, `react-dom/client`).
 */
export const APP_IMPORT_NAMES: readonly string[] = [...APP_IMPORT_ALLOWLIST, 'react/jsx-runtime', 'react-dom', 'react-dom/client']

/** The most an app's TSX may hold (the built page is held to the 5 MB version limit). */
export const APP_SOURCE_MAX_BYTES = 300 * 1024

/** The design style an app's page links when its source names none. */
export const APP_DEFAULT_STYLE: DesignStyleId = 'studio'

/** The allowlist as one phrase, for refusals. */
export const APP_ALLOWLIST_TEXT = APP_IMPORT_ALLOWLIST.map(name => `"${name}"`).join(', ')

/**
 * Why an app may not import `specifier`, or null when it may. `available` says whether this build's
 * kit has a module for it (an allowed name whose module has not shipped yet gets its own message).
 */
export function appImportRefusal(specifier: string, available: boolean): string | null {
  if (/^(?:\.{1,2}(?:\/|$)|\/|[A-Za-z]:[\\/]|file:)/.test(specifier)) {
    return `An app is one module: it cannot import the file "${specifier}". Put that code in this module, and import only from ${APP_ALLOWLIST_TEXT}.`
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(specifier) || specifier.startsWith('//')) {
    return `An app cannot import "${specifier}": nothing loads from the network. Import only from ${APP_ALLOWLIST_TEXT}.`
  }
  if (!APP_IMPORT_NAMES.includes(specifier)) {
    const subpath = APP_IMPORT_ALLOWLIST.find(name => specifier.startsWith(`${name}/`))
    const hint = subpath ? ` Import it from "${subpath}" itself.` : ' Write that part yourself with React, or use what these give.'
    return `"${specifier}" is not available to an app: an app imports only from ${APP_ALLOWLIST_TEXT}.${hint}`
  }
  if (!available) {
    return `"${specifier}" is allowed but not in this build of the app yet. Use ${APP_IMPORT_ALLOWLIST.filter(name => name !== specifier).map(name => `"${name}"`).join(', ')} for now.`
  }
  return null
}

/** One module an app's source names, where it names it (1-based line and column of its opening quote). */
export interface AppSourceImport {
  specifier: string
  line: number
  column: number
  /** `import type …` / `export type … from`: erased when compiled, so never loaded. */
  typeOnly: boolean
}

/** The source with its comments blanked (same length, line breaks kept), so a commented-out import is not read. */
function withoutComments(source: string): string {
  let out = ''
  let i = 0
  let quote: string | null = null
  while (i < source.length) {
    const char = source[i]!
    if (quote) {
      out += char
      if (char === '\\') {
        out += source[i + 1] ?? ''
        i += 2
        continue
      }
      if (char === quote) quote = null
      i++
      continue
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char
      out += char
      i++
      continue
    }
    if (char === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') {
        out += ' '
        i++
      }
      continue
    }
    if (char === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2)
      const stop = end < 0 ? source.length : end + 2
      for (; i < stop; i++) out += source[i] === '\n' ? '\n' : ' '
      continue
    }
    out += char
    i++
  }
  return out
}

const IMPORT_PATTERNS: readonly RegExp[] = [
  // import x from 'm', import { a } from 'm', import * as m from 'm', import type { T } from 'm'
  /\bimport\s+(type\s+)?[\w$*{}\s,]*?\bfrom\s*(['"])([^'"\n]+)\2/g,
  // import 'm'
  /\bimport\s*()(['"])([^'"\n]+)\2/g,
  // export { a } from 'm', export * from 'm', export type { T } from 'm'
  /\bexport\s+(type\s+)?(?:\*|\{[^}]*\})[\w$\s]*?\bfrom\s*(['"])([^'"\n]+)\2/g,
  // import('m'), require('m')
  /\b(?:import|require)\s*\(\s*()(['"])([^'"\n]+)\2/g,
]

/**
 * Every module an app's source names, in the order written. The compiler sees only the imports the
 * module uses (TypeScript drops an unused one), so the allowlist is also checked on what is written.
 */
export function appSourceImports(source: string): AppSourceImport[] {
  const text = withoutComments(source)
  const found: (AppSourceImport & { at: number })[] = []
  for (const pattern of IMPORT_PATTERNS) {
    pattern.lastIndex = 0
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      const specifier = match[3]!
      // At the opening quote, as the compiler's own errors point
      const at = match.index + match[0].lastIndexOf(match[2]! + specifier)
      if (found.some(item => item.at === at)) continue
      const before = text.slice(0, at)
      const line = before.split('\n').length
      found.push({ specifier, line, column: at - before.lastIndexOf('\n'), typeOnly: !!match[1], at })
    }
  }
  return found.sort((a, b) => a.at - b.at).map(({ at: _at, ...item }) => item)
}

/**
 * The page capability each hook of `@nexgile/artifact` needs (ART-70, #312). `useCapabilityError` needs
 * none: it only reads what the others were refused.
 */
export const APP_HOOK_CAPABILITIES = {
  useRows: 'db',
  useRow: 'db',
  useDownload: 'downloads',
  useProjectFiles: 'files',
  // ART-76
  useAi: 'ai',
} as const

export type AppHookCapability = (typeof APP_HOOK_CAPABILITIES)[keyof typeof APP_HOOK_CAPABILITIES]

/** The order a page's `nexgile-capabilities` meta names them in (the order of ARTIFACT_CAPABILITIES). */
const APP_CAPABILITY_ORDER: readonly AppHookCapability[] = ['downloads', 'db', 'files', 'ai']

/** `import … from '@nexgile/artifact'` and `export … from '@nexgile/artifact'`, with what they name. */
const ARTIFACT_MODULE_IMPORT = /\b(import|export)\s+(type\s+)?([\w$*{}\s,]*?)\s*\bfrom\s*(['"])@nexgile\/artifact\4/g

/**
 * The page capabilities an app's source asks for, from the hooks it imports from `@nexgile/artifact`
 * (`useRows`/`useRow` → `db`, `useDownload` → `downloads`, `useProjectFiles` → `files`, `useAi` → `ai`). The compiler
 * declares them in the built page (`<meta name="nexgile-capabilities">`), so an app never declares one
 * by hand. A namespace import (`import * as artifact`) or `export *` can reach every hook, so it asks for
 * all four; a type-only import asks for none. Asking only declares: each use is still asked of the
 * person at first use, as on an html page.
 */
export function appCapabilitiesOf(source: string): AppHookCapability[] {
  const text = withoutComments(source)
  const found = new Set<AppHookCapability>()
  const all = () => APP_CAPABILITY_ORDER.forEach(name => found.add(name))
  ARTIFACT_MODULE_IMPORT.lastIndex = 0
  for (let match = ARTIFACT_MODULE_IMPORT.exec(text); match; match = ARTIFACT_MODULE_IMPORT.exec(text)) {
    if (match[2]) continue
    const clause = match[3]!.trim()
    if (/^\*/.test(clause) || /,\s*\*/.test(clause)) {
      all()
      continue
    }
    const named = /\{([^}]*)\}/.exec(clause)?.[1] ?? ''
    for (const part of named.split(',')) {
      const words = part.trim().split(/\s+/)
      if (words[0] === 'type') continue
      const name = words[0] as keyof typeof APP_HOOK_CAPABILITIES
      if (Object.prototype.hasOwnProperty.call(APP_HOOK_CAPABILITIES, name)) found.add(APP_HOOK_CAPABILITIES[name])
    }
  }
  // import('@nexgile/artifact'): every hook is reachable
  if (/\bimport\s*\(\s*(['"])@nexgile\/artifact\1/.test(text)) all()
  return APP_CAPABILITY_ORDER.filter(name => found.has(name))
}

/** The `@style <id>` comment at the top of an app's source (before its first import or code), if any. */
export function appStyleDirective(source: string): string | undefined {
  // Only leading comments and blank lines count, so a string in the code never picks the style
  const head = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/.exec(source)?.[0] ?? ''
  return /@style\s+([A-Za-z][\w -]*?)\s*(?:\*\/|\n|$|\*)/.exec(head)?.[1]?.trim()
}

/** The design style an app's page links, or a refusal for a style the kit does not have. */
export function appStyleOf(source: string): { ok: true; style: DesignStyleId } | { ok: false; message: string } {
  const named = appStyleDirective(source)
  if (named === undefined) return { ok: true, style: APP_DEFAULT_STYLE }
  const style = getDesignStyle(named)
  if (style) return { ok: true, style: style.id }
  return { ok: false, message: `The app names the design style "${named}", which the kit does not have. Use one of ${DESIGN_STYLE_IDS.join(', ')} in the "@style" comment, or leave it out for ${APP_DEFAULT_STYLE}.` }
}

/**
 * What can be said about an app's source without compiling it: not empty, within 300 KB, a default
 * export, a known style. Syntax and imports are the compiler's, which gives their line and column.
 */
export function checkAppSource(source: string): ArtifactContentCheck {
  if (!source.trim()) return { ok: false, message: 'The app is empty: write one TSX module with `export default function App()`.' }
  const bytes = new TextEncoder().encode(source).length
  if (bytes > APP_SOURCE_MAX_BYTES) {
    return { ok: false, message: `The app's TSX is ${Math.ceil(bytes / 1024)} KB; an app holds at most ${APP_SOURCE_MAX_BYTES / 1024} KB of source. Move data out (a smaller sample, or rows the app reads) or simplify it.` }
  }
  if (/^\s*<(?:!doctype|html|head|body)\b/i.test(source)) {
    return { ok: false, message: 'This is an html page, not an app: an app is one TSX module with `export default function App()`. Make it with type "html", or write it as a React component.' }
  }
  if (!/\bexport\s+default\b|\bexport\s*\{[^}]*\bas\s+default\b/.test(source)) {
    return { ok: false, message: 'The app has no default export: write `export default function App() { … }` (the page draws that component).' }
  }
  const style = appStyleOf(source)
  return style.ok ? { ok: true } : style
}
