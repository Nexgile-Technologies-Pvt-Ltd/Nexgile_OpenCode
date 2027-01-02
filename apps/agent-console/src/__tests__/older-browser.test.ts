/** Which browsers can show the Console: what is asked of them, and what the guide and the documents say about it. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { newerIn } from '../../scripts/older-browsers.ts'
import { isTooOld, type Supports, TOO_OLD } from '../older-browser.ts'

const read = (file: string): string => readFileSync(resolve(import.meta.dirname, file), 'utf8')

test('a browser that lacks one of the things that nobody can fill in is too old', () => {
  const css = (...without: string[]) => ({ supports: (...asked: string[]) => !without.some((one) => asked.join(': ').includes(one)) }) satisfies Supports
  expect(isTooOld(css(), Intl)).toBe(false)
  for (const one of [':has(', 'color-mix(', 'container-type']) expect(isTooOld(css(one), Intl)).toBe(true)
  expect(isTooOld(css(), {})).toBe(true)
  // one that does not know the question
  expect(isTooOld({ supports: () => false }, Intl)).toBe(true)
})

test('what somebody reads says the versions of the guide, in both languages', () => {
  const [, versions] = /on the pages of the Console \| (.+?), or a newer version/.exec(read('../../../../docs/agents/console.md'))!
  const told = [...read('../index.html').matchAll(/<p(?: lang="(\w+)")?>(.*?)<\/p>/g)].map(([, language = 'en', text]) => [language, text!])
  expect(told.map(([language]) => language)).toEqual(['en', 'de'])
  for (const [language, text] of [...told, ...Object.entries(TOO_OLD)]) expect(text).toContain(language === 'en' ? versions! : versions!.replace(' or ', ' oder '))
})

test('the build finds what an older browser does not have, and nothing that it has', () => {
  for (const code of ['a=Promise.try(b)', 'x.values().map(f)', 'text.matchAll(/a/g).toArray()', 'new Intl.DurationFormat(l)', 'one.isSubsetOf(two)', 'element.checkVisibility()', 'scheduler.yield()', '`(?-i:\\\\p{Lu})a`', '/(?i:a)b/']) expect(newerIn(code)).toHaveLength(1)
  for (const code of ['Object.values(a).map(f)', '[...x.values()].map(f)', 'x.values().next()', 'Map.groupBy(a,f)', 'element.checkVisibility?.()', 'notice.showPopover?.()', '[...text.matchAll(/a/g)].map(f)', 'Iterator.prototype', '/(?:im:a)(?<i>b)/']) expect(newerIn(code)).toEqual([])
})
