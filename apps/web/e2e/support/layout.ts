/**
 * EVR-5: does a page still hold when its texts are longer? Other languages need up to 40 % more room than English (docs/translations.md).
 *
 * `withLongerTexts` gives the pages of somebody who reads German English texts that are 40 % longer. `layoutProblems` finds what does not fit: a page that scrolls sideways,
 * a text that is cut without a way to read it, a word that is broken in the middle, a button that lies on another one.
 */
import type { Page } from '@playwright/test'
import { english, wordsIn } from './languages.ts'

const SPARE = /\{\{[^}]*\}\}|<[^>]*>|https?:\/\/\S+|`[^`]*`/g
/** 40 % longer, as another language is: the last words once more, and a single word with more letters. */
export function longer(text: string): string {
  const letters = text.replace(SPARE, '').trim()
  if (!/\p{L}{2}/u.test(letters)) return text
  const words = letters.match(/[\p{L}’'-]+/gu) ?? []
  const wanted = Math.ceil(letters.length * 0.4)
  let more = ''
  if (words.length < 2) more = words[0]!.toLowerCase().repeat(2).slice(0, wanted)
  else for (let at = words.length - 1; more.length < wanted; at = (at + words.length - 1) % words.length) more += ` ${words[at]!.toLowerCase()}`
  const end = /[\s.…:?!)”"]*$/u.exec(text)!.index
  // not inside a variable or a tag that the text ends with
  return /[}>`]$/.test(text.slice(0, end)) ? `${text.slice(0, end)} ${more.trim()}${text.slice(end)}` : `${text.slice(0, end)}${more}${text.slice(end)}`
}

export async function withLongerTexts(page: Page): Promise<void> {
  const texts = JSON.stringify(Object.fromEntries(Object.keys(wordsIn('de')).filter((key) => english[key] !== undefined).map((key) => [key, longer(english[key]!)])))
  // the first part of the language brings them all. A development build asks for it under another address than a built app
  await page.route(/nexgile-locale-lang:de\/|\/locale-lang-de-/, (route) => route.fulfill({ contentType: 'text/javascript', body: `export default ${/de[/-]shell/.test(route.request().url()) ? texts : '{}'}` }))
}

/** Waits until nothing on the page says any more that it loads. */
export async function hasLoaded(page: Page, within = 15_000): Promise<void> {
  const waits = '[aria-busy="true"], [class*="animate-pulse"], [class*="animate-spin"], [class*="shimmer"], [data-loading], [data-account-loading], [data-slot="skeleton"]'
  // three looks in a row, 200 ms apart, because one skeleton often makes room for the next; a page that never comes to rest is looked at as it is
  await page.waitForFunction((waits) => {
    const seen = window as unknown as { quietLooks?: number }
    const isQuiet = document.querySelector('h1, h2, main') !== null && [...document.querySelectorAll(waits)].every((one) => !one.checkVisibility())
    seen.quietLooks = isQuiet ? (seen.quietLooks ?? 0) + 1 : 0
    return seen.quietLooks >= 3
  }, waits, { polling: 200, timeout: within }).catch(() => undefined)
  await page.evaluate(() => void delete (window as unknown as { quietLooks?: number }).quietLooks)
}

export interface LayoutProblem { kind: 'sideways' | 'cut' | 'cut hint' | 'broken word' | 'outside' | 'on top'; text: string; where: string }

/** Waits until what can be pressed stands still: a panel that slides in makes room step by step, and no picture between two steps is the page. */
export async function standsStill(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const seen = window as unknown as { placesBefore?: string }
    const places = [...document.querySelectorAll('button, a[href], input, select, textarea')].map((one) => { const { x, y, width } = one.getBoundingClientRect(); return `${x},${y},${width}` }).join(' ')
    const isStill = seen.placesBefore === places
    seen.placesBefore = places
    return isStill
  }, undefined, { polling: 150, timeout: 5_000 }).catch(() => undefined)
  await page.evaluate(() => void delete (window as unknown as { placesBefore?: string }).placesBefore)
}

/** `except`: places whose own rule is to cut, such as a list of names, or that scroll by themselves. */
export async function layoutProblems(page: Page, except = ''): Promise<LayoutProblem[]> {
  await standsStill(page)
  return page.evaluate(({ except }) => {
    const found: LayoutProblem[] = []
    const seen = new Set<string>()
    const nameOf = (element: Element) => {
      const parts: string[] = []
      for (let at: Element | null = element; at && parts.length < 4; at = at.parentElement) parts.unshift(`${at.tagName.toLowerCase()}${at.id && !at.id.includes('«') && !at.id.includes('radix') ? `#${at.id}` : ''}${at.getAttribute('data-slot') ? `[${at.getAttribute('data-slot')}]` : ''}`)
      return parts.join('>')
    }
    const say = (kind: LayoutProblem['kind'], text: string, element: Element) => {
      const line = { kind, text: text.replace(/\s+/g, ' ').trim().slice(0, 90), where: nameOf(element) }
      const key = JSON.stringify([line.kind, line.text])
      if (!seen.has(key)) { seen.add(key); found.push(line) }
    }
    const root = document.documentElement
    if (root.scrollWidth > root.clientWidth + 1) say('sideways', `${root.scrollWidth} of ${root.clientWidth}`, root)
    const skip = `script, style, noscript, code, pre, .sr-only, .monaco-editor, .xterm, [aria-hidden="true"]${except ? `, ${except}` : ''}`
    const range = document.createRange()
    /** The nearest place around an element that cuts or scrolls what does not fit sideways. */
    const holderOf = (element: Element) => { for (let at: Element | null = element; at; at = at.parentElement) if (getComputedStyle(at).overflowX !== 'visible') return at; return root }
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const text = node.textContent ?? ''
      const parent = node.parentElement
      if (!text.trim() || !parent || parent.closest(skip) || !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      range.selectNodeContents(node)
      const box = range.getBoundingClientRect()
      if (box.width < 2 || box.height < 2) continue
      const style = getComputedStyle(parent)
      const holder = holderOf(parent)
      const around = holder.getBoundingClientRect()
      // only for a screen reader
      if (around.width <= 2 || around.height <= 2) continue
      const scrolls = /auto|scroll/.test(getComputedStyle(holder).overflowX)
      if (!scrolls && (box.right > around.right + 1.5 || box.left < around.left - 1.5)) {
        // with "…" at its end a text may be cut when somebody can still read it: in a tooltip, or in the list that a press opens
        const canBeRead = parent.closest('[title], [role="combobox"], [data-cut-ok]') !== null
        if (!canBeRead) say(style.textOverflow === 'ellipsis' || getComputedStyle(holder).textOverflow === 'ellipsis' ? 'cut' : 'outside', text, parent)
      }
      if (style.wordBreak !== 'break-all') for (const match of text.matchAll(/[\p{L}]{3,}/gu)) {
        // Japanese and Chinese have no spaces, and a line may end behind nearly each of their signs
        if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(match[0])) continue
        // a Korean page keeps its words whole (languages.css); one Korean word in an English sentence ends a line as the browser does it
        if (/\p{Script=Hangul}/u.test(match[0]) && !document.documentElement.lang.startsWith('ko')) continue
        range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length)
        const lines = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)))
        if (lines.size > 1 && style.hyphens !== 'auto') { say('broken word', `${match[0]} in ${text}`, parent); break }
      }
    }
    // whether a hint fits is what the field says of the same words as its value (nothing hears of them)
    for (const field of document.querySelectorAll<HTMLInputElement>('input[placeholder]')) {
      if (field.closest(skip) || field.value !== '' || !field.checkVisibility()) continue
      field.value = field.placeholder
      const [words, room] = [field.scrollWidth, field.clientWidth]
      field.value = ''
      if (words > room + 1) say('cut hint', `${field.placeholder} (${words} of ${room})`, field)
    }
    const pressed = [...document.querySelectorAll('button, a[href], input, select, textarea, [role="tab"], [role="switch"]')].filter((one) => !one.closest(skip) && one.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    const boxes = pressed.map((element) => ({ element, box: element.getBoundingClientRect() })).filter(({ box }) => box.width > 4 && box.height > 4)
    // a link that goes on in the next line has a box for each line, and the one around them all reaches over what stands behind it
    const overlaps = (one: Element, two: Element) => [...one.getClientRects()].some((a) => [...two.getClientRects()].some((b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3))
    for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
      const [one, two] = [boxes[a]!, boxes[b]!]
      if (one.element.contains(two.element) || two.element.contains(one.element) || one.element.parentElement !== two.element.parentElement) continue
      const wide = Math.min(one.box.right, two.box.right) - Math.max(one.box.left, two.box.left)
      const high = Math.min(one.box.bottom, two.box.bottom) - Math.max(one.box.top, two.box.top)
      if (wide > 3 && high > 3 && overlaps(one.element, two.element)) say('on top', [one, two].map(({ element }) => element.textContent?.trim() || element.getAttribute('aria-label') || element.outerHTML.slice(0, 80)).join(' / '), one.element)
    }
    return found
  }, { except })
}
