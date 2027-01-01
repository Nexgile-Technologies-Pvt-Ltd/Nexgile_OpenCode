/**
 * #2509: names in Arabic in what people read outside of the app. The sentences of every email are drawn in Chromium, and each word, number and name has to stand in
 * the order in which it was written. Without Chromium (`npx playwright install chromium`) that one test is skipped with its reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import type { Browser } from '@playwright/test'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { emailTranslator, sentence } from '../../notifications/email/templates/layout.ts'
import { held, inPlace, onPaper, ourLine } from '../in-place.ts'

const L = '\u200e'
const FIRM = 'شركة'
const BILL = 'فاتورة 12'

describe('a name', () => {
  test('gets one sign behind it, unless it ends in letters that run from the left, or is an address', () => {
    expect([FIRM, BILL, `Acme ${FIRM}`, `${FIRM} (أ)`].map(held)).toEqual([FIRM, BILL, `Acme ${FIRM}`, `${FIRM} (أ)`].map((name) => `${name}${L}`))
    for (const as of ['', 'Anna', '12', `${FIRM} GmbH`, 'https://example.test/شركة', `${FIRM}${L}`]) expect(held(as)).toBe(as)
  })

  test('in a line of ours: the sign stays where a number or another such name follows, and a line that begins with the name runs from the left', () => {
    const line = (...parts: string[]) => ourLine(parts.map(held).join(''))
    expect(line('By ', FIRM, ', 30 December')).toBe(`By ${FIRM}${L}, 30 December`)
    expect(line('By ', FIRM, ' (', BILL, ')')).toBe(`By ${FIRM}${L} (${BILL})`)
    expect(line('By ', FIRM, ' on 30 December')).toBe(`By ${FIRM} on 30 December`)
    expect(line(FIRM, ', 30 December')).toBe(`${L}${FIRM}${L}, 30 December`)
    expect(line('“', FIRM, '” was changed')).toBe(`${L}“${FIRM}” was changed`)
    // nothing of ours is in these
    for (const as of ['Anna, 30 December', FIRM, `${FIRM}, ${FIRM}…`]) expect(ourLine(as)).toBe(as)
  })

  test('at the end of a text stays held, because nobody knows what the line says behind it', () => {
    const t = inPlace((key, values) => key.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name])))
    expect(t('By {name}', { name: FIRM, count: 4 })).toBe(`By ${FIRM}${L}`)
    expect(t('{name} was here', { name: FIRM })).toBe(`${L}${FIRM} was here`)
    expect(ourLine(`${t('By {name}', { name: FIRM })}, 30 December`)).toBe(`By ${FIRM}${L}, 30 December`)
    expect([t('By {name}', { name: 'Anna' }), t('Nobody')]).toEqual(['By Anna', 'Nobody'])
  })
})

const text = (value: string, marks?: object[]) => ({ type: 'text', text: value, ...(marks && { marks }) })

describe('a file', () => {
  test('is made of held names, in rows, in paragraphs of several pieces, and in several lines of one cell', () => {
    const data = { by: FIRM, at: new Date(0), about: new Map([['a', BILL]]), sure: null }
    const made = onPaper(data, ({ by, at, about }) => ({
      at,
      rows: [[`${by}, 3 May`, 7, null], [`1. ${about.get('a')!}: 4\n${by}, 5`]],
      content: [{ type: 'paragraph', content: [text(by, [{ type: 'bold' }]), text(', 30 December'), { type: 'hardBreak' }, text('Seen by '), text(by), text(' 2 times')] }],
    }))
    expect(made.at).toBe(data.at)
    expect(made.rows).toEqual([[`${L}${FIRM}${L}, 3 May`, 7, null], [`${L}1. ${BILL}${L}: 4\n${L}${FIRM}${L}, 5`]])
    expect(made.content[0]!.content).toEqual([text(`${L}${FIRM}${L}`, [{ type: 'bold' }]), text(', 30 December'), { type: 'hardBreak' }, text('Seen by '), text(`${FIRM}${L}`), text(' 2 times')])
  })

  test('has what stands alone as it was written, and without such a name it is made of the data itself', () => {
    const own = `${FIRM}، 12\n${BILL}`
    expect(onPaper({ own, link: 'https://example.test/شركة' }, (of) => [of.own, { type: 'paragraph', content: [text(of.own)] }, of.link])).toEqual([own, { type: 'paragraph', content: [text(own)] }, 'https://example.test/شركة'])
    const plain = { name: 'Anna' }
    expect(onPaper(plain, (of) => of)).toBe(plain)
  })
})

describe('the words of a person', () => {
  const said = 'يدفع **12** يورو\nخلال 30  يوما'
  const long = 'تدفع الفاتورة خلال ثلاثين يوما من يوم الشراء، وبعد ذلك تصبح أغلى بنسبة 5 %'
  const paper = (...lines: string[]) => lines.map((line) => ({ type: 'paragraph', content: [text(line)] }))

  test('keep the direction that they have: on one line, without their marks, in quotation marks and cut short', () => {
    const plain = (of: string) => of.replaceAll('*', '').replace(/\s+/g, ' ')
    const cut = (of: string) => `${of.slice(0, 40)}…`
    const make = (of: { said: string; long: string }) => [plain(of.said), `“${of.long}”`, cut(of.long), `1. 4\n${of.said}`, ...paper(plain(of.said), cut(of.long))]
    expect(onPaper({ said, long }, make)).toEqual(make({ said, long }))
  })

  test('with a word or a number of ours beside them are a line of ours', () => {
    expect(onPaper({ said: 'الفاتورة', long }, (of) => [`${of.said} 12`, `${of.long.slice(0, 40)}… 12`])).toEqual([`${L}الفاتورة${L} 12`, `${L}${long.slice(0, 40)}… 12`])
  })
})

const browser: Browser | string = await (async () => {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    return await (await import('@playwright/test')).chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
})()
if (typeof browser === 'string') console.warn(`[in-place.test] one test is skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
}, 20_000)

/** Runs in the page: of its lines, those on which something stands on the wrong side of what was written before it. */
const LOOK = String.raw`(() => {
  const range = document.createRange()
  return [...document.body.children].filter((line) => {
    const text = line.firstChild
    let last = -Infinity
    return [...text.data.matchAll(/[\p{L}\p{N}]+/gu)].some(({ 0: word, index }) => {
      range.setStart(text, index)
      range.setEnd(text, index + word.length)
      const { left } = range.getBoundingClientRect()
      const isWrong = left < last
      last = left
      return isWrong
    })
  }).map((line) => line.textContent)
})()`
async function inDisorder(all: readonly string[], direction: 'ltr' | 'auto'): Promise<string[]> {
  const page = await (browser as Browser).newPage({ viewport: { width: 1200, height: 800 } })
  try {
    await page.setContent(`<!doctype html><html lang="en"><body style="font: 12px sans-serif; white-space: pre">${all.map((line) => `<div dir="${direction}">${Bun.escapeHTML(line)}</div>`).join('')}</body></html>`)
    return await page.evaluate<string[]>(LOOK)
  } finally {
    await page.close()
  }
}

test.skipIf(typeof browser === 'string')('every sentence of an email with names in Arabic reads in the order in which it was written', async () => {
  const names = ['شركة', 'النور', 'عقد', 'مكتب', 'فاتورة', 'قسم', 'مدير', 'بريد', 'طلب', 'تقرير', 'عميل', 'منتج']
  const all = Object.entries(LOCALE_REGISTRY.en.messages as Record<string, string>).filter(([key, text]) => key.startsWith('web.notifications.email.') && text.includes('{{')).flatMap(([key, text]) => {
    const values = [...new Set([...text.matchAll(/\{\{\s*([A-Za-z]+)[^}]*\}\}/g)].map(([, name]) => name!))]
    const filled = (isName: (at: number) => boolean) => sentence({ t: emailTranslator() }, { key: key.replace(/_(?:one|other)$/, ''), params: Object.fromEntries(values.map((name, at) => [name, isName(at) ? names[at % names.length]! : '4711'])) })
    return [filled(() => true), ...(values.length > 1 ? values.map((_, one) => filled((at) => at === one)) : [])]
  })
  expect(all.length).toBeGreaterThan(2_000)
  // without the sign dozens of them are in disorder: what is measured is there
  expect((await inDisorder(all.map((one) => one.replaceAll(L, '')), 'ltr')).length).toBeGreaterThan(25)
  expect(await inDisorder(all, 'ltr')).toEqual([])
  // a phone, and many a mail program, takes the direction of a line from its first letter. A name alone may run from the right
  expect(await inDisorder(all.filter((one) => /[a-z0-9]/i.test(one)), 'auto')).toEqual([])
}, 60_000)
