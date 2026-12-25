#!/usr/bin/env bun
/**
 * check-i18n-prefixes.ts — every locale key has an owner (FND-08).
 *
 * The prefix registry is `packages/shared/src/i18n/prefixes.ts`; the layout
 * rules are in `packages/shared/src/i18n/README.md`. Fails when:
 *   - a key's top-level prefix is not in TOP_LEVEL_PREFIXES;
 *   - a `specs.<group>` key uses a group not in SPECS_GROUPS;
 *   - a key uses a rejected `specs` group (`specs.items`: use `specs.workItems`);
 *   - a file of a new product (`apps/web/src`, `apps/platform-api/src`,
 *     `packages/spec-<name>/src`) references a key of a desktop-owned `specs`
 *     group that is not listed in SHARED_SPECS_KEYS;
 *   - a `web.*`, `cloud.*`, `studio.*` or Specs-product key is not named as a literal in
 *     any scanned folder (the coverage lint's folders) and is not covered by
 *     DYNAMIC_KEYS, or a DYNAMIC_KEYS entry names a file that does not exist;
 *     a context variant (`<key>_personalSpace`, KEY_CONTEXTS) counts as used
 *     when its base key is;
 *   - a context variant has no base key: i18next would never read it;
 *   - a non-test file under `apps/web/src`, `apps/platform-api/src` or
 *     `packages/app-ui/src` passes a `t(` result to `dangerouslySetInnerHTML`,
 *     `innerHTML`, `outerHTML` or `insertAdjacentHTML` (use `tHtml`).
 *
 * Each problem is printed with its rule and key (or file and line); exit 1
 * when there is any, 0 otherwise.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import {
  DESKTOP_LEAF_KEYS,
  DYNAMIC_KEYS,
  REJECTED_SPECS_GROUPS,
  SHARED_SPECS_KEYS,
  SPECS_GROUPS,
  TOP_LEVEL_PREFIXES,
  type KeyOwner,
} from '../packages/shared/src/i18n/prefixes'
import { KEY_CONTEXTS } from '../packages/shared/src/i18n/contexts'
import { SCAN_DIRS, walk } from './check-i18n-coverage'

const ROOT = resolve(import.meta.dir ?? new URL('.', import.meta.url).pathname, '..')
const EN_PATH = join(ROOT, 'packages/shared/src/i18n/locales/en.json')
const REGISTRY_FILE = 'packages/shared/src/i18n/prefixes.ts'

export type PrefixRule =
  | 'unknown-prefix'
  | 'unknown-specs-group'
  | 'rejected-specs-group'
  | 'desktop-specs-group'
  | 'unused-key'
  | 'orphan-variant'
  | 'stale-dynamic-key'
  | 'html-from-t'

export interface PrefixProblem {
  rule: PrefixRule
  message: string
  key?: string
  /** Relative to the root. */
  file?: string
  line?: number
}

export interface PrefixRegistry {
  topLevelPrefixes: Readonly<Record<string, KeyOwner>>
  specsGroups: Readonly<Record<string, KeyOwner>>
  desktopLeafKeys: readonly string[]
  sharedSpecsKeys: readonly string[]
  dynamicKeys: Readonly<Record<string, string>>
  rejectedSpecsGroups: Readonly<Record<string, string>>
  /** Words i18next's `context` may be (default: KEY_CONTEXTS): `<key>_<word>` is a variant of `<key>`. */
  keyContexts?: readonly string[]
}

export const DEFAULT_REGISTRY: PrefixRegistry = {
  topLevelPrefixes: TOP_LEVEL_PREFIXES,
  specsGroups: SPECS_GROUPS,
  desktopLeafKeys: DESKTOP_LEAF_KEYS,
  sharedSpecsKeys: SHARED_SPECS_KEYS,
  dynamicKeys: DYNAMIC_KEYS,
  rejectedSpecsGroups: REJECTED_SPECS_GROUPS,
  keyContexts: KEY_CONTEXTS,
}

/** Folders where the HTML rule applies. */
export const HTML_SCAN_DIRS: readonly string[] = ['apps/web/src', 'apps/platform-api/src', 'packages/app-ui/src']

/** Folders of the new products (rule: no new keys in desktop `specs` groups). `packages/spec-*` is expanded. */
export function newProductDirs(root: string): string[] {
  const dirs = ['apps/web/src', 'apps/platform-api/src']
  let packages: string[] = []
  try {
    packages = readdirSync(join(root, 'packages'))
  } catch {
    packages = []
  }
  for (const name of packages.sort()) {
    if (name.startsWith('spec-')) dirs.push(`packages/${name}/src`)
  }
  return dirs
}

export interface PrefixCheckOptions {
  root: string
  /** Every key of en.json. */
  keys: readonly string[]
  registry?: PrefixRegistry
  /** Where a literal counts as a use of a key (default: the coverage lint's folders). */
  scanDirs?: readonly string[]
  /** New-product folders (default: `newProductDirs(root)`). */
  productDirs?: readonly string[]
  /** Folders of the HTML rule (default: HTML_SCAN_DIRS). */
  htmlDirs?: readonly string[]
  /** Files (relative to the root) whose literals do not count as uses (default: the registry itself). */
  ignoreFiles?: readonly string[]
}

export interface PrefixCheckResult {
  problems: PrefixProblem[]
  keys: number
  filesScanned: number
}

const PLURAL_SUFFIX = /_(?:zero|one|two|few|many|other)$/

/**
 * The key a context variant stands in for: `a.b` for `a.b_personalSpace` and for `a.b_personalSpace_one`, with the
 * plural form kept (`a.b_one`). Undefined for a key that is not a variant.
 */
export function variantBaseOf(key: string, contexts: readonly string[]): string | undefined {
  const plural = key.match(PLURAL_SUFFIX)?.[0] ?? ''
  const stem = plural ? key.slice(0, -plural.length) : key
  for (const context of contexts) {
    const suffix = `_${context}`
    if (stem.endsWith(suffix) && stem.length > suffix.length) return stem.slice(0, -suffix.length) + plural
  }
  return undefined
}

/**
 * A quoted literal that looks like a dotted key: `'a.b'`, `"a.b.c"`, `` `a.b` ``.
 * Segments are letters, digits, `_` and `-` only, so a template literal with
 * a placeholder (a dynamic key, see DYNAMIC_KEYS) or code between two strings
 * never reads as a key.
 */
const KEY_LITERAL = /(['"`])((?:[\p{L}\p{N}_-]+\.)+[\p{L}\p{N}_-]+)\1/gu

interface Literal {
  key: string
  line: number
}

/** Dotted-key literals of a file with their line numbers (counted once, front to back). */
function keyLiterals(content: string): Literal[] {
  const out: Literal[] = []
  let line = 1
  let counted = 0
  KEY_LITERAL.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = KEY_LITERAL.exec(content)) !== null) {
    const key = match[2]
    if (!key) continue
    for (; counted < match.index; counted++) if (content.charCodeAt(counted) === 10) line++
    out.push({ key, line })
  }
  return out
}

/** The keys a file names as literals (no line numbers). */
function keyLiteralSet(content: string, into: Set<string>): void {
  KEY_LITERAL.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = KEY_LITERAL.exec(content)) !== null) {
    if (match[2]) into.add(match[2])
  }
}

function lineAt(content: string, index: number): number {
  let line = 1
  for (let i = 0; i < index; i++) if (content.charCodeAt(i) === 10) line++
  return line
}

function existingDirs(root: string, dirs: readonly string[]): string[] {
  return dirs.filter((dir) => {
    try {
      return statSync(join(root, dir)).isDirectory()
    } catch {
      return false
    }
  })
}

function filesUnder(root: string, dirs: readonly string[]): string[] {
  const files: string[] = []
  for (const dir of existingDirs(root, dirs)) walk(join(root, dir), files)
  return files
}

/** The group of a `specs.<group>…` key (`''` for `specs.`); `undefined` for keys outside `specs`. */
function specsGroupOf(key: string): string | undefined {
  const parts = key.split('.')
  return parts[0] === 'specs' ? (parts[1] ?? '') : undefined
}

/** Whether `key` is owned by a new product (web, cloud, studio or a Specs-product group). */
function isProductKey(key: string, registry: PrefixRegistry): boolean {
  const top = key.split('.')[0] ?? ''
  const owner = registry.topLevelPrefixes[top]
  if (top === 'specs') {
    if (registry.desktopLeafKeys.includes(key)) return false
    const group = specsGroupOf(key) ?? ''
    return Object.hasOwn(registry.specsGroups, group) && registry.specsGroups[group] === 'specs'
  }
  return Object.hasOwn(registry.topLevelPrefixes, top) && (owner === 'web' || owner === 'cloud' || owner === 'studio')
}

function coveredByDynamic(key: string, dynamicKeys: Readonly<Record<string, string>>): boolean {
  for (const pattern of Object.keys(dynamicKeys)) {
    if (pattern.endsWith('.*')) {
      if (key.startsWith(pattern.slice(0, -1))) return true
    } else if (pattern === key || pattern === key.replace(PLURAL_SUFFIX, '')) {
      return true
    }
  }
  return false
}

/** An HTML sink: React's prop or a DOM property/method that parses HTML. */
const HTML_SINK = /dangerouslySetInnerHTML|\.(?:inner|outer)HTML\s*=(?!=)|\.insertAdjacentHTML\s*\(/g
/** A call of a translation function: `t(`, `i18n.t(`, `props.t(`; not `tHtml(` or `format(`. */
const T_CALL = /(?<![A-Za-z0-9_$])t\(/

/** The text an HTML sink takes: React's `{{ __html: … }}` up to its closing braces, else the statement. */
function sinkWindow(content: string, index: number, sink: string): string {
  const rest = content.slice(index, index + 400)
  if (sink === 'dangerouslySetInnerHTML') {
    const end = rest.indexOf('}}')
    return end === -1 ? rest : rest.slice(0, end + 2)
  }
  const end = rest.search(/;|\n\s*\n/)
  return end === -1 ? rest : rest.slice(0, end)
}

export function checkI18nPrefixes(options: PrefixCheckOptions): PrefixCheckResult {
  const { root, keys } = options
  const registry = options.registry ?? DEFAULT_REGISTRY
  const scanDirs = options.scanDirs ?? SCAN_DIRS
  const productDirs = options.productDirs ?? newProductDirs(root)
  const htmlDirs = options.htmlDirs ?? HTML_SCAN_DIRS
  const ignore = new Set((options.ignoreFiles ?? [REGISTRY_FILE]).map((f) => join(root, f)))
  const problems: PrefixProblem[] = []
  const rel = (file: string) => relative(root, file).replace(/\\/g, '/')

  // 1–3: every key has a registered prefix and group.
  for (const key of keys) {
    const top = key.split('.')[0] ?? ''
    if (!Object.hasOwn(registry.topLevelPrefixes, top)) {
      problems.push({
        rule: 'unknown-prefix',
        key,
        message: `top-level prefix "${top}" is not registered in ${REGISTRY_FILE} (TOP_LEVEL_PREFIXES)`,
      })
      continue
    }
    const group = specsGroupOf(key)
    if (group === undefined || registry.desktopLeafKeys.includes(key)) continue
    if (Object.hasOwn(registry.rejectedSpecsGroups, group)) {
      problems.push({
        rule: 'rejected-specs-group',
        key,
        message: `the group "specs.${group}" is not used: use "specs.${registry.rejectedSpecsGroups[group]}"`,
      })
      continue
    }
    if (!Object.hasOwn(registry.specsGroups, group)) {
      problems.push({
        rule: 'unknown-specs-group',
        key,
        message: `the group "specs.${group}" is not registered in ${REGISTRY_FILE} (SPECS_GROUPS)`,
      })
    }
  }

  // 4: new products do not add keys to desktop-owned specs groups.
  const productFiles = filesUnder(root, productDirs)
  for (const file of productFiles) {
    const content = readFileSync(file, 'utf-8')
    for (const { key, line } of keyLiterals(content)) {
      const group = specsGroupOf(key)
      if (group === undefined) continue
      const isDesktopLeaf = registry.desktopLeafKeys.includes(key)
      const desktopGroup = Object.hasOwn(registry.specsGroups, group) && registry.specsGroups[group] === 'desktop'
      if (!isDesktopLeaf && !desktopGroup) continue
      if (registry.sharedSpecsKeys.includes(key)) continue
      problems.push({
        rule: 'desktop-specs-group',
        key,
        file: rel(file),
        line,
        message: isDesktopLeaf
          ? `"${key}" is a desktop key: add a key under a Specs-product group, or list it in SHARED_SPECS_KEYS to reuse it`
          : `"specs.${group}" is a desktop-owned group: add the key under a Specs-product group, or list it in SHARED_SPECS_KEYS to reuse it`,
      })
    }
  }

  // 5: web.*, cloud.* and Specs-product keys are used somewhere, or are dynamic.
  const scanFiles = filesUnder(root, scanDirs).filter((f) => !ignore.has(f))
  const used = new Set<string>()
  for (const file of scanFiles) keyLiteralSet(readFileSync(file, 'utf-8'), used)
  const contexts = registry.keyContexts ?? KEY_CONTEXTS
  const keySet = new Set(keys)
  const isUsed = (key: string) => used.has(key) || used.has(key.replace(PLURAL_SUFFIX, '')) || coveredByDynamic(key, registry.dynamicKeys)
  for (const key of keys) {
    const base = variantBaseOf(key, contexts)
    if (base !== undefined) {
      // A variant is read only through its base key: the base must exist (as it is, or as plural forms).
      const stem = base.replace(PLURAL_SUFFIX, '')
      if (!keySet.has(base) && !keySet.has(stem) && !(keySet.has(`${stem}_one`) && keySet.has(`${stem}_other`))) {
        problems.push({
          rule: 'orphan-variant',
          key,
          message: `this is a context variant of \`${base}\`, which is not a key: i18next reads a variant only in place of its base key`,
        })
        continue
      }
      if (isProductKey(key, registry) && (isUsed(key) || isUsed(base))) continue
    }
    if (!isProductKey(key, registry)) continue
    if (isUsed(key)) continue
    problems.push({
      rule: 'unused-key',
      key,
      message: 'no source file names this key as a literal: use it, remove it, or list it in DYNAMIC_KEYS with the file that builds it',
    })
  }
  for (const [pattern, file] of Object.entries(registry.dynamicKeys)) {
    if (!existsSync(join(root, file))) {
      problems.push({
        rule: 'stale-dynamic-key',
        key: pattern,
        file,
        message: `DYNAMIC_KEYS names "${file}" as the file that builds these keys, and it does not exist`,
      })
    }
  }

  // 6: translations never become HTML without escaping.
  const htmlFiles = filesUnder(root, htmlDirs)
  for (const file of htmlFiles) {
    const content = readFileSync(file, 'utf-8')
    HTML_SINK.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = HTML_SINK.exec(content)) !== null) {
      if (!T_CALL.test(sinkWindow(content, match.index, match[0]))) continue
      problems.push({
        rule: 'html-from-t',
        file: rel(file),
        line: lineAt(content, match.index),
        message: 't() output is plain text: do not parse it as HTML; use tHtml() from @nexgile/shared/i18n/html',
      })
    }
  }

  const filesScanned = new Set([...productFiles, ...scanFiles, ...htmlFiles]).size
  return { problems, keys: keys.length, filesScanned }
}

export function formatProblem(problem: PrefixProblem): string {
  const where = problem.file ? `${problem.file}${problem.line ? `:${problem.line}` : ''}` : ''
  const subject = [problem.key, where].filter(Boolean).join(' at ')
  return `[${problem.rule}] ${subject}\n  → ${problem.message}`
}

function main(): void {
  const en = JSON.parse(readFileSync(EN_PATH, 'utf-8')) as Record<string, string>
  const result = checkI18nPrefixes({ root: ROOT, keys: Object.keys(en) })
  if (result.problems.length === 0) {
    console.log(`i18n prefixes OK (${result.keys} keys, ${result.filesScanned} files scanned)`)
    return
  }
  console.error(`i18n prefix check failed: ${result.problems.length} problem(s)\n`)
  for (const problem of result.problems) console.error(`${formatProblem(problem)}\n`)
  console.error('Owners and layout: packages/shared/src/i18n/prefixes.ts and packages/shared/src/i18n/README.md')
  process.exit(1)
}

if (import.meta.main) main()
