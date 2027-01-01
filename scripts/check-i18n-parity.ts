#!/usr/bin/env bun
/**
 * check-i18n-parity.ts — CI-safe locale parity check.
 *
 * Verifies that no other locale has a key that en.json never had. A key that a locale
 * lacks is no mistake (EVR-5): the page shows English there, `bun run i18n:translate`
 * translates it, and `lint:i18n:translations` says how many there are. Plural
 * variants (`_zero` / `_one` / `_two` / `_few` / `_many` / `_other`) are
 * allowed to diverge from English because languages have different plural
 * rules (e.g. Polish needs `_few`, Japanese has no plural distinction).
 *
 * A locale file may therefore have an `X_few` key even if en.json only has
 * `X_one` / `X_other`, as long as the non-pluralized base exists in English.
 *
 * Whoever takes an English text out does not touch the other locales: what is left of it
 * there is only counted, the builds leave it out, and the next translation removes it.
 *
 * Exits 0 when no locale is broken; 1 with a diagnostic otherwise.
 *
 * Scope: this script intentionally only checks locale files under
 * `packages/shared/src/i18n/locales`. It does NOT scan source files: the
 * coverage lint (`check-i18n-coverage.ts`) checks that referenced keys exist
 * and the prefix lint (`check-i18n-prefixes.ts`) checks key owners and
 * unused product keys.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const LOCALES_DIR = resolve(
  import.meta.dir ?? new URL('.', import.meta.url).pathname,
  '..',
  'packages',
  'shared',
  'src',
  'i18n',
  'locales',
)

const PLURAL_SUFFIX = /_(?:zero|one|two|few|many|other)$/

const pluralBase = (key: string): string => key.replace(PLURAL_SUFFIX, '')
const isPluralKey = (key: string): boolean => PLURAL_SUFFIX.test(key)

type Locale = Record<string, string>

const loadLocale = (path: string): Locale =>
  JSON.parse(readFileSync(path, 'utf-8')) as Locale

const enPath = resolve(LOCALES_DIR, 'en.json')
const en = loadLocale(enPath)
const enKeys = new Set(Object.keys(en))
/** The texts that were translated, also those that are gone from English since. */
const madeFrom = loadLocale(resolve(LOCALES_DIR, '..', 'made-from.json'))

const localeFiles = readdirSync(LOCALES_DIR).filter(
  (f) => f.endsWith('.json') && f !== 'en.json',
)

const errors: string[] = []
for (const file of localeFiles.sort()) {
  const lang = file.replace('.json', '')
  const locale = loadLocale(resolve(LOCALES_DIR, file))
  const otherKeys = new Set(Object.keys(locale))

  const extra: string[] = []
  for (const key of otherKeys) {
    if (enKeys.has(key)) continue
    if (isPluralKey(key)) {
      const base = pluralBase(key)
      if (enKeys.has(`${base}_one`) && enKeys.has(`${base}_other`)) continue
      if (enKeys.has(base)) continue
    }
    extra.push(key)
  }

  if (extra.length) {
    const invented = extra.filter((key) => !(pluralBase(key) in madeFrom) && !(key in madeFrom))
    if (invented.length) errors.push(`${lang}.json: ${invented.length} keys that English never had (e.g. ${invented.slice(0, 3).join(', ')})`)
    if (extra.length > invented.length) console.log(`${lang}.json: ${extra.length - invented.length} texts that English no longer has; the next \`bun run i18n:translate ${lang}\` removes them`)
  }
}

if (errors.length) {
  console.error('i18n parity check failed:')
  for (const e of errors) console.error(`  ${e}`)
  process.exit(1)
}

console.log(`i18n parity OK (${localeFiles.length} locales, ${enKeys.size} English keys)`)
