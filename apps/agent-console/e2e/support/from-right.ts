/** Names and texts of people in Arabic inside the sentences of the Console (`@nexgile/ui/from-right`): a page whose answers are full of them, and what stands in the wrong place on it. */
import type { Page } from '@playwright/test'

const LETTERS = 'ابتثجحخدذرزسشصضطظعغفقكلمنه'
/** What is a name of a thing for programs, or is read by the page itself. */
const NOT_OF_PEOPLE = /^(?:id|key|code|kind|state|status|type|path|url|address|href|pattern|expression|cron|query|sql|body|yaml|json|example|script|format|language|locale|zone|timezone)$|(?:At|Id|Url|Path)$/i

/** "Refund 4711" in letters that run from right to left. Only what has more than one word: a single one can be a name for programs. */
function turned(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((one) => turned(one, key))
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, turned(one, name)]))
  if (typeof value !== 'string' || !/^\p{L}[^{}<>]* /u.test(value) || NOT_OF_PEOPLE.test(key)) return value
  return value.replace(/[\p{L}\p{N}]/gu, (one) => LETTERS[(one.toLowerCase().codePointAt(0)! * 7) % LETTERS.length]!)
}

/** From now on each answer of the Runtime has its names and texts in Arabic letters. */
export async function answerInArabic(page: Page): Promise<void> {
  await page.route(/\/api\/v1\//, async (route) => {
    const request = route.request()
    if (request.method() !== 'GET' || request.headers().accept?.includes('event-stream')) return route.fallback()
    const response = await route.fetch()
    if (!response.headers()['content-type']?.startsWith('application/json')) return route.fulfill({ response })
    await route.fulfill({ response, json: turned(await response.json()) })
  })
}

/** Lines of the page on which a word of ours or a number stands on the wrong side of such a name, as they are written. */
export const misplaced = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const FROM_RIGHT = /[\u0590-\u08ff]/
    interface Word { isFromRight: boolean; box: DOMRect }
    const words = new Map<Element, Word[]>()
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const parent = node.parentElement!
      if (!parent.checkVisibility() || parent.closest('svg, option, textarea')) continue
      let block = parent
      while (getComputedStyle(block).display.startsWith('inline') && getComputedStyle(block).display === 'inline' && block.parentElement) block = block.parentElement
      for (const { 0: word, index } of node.nodeValue!.matchAll(/[\p{L}\p{N}]+/gu)) {
        const range = document.createRange()
        range.setStart(node, index)
        range.setEnd(node, index + word.length)
        const [box] = range.getClientRects()
        if (!box || box.width < 2) continue
        if (!words.has(block)) words.set(block, [])
        words.get(block)!.push({ isFromRight: FROM_RIGHT.test(word), box })
      }
    }
    const found: string[] = []
    for (const [block, all] of words) {
      const ours = all.filter((one) => !one.isFromRight)
      if (ours.length === 0 || ours.length === all.length) continue
      const isTurned = getComputedStyle(block).direction === 'rtl'
      const isBeside = (one: Word, other: Word) => Math.abs(one.box.top - other.box.top) < one.box.height / 2
      // in a paragraph that runs from right to left itself, such as an answer, our words beside each other still read from the left
      const isWrong = isTurned
        ? all.some((one, at) => at > 0 && !one.isFromRight && !all[at - 1]!.isFromRight && isBeside(one, all[at - 1]!) && all[at - 1]!.box.right > one.box.left + 2)
        : all.some((one, at) => all.slice(at + 1).some((later) => one.isFromRight !== later.isFromRight && isBeside(one, later) && one.box.right > later.box.left + 2))
      if (isWrong) found.push(`${isTurned ? 'from the right: ' : ''}${block.textContent.replace(/\s+/g, ' ').slice(0, 200)}`)
    }
    return found
  })
