#!/usr/bin/env bun
/**
 * EVR-5: every text of every language is held to its English one (`packages/shared/src/i18n/translation-check.ts`; docs/translations.md).
 *
 * Exits 1 for a translation that is wrong although it was made from today's English text, for a file that names a language nobody knows, and for a language that has no terms.
 * So does a name for the screen reader that leaves out the words on its button (`i18n/heard-names.ts`).
 * An English text that is new or has changed is no mistake of whoever wrote it: the page shows English, or the older translation while its variables fit. How many there are is
 * said here, and `bun run i18n:translate all` translates them.
 */
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import en from '../packages/shared/src/i18n/locales/en.json'
import terms from '../packages/shared/src/i18n/terms.json'
import { APP_LANGUAGES, TRANSLATED_LANGUAGES, type TranslatedLanguage } from '../packages/shared/src/i18n/app-languages'
import { problemsOf } from '../packages/shared/src/i18n/translation-check'
import { formsOf, hashOf, itemsOf, keyOf, type MadeFrom, type Messages } from '../packages/shared/src/i18n/translation-items'
import { readLocale, readMadeFrom } from './i18n/files'
import { nameProblem, namesOfPages } from './i18n/heard-names'
import { ROOT, scopeOf } from './i18n/scope'

export interface LanguageCheck { mistakes: string[]; missing: number; changed: number; texts: number }
export function checkLanguage(language: TranslatedLanguage, english: Messages, messages: Messages, madeFrom: MadeFrom, keys: Iterable<string>, names: ReadonlyMap<string, ReadonlySet<string>> = new Map()): LanguageCheck {
  const answer: LanguageCheck = { mistakes: [], missing: 0, changed: 0, texts: 0 }
  for (const item of itemsOf(english, keys)) {
    answer.texts++
    const forms = formsOf(item, language)
    const now = forms.filter((form) => messages[keyOf(item, form)] !== undefined)
    const from = madeFrom.get(language, item.key)
    // none: a person wrote it, because no translation was good enough
    if (from !== hashOf(item) && !(from === null && now.length === forms.length)) {
      if (now.length === 0) answer.missing++
      else answer.changed++
      continue
    }
    for (const form of forms) {
      const key = keyOf(item, form)
      const problems = problemsOf({ key, english: item.english[form] ?? item.english.other ?? item.english['']!, text: messages[key], language, forms: Object.values(item.english) })
      const unheard = messages[key] === undefined ? null : nameProblem(names, key, messages[key], messages)
      if (unheard) problems.push(unheard)
      if (problems.length > 0) answer.mistakes.push(`${language}: ${key}: ${problems.join(' ')}`)
    }
  }
  return answer
}

if (import.meta.main) {
  const english = en as Messages
  const mistakes: string[] = []
  for (const file of readdirSync(resolve(ROOT, 'packages/shared/src/i18n/locales'))) {
    const code = file.replace(/\.json$/, '')
    if (code !== 'en' && !Object.hasOwn(APP_LANGUAGES, code)) mistakes.push(`locales/${file}: app-languages.ts has no such language`)
  }
  const { keys } = scopeOf(english)
  const madeFrom = readMadeFrom()
  const names = namesOfPages(english)
  for (const language of TRANSLATED_LANGUAGES) {
    if (!Object.hasOwn(terms.languages, language)) mistakes.push(`${language}: terms.json does not say how it speaks`)
    const { mistakes: found, missing, changed, texts } = checkLanguage(language, english, readLocale(language), madeFrom, keys, names)
    mistakes.push(...found)
    console.log(`${language}: ${texts} texts, ${missing} not translated, ${changed} made from an older English text, ${found.length} wrong`)
  }
  if (mistakes.length > 0) {
    console.error(`\n${mistakes.length} mistakes:\n${mistakes.slice(0, 50).join('\n')}`)
    process.exit(1)
  }
}
