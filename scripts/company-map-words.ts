#!/usr/bin/env bun
/**
 * PRV-5 (#2480): one word for one thing in everything that belongs to the company map. The list is a page for people, docs/cloud/company-map-words.md: its tables
 * say the word in English and in German, and which words nobody writes in its place. This program reads those tables and looks at the texts of the app whose key
 * has a part `companyMap`, and at each guide whose name begins with `company-map`.
 *
 *   bun scripts/company-map-words.ts      # what is not right, with its place
 *
 * scripts/__tests__/company-map-words.test.ts runs it with every push (`bun run test:guards`).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const WORDS_PAGE = 'docs/cloud/company-map-words.md'
export type MapLanguage = 'en' | 'de'

export interface MapWord {
  /** The word that everybody writes. Several forms stand behind each other: "leads, leading". */
  word: string
  /** What nobody writes in its place. */
  not: string[]
}

export interface MapWords {
  en: MapWord[]
  de: MapWord[]
  /** Phrases that hold a word nobody writes, and mean something else. */
  fine: string[]
}

export interface WrongWord {
  /** A key of the texts with its language, or a file with its line. */
  place: string
  found: string
  write: string
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim())
const list = (cell: string) => cell.split(',').map((one) => one.trim()).filter(Boolean)

/** The tables of the page whose head has "English", "Not", "German" and "Nicht", and the list under "Right as it is". */
export function readMapWords(page: string): MapWords {
  const words: MapWords = { en: [], de: [], fine: [] }
  const lines = page.split(/\r?\n/)
  let isTable = false
  let isFine = false
  for (const line of lines) {
    if (line.startsWith('## ')) isFine = line === '## Right as it is'
    if (isFine && line.startsWith('- ')) words.fine.push(...[...line.matchAll(/`([^`]+)`/g)].map(([, phrase]) => phrase!))
    if (!line.startsWith('|')) {
      isTable = false
      continue
    }
    const row = cells(line)
    if (row[0] === 'English') isTable = row[1] === 'Not' && row[2] === 'German' && row[3] === 'Nicht'
    else if (isTable && !/^-+$/.test(row[0]!)) {
      words.en.push({ word: row[0]!, not: list(row[1]!) })
      words.de.push({ word: row[2]!, not: list(row[3]!) })
    }
  }
  return words
}

const escaped = (text: string) => text.replaceAll(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`)
/** The endings with which a word still is the same one: "metrics", "Metriken". */
const ENDINGS: Record<MapLanguage, string> = { en: '(?:s|es|d|ed)?', de: '(?:e|en|n|er|es|s|em|t|te|ten)?' }
const wholeWord = (word: string, language: MapLanguage) => {
  const forms = language === 'en' && word.endsWith('y') ? `${escaped(word.slice(0, -1))}(?:y|ies|ied)` : `${escaped(word)}${ENDINGS[language]}`
  return new RegExp(String.raw`(?<![\p{L}\p{N}_-])${forms}(?![\p{L}\p{N}_-])`, 'giu')
}

/** The words of one text that stand in the list of those that nobody writes, with what to write. */
export function wrongWords(text: string, words: MapWords, language: MapLanguage): Array<{ found: string; write: string }> {
  // A phrase that is right, a value of the text, a tag and an address say nothing about our words.
  let left = text.replaceAll(/\{\{[^}]+\}\}|<[^>]+>|https?:\/\/\S+/g, ' … ')
  for (const phrase of words.fine) left = left.replaceAll(new RegExp(escaped(phrase), 'giu'), ' … ')
  const found: Array<{ found: string; write: string }> = []
  for (const { word, not } of words[language]) {
    for (const wrong of not) for (const [hit] of left.matchAll(wholeWord(wrong, language))) found.push({ found: hit, write: word })
  }
  return found
}

/** What people read of a guide: no code, and of a link only its words. Lines stay where they are. */
export function proseOf(markdown: string): string {
  const keepLines = (text: string) => text.replaceAll(/[^\n]/g, ' ')
  return markdown
    .replaceAll(/```[\s\S]*?```/g, keepLines)
    .replaceAll(/<!--[\s\S]*?-->/g, keepLines)
    .replaceAll(/`[^`\n]*`/g, ' … ')
    .replaceAll(/\]\([^)\s]*\)/g, '] ')
}

const LOCALES: Array<{ path: string; language: MapLanguage }> = [
  { path: 'packages/shared/src/i18n/locales/en.json', language: 'en' },
  { path: 'packages/shared/src/i18n/locales/de.json', language: 'de' },
  { path: 'apps/agent-console/src/i18n/locales/en.json', language: 'en' },
  { path: 'apps/agent-console/src/i18n/locales/de.json', language: 'de' },
]
const GUIDE_FOLDERS = ['docs/cloud', 'docs/agents', 'docs/specs', 'docs/runbooks', 'packages/agent-resources/resources/docs']

export const isMapKey = (key: string) => key.split('.').includes('companyMap')

/** The guides of the map. The list itself names every wrong word, and is no guide. */
export function mapGuides(root: string): string[] {
  return GUIDE_FOLDERS.filter((folder) => existsSync(join(root, folder)))
    .flatMap((folder) => readdirSync(join(root, folder)).filter((name) => /^company-map.*\.md$/.test(name)).map((name) => `${folder}/${name}`))
    .filter((path) => path !== WORDS_PAGE)
    .sort()
}

export function wrongWordsOfTheMap(root: string): WrongWord[] {
  const words = readMapWords(readFileSync(join(root, WORDS_PAGE), 'utf8'))
  const found: WrongWord[] = []
  for (const { path, language } of LOCALES) {
    const texts = JSON.parse(readFileSync(join(root, path), 'utf8')) as Record<string, string>
    for (const [key, text] of Object.entries(texts)) {
      if (isMapKey(key)) found.push(...wrongWords(text, words, language).map((one) => ({ place: `${path}: ${key}`, ...one })))
    }
  }
  for (const path of mapGuides(root)) {
    for (const [at, line] of proseOf(readFileSync(join(root, path), 'utf8')).split('\n').entries()) {
      found.push(...wrongWords(line, words, 'en').map((one) => ({ place: `${path}:${at + 1}`, ...one })))
    }
  }
  return found
}

if (import.meta.main) {
  const found = wrongWordsOfTheMap(join(import.meta.dir, '..'))
  for (const { place, found: word, write } of found) console.log(`${place}: "${word}" is not in the list of words, write "${write}"`)
  console.log(found.length === 0 ? `Every text of the company map keeps to ${WORDS_PAGE}.` : `${found.length} words to change (${WORDS_PAGE}).`)
  process.exit(found.length === 0 ? 0 : 1)
}
