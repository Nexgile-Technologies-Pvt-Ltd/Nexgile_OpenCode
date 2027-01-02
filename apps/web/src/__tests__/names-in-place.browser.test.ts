/**
 * A name in Arabic in the sentences of Studio and of Specs (names-in-place.ts): every text of theirs that takes values is drawn in Chromium, and each word,
 * number and name in it has to stand in the order in which it was written.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests of the page are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { createInstance, type i18n as I18n } from 'i18next'
import { LOCALE_REGISTRY, quantityFormatter } from '@nexgile/shared/i18n'
import { written } from '@nexgile/agent-spec/signs'
import { outOfItsPlace } from '@nexgile/ui/from-right'
import { isForEyes, NAMES_IN_PLACE, namesInPlace } from '../names-in-place'
import { nameInWhole } from '../specs/by-name'

const NAMES = ['شركة', 'النور', 'عقد', 'مكتب', 'فاتورة', 'قسم', 'مدير', 'بريد', 'طلب', 'تقرير', 'عميل', 'منتج']
const VALUE = /\{\{\s*([A-Za-z]+)[^}]*\}\}/g

const texts = (area: string) => Object.entries(LOCALE_REGISTRY.en.messages as Record<string, string>).filter(([key, text]) => key.startsWith(area) && isForEyes(key) && text.includes('{{'))

let i18n: I18n
beforeAll(async () => {
  i18n = createInstance().use(quantityFormatter).use(namesInPlace)
  await i18n.init({ lng: 'en', resources: { en: { translation: LOCALE_REGISTRY.en.messages } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false, alwaysFormat: true }, postProcess: [NAMES_IN_PLACE] })
})

/** The text with its values: each in turn a name, or all of them, beside a number. */
function sentences(key: string, text: string): string[] {
  const values = [...new Set([...text.matchAll(VALUE)].map(([, name]) => name!))]
  const filled = (isName: (at: number) => boolean) => i18n.t(key, { ...Object.fromEntries(values.map((name, at) => [name, isName(at) ? NAMES[at % NAMES.length]! : '4711'])), lng: 'en' })
  return [filled(() => true), ...(values.length > 1 ? values.map((_, one) => filled((at) => at === one)) : [])]
}

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}
const browser = await launch()
if (typeof browser === 'string') console.warn(`[names-in-place.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
}, 20_000)

/** Of these sentences, those on which something stands on the wrong side of what was written before it. */
async function inDisorder(all: readonly string[], direction: 'ltr' | 'auto' = 'ltr'): Promise<string[]> {
  const page = await (browser as Browser).newPage({ viewport: { width: 1200, height: 800 } })
  try {
    await page.setContent('<!doctype html><html lang="en"><body style="font: 12px sans-serif; white-space: pre"></body></html>')
    return await page.evaluate(({ sentences, dir }) => {
      const lines = sentences.map((sentence) => {
        const line = document.createElement('div')
        line.textContent = sentence.replaceAll('\n', ' ')
        line.dir = dir
        return line
      })
      document.body.append(...lines)
      const range = document.createRange()
      return lines.filter((line) => {
        const words = line.firstChild as Text
        let last = Number.NEGATIVE_INFINITY
        return [...words.data.matchAll(/[\p{L}\p{N}]+/gu)].some(({ 0: word, index }) => {
          range.setStart(words, index)
          range.setEnd(words, index + word.length)
          const { left } = range.getBoundingClientRect()
          const isWrong = left < last
          last = left
          return isWrong
        })
      }).map((line) => line.textContent)
    }, { sentences: all, dir: direction })
  } finally {
    await page.close()
  }
}

describe('the sentences of Studio and Specs with names in Arabic', () => {
  test.skipIf(typeof browser === 'string').each([['studio.', 8_000], ['specs.', 18_000]] as const)('every text of %s with values reads in the order in which it was written', async (area, most) => {
    const all = texts(area).flatMap(([key, text]) => sentences(key.replace(/_(?:one|other)$/, ''), text))
    expect(all.length).toBeGreaterThan(most)
    // without the module hundreds of them are in disorder: what is measured is there
    expect((await inDisorder(all.map((one) => one.replace(/[\u2068\u2069]/g, '')))).length).toBeGreaterThan(500)
    expect(await inDisorder(all)).toEqual([])
    // the same where the page takes the direction of a line from its first letter. A name alone, with nothing of ours beside it, may run from the right
    expect((await inDisorder(all.filter((one) => /[a-z0-9]/i.test(one)), 'auto'))).toEqual([])
  }, 120_000)

  test.skipIf(typeof browser === 'string')('a document by the names of its spec and its own, in every text of Specs that takes a name', async () => {
    const names = /^(?:name|title|document|place|what|table|file|spec)$/
    const all = texts('specs.').flatMap(([key, text]) => {
      const values = [...new Set([...text.matchAll(VALUE)].map(([, name]) => name!))]
      const say = (name: string) => i18n.t(key.replace(/_(?:one|other)$/, ''), { ...Object.fromEntries(values.map((value) => [value, names.test(value) ? name : '4711'])), lng: 'en' })
      return values.some((value) => names.test(value)) ? [say(nameInWhole('شركة', 'Requirements 2')), say(nameInWhole('شركة', 'عقد')), say('شركة: Requirements 2')] : []
    })
    const [held, asOne] = [all.filter((_, at) => at % 3 < 2), all.filter((_, at) => at % 3 === 2)]
    expect(asOne.length).toBeGreaterThan(1_000)
    // as one name they stand the other way round in many of them: what is measured is there
    expect((await inDisorder(asOne)).length).toBeGreaterThan(200)
    expect(await inDisorder(held)).toEqual([])
    expect(await inDisorder(held.filter((one) => /[\p{L}\p{N}]/u.test(outOfItsPlace(one).replace(/شركة: (?:Requirements 2|عقد)/, ''))), 'auto')).toEqual([])
  }, 120_000)

  test('what Studio saves or sends has no sign that nobody sees, and neither has any other part of the app', () => {
    expect(i18n.t('studio.project.copy.message', { version: 3, name: 'شركة' })).toBe('Copied from version 3 of شركة')
    expect(i18n.t('studio.rounds.keep.first', { user: 'شركة', wish: 'قسم' })).toBe('شركة: قسم')
    expect(namesInPlace.process('شركة, 3 Jan', ['settings.a'] as never, { name: 'شركة' }, undefined as never)).toBe('شركة, 3 Jan')
    // the message of a version in the code of every page
    const sent = [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: join(import.meta.dir, '../studio') })].map((file) => file.replaceAll('\\', '/')).filter((file) => !file.includes('__tests__'))
      .flatMap((file) => [...readFileSync(join(import.meta.dir, '../studio', file), 'utf8').matchAll(/\bmessage(?:: | = )[^\n]*?\bt\((?<key>[^{\n)]*)/g)].flatMap(({ groups }) => [...groups!.key!.matchAll(/'(studio\.[^']+)'/g)].map(([, key]) => ({ file, key: key! }))))
      // these two only show it
      .filter(({ file }) => !['edit/use-editing.ts', 'tables/ColumnDialog.tsx'].includes(file))
    expect(sent.length).toBeGreaterThan(15)
    expect(sent.filter(({ key }) => isForEyes(key))).toEqual([])
  })

  test('what Specs writes into a field has no sign that nobody sees', () => {
    expect(i18n.t('specs.project.copy.defaultName', { name: 'شركة' })).toBe('شركة (copy)')
    expect(i18n.t('specs.openPoints.alike.reasonAs', { key: 'OP-3', reason: 'شركة' })).toBe('As in OP-3: شركة')
    // the first value of a field in the code of every page
    const first = [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: join(import.meta.dir, '../specs') })].filter((file) => !file.includes('__tests__'))
      .flatMap((file) => [...readFileSync(join(import.meta.dir, '../specs', file), 'utf8').matchAll(/\buseState(?:<[^\n]*?>)?\([^\n]*?\bt\('(?<key>specs\.[^']+)', \{/g)].map(({ groups }) => ({ file, key: groups!.key! })))
    expect(first.length).toBeGreaterThan(1)
    expect(first.filter(({ key }) => isForEyes(key))).toEqual([])
  })

  test('a sentence that stands in another one, and goes through the page that writes out hidden signs, keeps its names in their place', () => {
    const inner = i18n.t('studio.judges.versions.by', { name: 'شركة', time: '3 Jan 2027' })
    expect(inner).toBe('\u200e\u2068شركة\u2069, 3 Jan 2027.')
    expect(written(inner)).toBe(inner)
    expect(i18n.t('studio.changes.value.answer', { step: inner, answer: 'قسم' })).toBe(`${inner}: \u2068قسم\u2069`)
  })
})
