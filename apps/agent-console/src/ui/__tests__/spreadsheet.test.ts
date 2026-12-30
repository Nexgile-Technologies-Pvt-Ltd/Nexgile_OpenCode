/** Which sign a file for a spreadsheet has, by the browser of the person and the language that they chose. */
import { expect, test } from 'bun:test'
import { separatorFor } from '../spreadsheet.ts'

test('goes by the region of the browser, and by German where the browser speaks another language', () => {
  const of = (language: 'en' | 'de', ...browsers: string[]) => browsers.map((browser) => separatorFor(language, browser))
  expect(of('en', 'en-US', 'en', 'en-GB', 'ja', 'zh-CN', 'he')).toEqual(Array(6).fill('comma'))
  expect(of('en', 'de-DE', 'fr', 'nl-NL', 'pt-BR', 'es-ES', 'ru', 'en-DE', 'en-ZA')).toEqual(Array(8).fill('semicolon'))
  expect(of('en', 'de-CH', 'fr-CH', 'en-CH', 'de-LI')).toEqual(Array(4).fill('semicolon_point'))
  expect(of('de', 'de', 'de-AT', 'DE-de', 'en-US', 'ja')).toEqual(Array(5).fill('semicolon'))
  expect(of('de', 'de-CH', 'de-LI')).toEqual(['semicolon_point', 'semicolon_point'])
  // de is the language here, and not the beginning of another one
  expect(of('en', 'den', 'xx-nobody-knows-it', 'not a language')).toEqual(Array(3).fill('comma'))
})
