/**
 * EVR-5: what the tool that translates (`scripts/i18n/translate.ts`), its check and the web build know about a translation: its texts with their plural forms, and from
 * which English text each one was made (`made-from.json`). Programs only: no page loads this (docs/translations.md).
 */
import { createHash } from 'node:crypto'
import { TRANSLATED_LANGUAGES, type TranslatedLanguage } from './app-languages.ts'
import { pluralForms, pluralOf, withoutPlural } from './translation-check.ts'

export type Messages = Record<string, string>

/** One text, or the forms of one plural. `english` has the English forms that there are. */
export interface Item {
  /** The key, for a plural without its form. */
  key: string
  english: Record<string, string>
  isPlural: boolean
}
/** The key of a form: `''` is a text without forms. */
export const keyOf = (item: Pick<Item, 'key'>, form: string) => (form === '' ? item.key : `${item.key}_${form}`)

export function itemsOf(english: Messages, keys: Iterable<string>): Item[] {
  const items = new Map<string, Item>()
  for (const key of keys) {
    const base = withoutPlural(key)
    if (pluralOf(key) !== null && english[`${base}_one`] !== undefined && english[`${base}_other`] !== undefined) {
      if (items.has(base)) continue
      const forms = ['zero', 'one', 'other'].filter((form) => english[`${base}_${form}`] !== undefined)
      items.set(base, { key: base, isPlural: true, english: Object.fromEntries(forms.map((form) => [form, english[`${base}_${form}`]!])) })
    } else items.set(key, { key, isPlural: false, english: { '': english[key]! } })
  }
  return [...items.values()].sort((a, b) => (a.key < b.key ? -1 : 1))
}
/** The forms that a language needs of an item. `zero` is asked for in every language where English has it. */
export const formsOf = (item: Item, language: TranslatedLanguage): string[] => (item.isPlural ? [...('zero' in item.english ? ['zero'] : []), ...pluralForms(language).filter((form) => form !== 'zero')] : [''])
/** Eight characters that say which English text it was. */
export const hashOf = (item: Item): string => createHash('sha256').update(JSON.stringify(item.english)).digest('hex').slice(0, 8)

/**
 * Which English text each translation was made from: `<hash>` for all languages, then `<language>:<hash>` for one that was made from another text, or `<language>:-` for one that has none.
 */
export class MadeFrom {
  private readonly of = new Map<string, Map<TranslatedLanguage, string>>()
  /** `file`: what `made-from.json` holds. */
  constructor(file: Readonly<Messages>) {
    for (const [key, line] of Object.entries(file)) {
      const [most = '', ...others] = line.split(' ')
      const hashes = new Map(TRANSLATED_LANGUAGES.map((language) => [language, most]))
      for (const other of others) {
        const at = other.lastIndexOf(':')
        hashes.set(other.slice(0, at) as TranslatedLanguage, other.slice(at + 1))
      }
      for (const [language, hash] of hashes) if (hash === '-') hashes.delete(language)
      this.of.set(key, hashes)
    }
  }
  get(language: TranslatedLanguage, key: string): string | null { return this.of.get(key)?.get(language) ?? null }
  set(language: TranslatedLanguage, key: string, hash: string): void { this.of.set(key, (this.of.get(key) ?? new Map<TranslatedLanguage, string>()).set(language, hash)) }
  /** Forgets the texts that are no longer in English. */
  keep(keys: ReadonlySet<string>): void { for (const key of this.of.keys()) if (!keys.has(key)) this.of.delete(key) }
  /** The texts that are, or were, translated. */
  keys(): string[] { return [...this.of.keys()] }
  toFile(): Messages {
    const lines: Messages = {}
    for (const [key, hashes] of this.of) {
      const counts = new Map<string, number>()
      for (const language of TRANSLATED_LANGUAGES) counts.set(hashes.get(language) ?? '-', (counts.get(hashes.get(language) ?? '-') ?? 0) + 1)
      const [most] = [...counts].sort((a, b) => b[1] - a[1] || (a[0] === '-' ? 1 : -1))[0]!
      const others = TRANSLATED_LANGUAGES.filter((language) => (hashes.get(language) ?? '-') !== most).map((language) => `${language}:${hashes.get(language) ?? '-'}`)
      if (hashes.size > 0) lines[key] = [most, ...others].join(' ')
    }
    return lines
  }
}
