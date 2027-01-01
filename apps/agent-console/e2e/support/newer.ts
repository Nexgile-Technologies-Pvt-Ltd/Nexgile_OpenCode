/** What a page does with a Runtime that is newer than itself: it opens once as always, and then once more for each word in its answers with a word that it does not know in its place. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import en from '../../src/i18n/locales/en.json' with { type: 'json' }

const NEWER = 'newer_word_of_the_runtime'
/** The name of a thing, and no word that the page has to know. */
const NAMES = /^(id|.*Id|name|title|slug|email|key|href|path|url|language|locale|currency|zone|timeZone|area|package|workflow|agent|person|text|sentence|description|label|model|column|table|field|file|folder|host|address|version|release|cursor|next|requestId|input|output)$/
/**
 * Words that no newer Runtime changes alone: the name of the form for an agent of another platform, by which its page asks for it, and a field that the
 * schema of a workflow requires, which the same schema describes.
 */
const ASKED_FOR = /\/other-agents \.form\.forms\[\]\.kind$|\.required\[\]$/

/** Every word that the code of the pages has, or that a key of a text ends with. */
function wordsOfPages(): ReadonlySet<string> {
  const src = join(import.meta.dirname, '../../src')
  const code = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__')).map((file) => readFileSync(join(src, file), 'utf8'))
  return new Set([...code.flatMap((text) => [...text.matchAll(/'([a-z][a-z0-9_.-]{1,40})'|\b([a-z][a-z0-9_]{1,40}): /g)].map(([, word, name]) => (word ?? name)!)), ...Object.keys(en).flatMap((key) => key.split('.')).filter((part) => /^[a-z]/.test(part))])
}
let known: ReadonlySet<string> | undefined

/** Goes through an answer. `onWord` gets each word with its place, such as `.items[].state`, and says what stands there. */
function through(value: unknown, at: string, words: ReadonlySet<string>, onWord: (at: string, word: string) => string): unknown {
  if (Array.isArray(value)) return value.map((one) => through(one, `${at}[]`, words, onWord))
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, NAMES.test(name) && typeof one === 'string' ? one : through(one, `${at}.${/^[a-z][A-Za-z]{0,30}$/.test(name) ? name : '*'}`, words, onWord)]))
  return typeof value === 'string' && words.has(value) ? onWord(at, value) : value
}

/** One example of each kind of page or of question: numbers and names of things become one word. */
export const kindOf = (path: string): string => path.split('/').map((part, at) => (at > 0 && /\d{3,}|[0-9a-f]{8}|%|\./.test(part) ? ':id' : part)).join('/')

const SHOWN = (): boolean => document.querySelector('main h1, [role="alert"]') !== null && document.querySelector('main [data-not-yet]') === null
/** Until a page stands there. It begins with one answer and asks for more then. */
export const isThere = async (page: Page): Promise<void> => {
  await page.waitForFunction(SHOWN, null, { timeout: 4_000 }).catch(() => {})
  await page.waitForLoadState('networkidle', { timeout: 4_000 }).catch(() => {})
}
const QUIET_MS = 200

/** The words that break this page. `tried`: the places of words that another page has had already. */
export async function brokenByNewerWords(page: Page, url: string, tried: Set<string>): Promise<string[]> {
  const words = (known ??= wordsOfPages())
  const answers = new Map<string, { status: number; contentType: string; body: string }>()
  const places = new Map<string, string>()
  const broken: string[] = []
  let now: string | null = null
  let said = ''
  let answeredAt = 0
  page.on('console', (message) => { if (message.type() === 'error' && /Error: /.test(message.text())) said ||= message.text().split('\n').slice(0, 3).join(' ') })
  await page.route(/\/api\/v1\//, async (route) => {
    const asked = `${route.request().method()} ${route.request().url()} ${route.request().postData() ?? ''}`
    let answer = answers.get(asked)
    if (!answer) {
      const response = await route.fetch().catch(() => null)
      if (!response) return route.abort().catch(() => {})
      answer = { status: response.status(), contentType: response.headers()['content-type'] ?? '', body: await response.text().catch(() => '') }
      answers.set(asked, answer)
    }
    if (!answer.contentType.includes('json') || answer.status >= 400) return route.fulfill(answer).catch(() => {})
    const question = kindOf(new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, ''))
    const body = JSON.stringify(through(JSON.parse(answer.body), '', words, (at, word) => {
      const place = `${question} ${at}`
      if (now === null && !places.has(place)) places.set(place, word)
      return now === place ? NEWER : word
    }))
    await route.fulfill({ ...answer, body }).catch(() => {})
    answeredAt = Date.now()
  })
  // a page that follows something never has an idle network
  const isQuiet = async (): Promise<void> => {
    await page.waitForFunction(SHOWN, null, { timeout: 4_000 }).catch(() => {})
    for (let left = answeredAt + QUIET_MS - Date.now(); left > 0; left = answeredAt + QUIET_MS - Date.now()) await page.waitForTimeout(left)
  }
  await page.goto(url)
  await isThere(page)
  for (const [place, word] of places) {
    if (ASKED_FOR.test(place) || tried.has(place)) continue
    tried.add(place)
    now = place
    said = ''
    await page.goto(url)
    await isQuiet()
    if ((await page.getByText('This page has a mistake').count()) > 0) broken.push(`${kindOf(new URL(url).pathname)}: ${place}, "${word}" before. ${said}`)
  }
  return broken
}
