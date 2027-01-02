/** The guide for administrators about phone, voice and languages (#2304) calls everything as the pages do. That the links of the settings pages lead to its parts is in guides.test.ts. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { GUIDE_FILES } from '../guides'

test('what the guide names in bold is on the pages by that name', () => {
  const text = readFileSync(resolve(import.meta.dir, '../../../../..', GUIDE_FILES['phone-voice-languages']), 'utf8')
  const words = new Set(Object.values(en))
  const names = [...text.matchAll(/\*\*([^*]+)\*\*/g)].map((match) => match[1]!).filter((name) => !name.endsWith(':'))
  expect(names.length).toBeGreaterThan(20)
  expect(names.filter((name) => !words.has(name))).toEqual([])
})
