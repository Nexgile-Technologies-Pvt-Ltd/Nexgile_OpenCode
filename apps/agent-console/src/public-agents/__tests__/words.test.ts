import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { costWords, lineOf, nameOf, pageOf, refusedWords, shortSite } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const plain = (text: string | null): string | undefined => text?.replaceAll('\u00a0', ' ')

test('the line for a website holds the address of its page and nothing else', () => {
  const page = pageOf('https://agents.example/tools', 'finance', 'help')
  expect(page).toBe('https://agents.example/tools/talk/finance/help')
  expect(lineOf(page)).toBe('<script async src="https://agents.example/tools/talk/finance/help/window.js"></script>')
})

test('a website is said without https://, and one without encryption with everything', () => {
  expect(['https://shop.example', 'https://*.shop.example:8443', 'http://localhost:5180'].map(shortSite)).toEqual(['shop.example', '*.shop.example:8443', 'http://localhost:5180'])
})

test('an agent whose release is gone has the name of its address', () => {
  expect(nameOf({ release: null, name: 'help' })).toBe('help')
})

test('what was held off: people where one of them can come a hundred times, else each time, and nothing that did not happen', () => {
  const counts = { too_fast: { count: 40, who: 3 }, site: { count: 200, who: 1 }, content: { count: 2, who: 1 }, wrong: { count: 1, who: 1 }, handed_over: { count: 6, who: 6 }, limit: { count: 0, who: 0 } }
  expect(refusedWords(en, counts)).toBe('3 visitors were too fast, 1 website is not allowed, 2 messages were held by the rules for content, 1 wrong code or number')
  expect(refusedWords(de, counts)).toStartWith('3 ')
  expect([refusedWords(en, {}), refusedWords(en, { handed_over: { count: 1, who: 1 } })]).toEqual([null, null])
})

test('what it cost, as people of the country write an amount. A very small one is not nothing', () => {
  expect([costWords(en, '2.1', '10'), costWords(en, '0', '1500'), costWords(en, '0.0042', '10'), costWords(en, '0.1234', '10')].map(plain)).toEqual(['2.10 of 10.00 USD', '0.00 of 1,500.00 USD', '0.0042 of 10.00 USD', '0.12 of 10.00 USD'])
  expect(plain(costWords(de, '2.1', '1500'))).toBe('2,10 von 1.500,00 USD')
})
