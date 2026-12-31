/**
 * `.nexgile/wiki.yaml` (docs/cloud/repository-wiki.md): what the people of a repository say about its wiki, beside their code. What
 * it says wins over the settings on the page.
 *
 *     audience: New colleagues
 *     language: de
 *     leave_out: [legacy/, "*.sql"]
 *     folder: docs/wiki
 *     pages:
 *       - overview
 *       - flows
 *       - title: How prices are made
 *         about: The rules for discounts, and who changes them
 *         files: [packages/pricing/]
 *
 * A mistake in it is said in words with its line, and the rest of the file holds: a run never stops for it. The texts are data. They
 * go to the model as what they are, the wish of whoever may change the repository.
 */
import { WIKI_LIMITS, WIKI_USUAL_PAGES, type WikiFile, type WikiUsualPage } from '@nexgile/platform-client'
import { parseIgnoreLines, pathMatches } from '@nexgile/shared/codebase-index/path-patterns'
import { LineCounter, parseDocument, isMap, isScalar, isSeq, type Node } from 'yaml'

export const WIKI_FILE = '.nexgile/wiki.yaml'
/** The other ending that people give such files. */
export const WIKI_FILES: readonly string[] = [WIKI_FILE, '.nexgile/wiki.yml']
export const WIKI_FILE_MAX_BYTES = 64 * 1024
/** Pages of one's own that a file can name. */
export const OWN_PAGES_MAX = 200
/** Where the Markdown files go. */
export const WIKI_FOLDER = 'docs/wiki'

const ABOUT_MAX_CHARS = 1_000
const PAGE_FILES_MAX = 50

export interface OwnPage {
  title: string
  about: string
  /** Files and folders that it is about; empty: the agent looks for them. */
  files: string[]
}

export interface FileSettings {
  audience?: string
  language?: string
  leftOut?: string[]
  /** In the order of the file. */
  pages?: Array<{ usual: WikiUsualPage } | { own: OwnPage }>
  folder?: string
}

const KEYS = ['audience', 'language', 'leave_out', 'pages', 'folder'] as const
const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/

/** A line in the syntax of `.gitignore`; null for one that leads out of the repository. */
export function cleanPattern(raw: string): string | null {
  const path = raw.trim().replace(/^\.\//, '')
  if (path === '' || path.length > WIKI_LIMITS.folderChars || /\p{Cc}/u.test(path) || path.split('/').includes('..')) return null
  return path
}

export function readWikiFile(text: string): { settings: FileSettings; file: WikiFile } {
  const settings: FileSettings = {}
  const mistakes: string[] = []
  const lines = new LineCounter()
  const wrong = (node: Node | null | undefined, words: string) => {
    const line = node?.range ? lines.linePos(node.range[0]).line : null
    if (mistakes.length < 20) mistakes.push(`${line === null ? '' : `Line ${line}: `}${words}`.slice(0, 400))
  }
  const answer = () => {
    const { audience, language, leftOut } = settings
    return { settings, file: { says: says(settings), ...(audience === undefined ? {} : { audience }), ...(language === undefined ? {} : { language }), ...(leftOut === undefined ? {} : { leftOut }), mistakes } }
  }
  // no aliases: a small file can otherwise become a huge one
  const doc = parseDocument(text, { lineCounter: lines, version: '1.2', schema: 'core', merge: false, uniqueKeys: true })
  const [error] = doc.errors
  if (error) {
    mistakes.push(`Line ${error.linePos?.[0].line ?? 1}: this is no YAML that can be read. The settings on the page hold.`)
    return answer()
  }
  if (doc.contents === null) return answer()
  if (!isMap(doc.contents)) {
    wrong(doc.contents as Node, `the file must have names and values, such as "audience: New colleagues".`)
    return answer()
  }
  const wordsOf = (node: unknown, max: number): string | null => {
    if (!isScalar(node) || (typeof node.value !== 'string' && typeof node.value !== 'number')) return null
    const words = String(node.value).replace(/\s+/g, ' ').trim()
    return words === '' || words.length > max || /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(words) ? null : words
  }
  const patternsOf = (node: unknown, name: string, max: number): string[] => {
    const nodes = isSeq(node) ? node.items : [node]
    const out: string[] = []
    for (const item of nodes) {
      const words = wordsOf(item, WIKI_LIMITS.folderChars)
      const path = words === null ? null : cleanPattern(words)
      if (path === null) wrong(item as Node, `"${name}" takes folders and files of this repository, such as "legacy/".`)
      else if (out.length < max) out.push(path)
      else {
        wrong(item as Node, `"${name}" takes at most ${max} of them.`)
        break
      }
    }
    return out
  }
  for (const pair of doc.contents.items) {
    const key = isScalar(pair.key) ? String(pair.key.value) : ''
    const at = pair.key as Node
    const value = pair.value
    switch (key) {
      case 'audience': {
        const words = wordsOf(value, WIKI_LIMITS.audienceChars)
        if (words === null) wrong(at, `"audience" takes a few words, at most ${WIKI_LIMITS.audienceChars} letters.`)
        else settings.audience = words
        break
      }
      case 'language': {
        const words = wordsOf(value, 35)
        if (words === null || !LANGUAGE.test(words)) wrong(at, '"language" takes the short name of a language, such as "de" or "pt-BR".')
        else settings.language = words
        break
      }
      case 'leave_out':
        settings.leftOut = patternsOf(value, 'leave_out', WIKI_LIMITS.leftOut)
        break
      case 'folder': {
        const words = wordsOf(value, WIKI_LIMITS.folderChars)
        const path = words === null ? null : cleanPattern(words)?.replace(/\/+$/, '')
        if (!path || /[*?[\]{}!]/.test(path) || path.split('/').some((part) => part === '.' || part.toLowerCase() === '.git')) wrong(at, '"folder" takes one folder of this repository, such as "docs/wiki".')
        else settings.folder = path
        break
      }
      case 'pages':
        settings.pages = pagesOf(value, wrong, wordsOf, patternsOf)
        if (settings.pages.length === 0) delete settings.pages
        break
      default:
        wrong(at, `"${key.slice(0, 60)}" is not known here. A file has ${KEYS.map((name) => `"${name}"`).join(', ')}.`)
    }
  }
  return answer()
}

function pagesOf(
  value: unknown,
  wrong: (node: Node | null | undefined, words: string) => void,
  wordsOf: (node: unknown, max: number) => string | null,
  patternsOf: (node: unknown, name: string, max: number) => string[],
): NonNullable<FileSettings['pages']> {
  const pages: NonNullable<FileSettings['pages']> = []
  if (!isSeq(value)) {
    wrong(value as Node, `"pages" takes a list, such as "- overview".`)
    return pages
  }
  const titles = new Set<string>()
  for (const item of value.items) {
    const node = item as Node
    if (isScalar(item)) {
      const name = String(item.value)
      const usual = WIKI_USUAL_PAGES.find((one) => one === name)
      if (!usual) wrong(node, `there is no usual page "${name.slice(0, 60)}". There are ${WIKI_USUAL_PAGES.join(', ')}; a page of your own has a "title".`)
      else if (!titles.has(usual)) {
        titles.add(usual)
        pages.push({ usual })
      }
      continue
    }
    if (!isMap(item)) {
      wrong(node, 'a page is the name of a usual one, or has a "title".')
      continue
    }
    const title = wordsOf(item.get('title', true), WIKI_LIMITS.titleChars)
    if (title === null) {
      wrong(node, 'a page of your own needs a "title".')
      continue
    }
    const about = item.has('about') ? wordsOf(item.get('about', true), ABOUT_MAX_CHARS) : ''
    if (about === null) wrong(node, `"about" takes a sentence, at most ${ABOUT_MAX_CHARS} letters.`)
    for (const pair of item.items) {
      const key = isScalar(pair.key) ? String(pair.key.value) : ''
      if (!['title', 'about', 'files'].includes(key)) wrong(pair.key as Node, `a page has no "${key.slice(0, 60)}", only "title", "about" and "files".`)
    }
    if (titles.has(`own:${title.toLowerCase()}`)) {
      wrong(node, `there are two pages "${title.slice(0, 100)}".`)
      continue
    }
    if (pages.filter((page) => 'own' in page).length >= OWN_PAGES_MAX) {
      wrong(node, `a file names at most ${OWN_PAGES_MAX} pages of its own.`)
      break
    }
    titles.add(`own:${title.toLowerCase()}`)
    pages.push({ own: { title, about: about ?? '', files: item.has('files') ? patternsOf(item.get('files', true), 'files', PAGE_FILES_MAX) : [] } })
  }
  return pages
}

function says(settings: FileSettings): WikiFile['says'] {
  return (['audience', 'language', 'leftOut', 'pages', 'folder'] as const).filter((key) => settings[key] !== undefined)
}

/** Whether a path is left out by patterns in the syntax of `.gitignore`: the last one that says something of it, or of a folder above it, decides. */
export function matcherOf(patterns: readonly string[]): (path: string) => boolean {
  const lines = parseIgnoreLines(patterns.join('\n')).reverse()
  if (lines.length === 0) return () => false
  const folders = new Map<string, boolean | null>()
  const said = (names: readonly string[], isFolder: boolean): boolean | null => {
    const line = lines.find((one) => pathMatches(one.pattern, names, 0, isFolder))
    return line ? !line.negate : null
  }
  const ofFolder = (names: readonly string[]): boolean | null => {
    if (names.length === 0) return null
    const path = names.join('/')
    const known = folders.get(path)
    if (known !== undefined) return known
    // what is in a folder that is left out cannot be taken back in, as in Git
    const above = ofFolder(names.slice(0, -1))
    const answer = above === true ? true : (said(names, true) ?? above)
    folders.set(path, answer)
    return answer
  }
  return (path) => {
    const names = path.split('/')
    const above = ofFolder(names.slice(0, -1))
    return above === true || (said(names, false) ?? above) === true
  }
}
