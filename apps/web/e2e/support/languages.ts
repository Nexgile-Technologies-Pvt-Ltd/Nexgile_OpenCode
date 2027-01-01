/**
 * EVR-5: the app in another language, in a browser test.
 *
 * `englishLeft` finds what a page still says in English: a text that is a whole English text of `en.json` whose translation differs, or that has words which only English
 * has. What a person or an agent wrote is no text of the app, so whoever calls it names those places. An English text that nobody has
 * translated yet is no mistake: the page shows it in English on purpose, and `bun run lint:i18n:translations` counts them (docs/translations.md).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { APIRequestContext, Page } from '@playwright/test'
import type { TranslatedLanguage } from '../../../../packages/shared/src/i18n/app-languages.ts'
import { formsOf, itemsOf, keyOf } from '../../../../packages/shared/src/i18n/translation-items.ts'
import { setFlag } from './admin.ts'
import type { TestOrg } from './fixtures.ts'
import { REPO_ROOT } from './people.ts'
import { platformClient } from './platform.ts'

export const LANGUAGES_FLAG = 'cloud.languages'
const messages = (code: string) => JSON.parse(readFileSync(join(REPO_ROOT, `packages/shared/src/i18n/locales/${code}.json`), 'utf8')) as Record<string, string>
export const english = messages('en')
const read = new Map<string, Record<string, string>>()
export function wordsIn(code: string): Record<string, string> {
  const there = read.get(code) ?? messages(code)
  read.set(code, there)
  return there
}
/** A text of the app in a language, with its variables. */
export function said(code: string, key: string, values: Record<string, string | number> = {}): string {
  const text = wordsIn(code)[key] ?? english[key]
  if (text === undefined) throw new Error(`en.json has no ${key}`)
  return text.replace(/\{\{(\w+)[^}]*\}\}/g, (_all, name: string) => String(values[name] ?? ''))
}

/** Turns the switch on for this organisation and waits until the platform says so; `false` turns it off. */
export async function setLanguages(request: APIRequestContext, org: TestOrg, isOn: boolean): Promise<void> {
  await setFlag(LANGUAGES_FLAG, ...(isOn ? ['--enabled', 'true', '--allow-org', org.slug] : ['--remove-allow-org', org.slug]))
  const client = platformClient(request)
  const until = Date.now() + 40_000
  while (Date.now() < until) {
    const me = await client.call('me.get', {})
    if ((me.languages !== undefined && org.id in me.languages.orgs) === isOn) return
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error(`${LANGUAGES_FLAG} is not ${isOn ? 'on' : 'off'} for ${org.slug}`)
}

/**
 * Somebody whose organisation has the switch reads in the language of their browser before they are in it: whoever is signed out or in no organisation yet has a
 * language once the switch is on for everybody, and here it is on for one organisation alone.
 */
export async function readsInTheirLanguage(page: Page): Promise<void> {
  await page.route('**/api/v1/auth/methods', async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...(await answer.json()), languages: true } })
  })
  await page.route('**/api/v1/me', async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, ...(route.request().method() === 'GET' && answer.ok() && { json: { languages: { mine: null, browser: null, orgs: {} }, ...(await answer.json()) } }) })
  })
}

/** Words that no other language of the app has as a word of its own. */
const ENGLISH_WORDS = ['the', 'and', 'of', 'to', 'is', 'are', 'your', 'you', 'with', 'for', 'this', 'that', 'from', 'not', 'yet', 'be', 'has', 'have', 'it', 'no', 'nothing', 'new', 'all', 'add', 'open', 'close', 'search', 'settings', 'started', 'ago', 'when', 'which', 'who', 'what', 'can', 'will']

/** What is left of a text of the page without the English texts that have no translation yet. */
export function withoutWaiting(code: string, theirs = wordsIn(code), texts = english): (text: string) => string {
  // Specs and Studio have no translation at all until their turn, and no page that a test reads here shows them
  const waiting = itemsOf(texts, Object.keys(texts).filter((key) => !/^(?:specs|studio)\./.test(key)))
    .filter((item) => formsOf(item, code as TranslatedLanguage).every((form) => theirs[keyOf(item, form)] === undefined))
    .flatMap((item) => Object.values(item.english).map((text) => text.replace(/<\/?[\w-]+\/?>/g, '').replace(/\s+/g, ' ').trim()))
  const short = new Set(waiting.filter((text) => text.split(' ').length < 4))
  // a longer one also counts inside of another text ("E-Mail: The check of a task does not work"), with anything for its variables
  const long = [...new Set(waiting)].filter((text) => !short.has(text)).sort((a, b) => b.length - a.length)
    .map((text) => new RegExp(text.split(/\{\{[^}]*\}\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+?').replace(/\.\+\?$/, '.+'), 'gu'))
  return (text) => (short.has(text) ? '' : long.reduce((left, one) => left.replace(one, ' '), text).trim())
}

/** Each text is judged once in a run, because a walk reads the same page many times. */
function oncePerText(judge: (shown: string) => boolean): (shown: string) => boolean {
  const said = new Map<string, boolean>()
  return (shown) => {
    const known = said.get(shown) ?? judge(shown)
    said.set(shown, known)
    return known
  }
}

/** Whether a text is still English, for a language. */
const judges = new Map<string, (shown: string) => boolean>()
function isLeft(code: string): (shown: string) => boolean {
  const before = judges.get(code)
  if (before) return before
  const theirs = wordsIn(code)
  const known = new Set(Object.entries(english).filter(([key, text]) => theirs[key] !== undefined && theirs[key] !== text && /[A-Za-z]{2}/.test(text) && !text.includes('{{')).map(([, text]) => text.trim()))
  const same = new Set(Object.values(theirs).map((text) => text.trim()))
  const told = withoutWaiting(code)
  const judge = (shown: string): boolean => {
    if (same.has(shown)) return false
    const text = told(shown)
    if (known.has(text)) return true
    // "be" in the made-up name "E2E 0 310be500" is no word
    const words = (text.toLowerCase().match(/[\p{L}\p{N}'’]+/gu) ?? []).filter((word) => !/\p{N}/u.test(word))
    const isEnglish = words.filter((word) => ENGLISH_WORDS.includes(word)).length
    return isEnglish >= (words.length > 3 ? 2 : 1)
  }
  const once = oncePerText(judge)
  judges.set(code, once)
  return once
}

/** What a notice says about another organisation of the same person, whose test runs beside this one: names alone. */
const isBesideThis = (text: string): boolean => / · E2E \d+ [0-9a-f]{8}$/.test(text)

/** The texts that somebody sees or hears on the page now. `except`: places with what people, agents and programs wrote. */
const textsOn = async (page: Page, except: string): Promise<string[]> =>
  (await page.evaluate(({ except }) => {
    // `translate="no"`: a name that is the same in every language (a mode, a server of the directory)
    const skip = `script, style, noscript, code, pre, [lang="en"], [translate="no"], [data-user-text], .monaco-editor, .xterm${except ? `, ${except}` : ''}`
    const found = new Set<string>()
    const add = (text: string | null | undefined) => { const words = text?.replace(/\s+/g, ' ').trim(); if (words) found.add(words) }
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const parent = node.parentElement
      // what stands in a field is somebody's text, or what the agent is told; the hint in it is read below
      if (!parent || parent.closest(`${skip}, textarea`) || !parent.checkVisibility()) continue
      add(node.textContent)
    }
    for (const element of document.querySelectorAll('[aria-label], [placeholder], [title], [alt]')) {
      if (element.closest(skip) || !element.checkVisibility()) continue
      for (const name of ['aria-label', 'placeholder', 'title', 'alt']) add(element.getAttribute(name))
    }
    return [...found]
  }, { except })).filter((text) => !isBesideThis(text))

/** Those of them that are still in English. */
export const englishLeft = async (page: Page, code: string, except = ''): Promise<string[]> => (await textsOn(page, except)).filter(isLeft(code))

/** Those that are in English because nobody has translated them yet: no mistake of the page, and worth a number where somebody goes a long way in their language. */
export async function waitsForItsWords(page: Page, code: string, except = ''): Promise<string[]> {
  const waits = waiting.get(code) ?? waitsFor(code)
  waiting.set(code, waits)
  return (await textsOn(page, except)).filter(waits)
}
const waiting = new Map<string, (shown: string) => boolean>()
function waitsFor(code: string): (shown: string) => boolean {
  const told = withoutWaiting(code)
  const same = new Set(Object.values(wordsIn(code)).map((text) => text.trim()))
  return oncePerText((text) => /[A-Za-z]{3}/.test(text) && !same.has(text) && told(text) !== text)
}
