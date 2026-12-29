/**
 * What the spreadsheet of this person takes between two cells of a file, and in its numbers. Excel goes by the region of the computer: a semicolon wherever
 * a number is written 1,5, and else a comma. A line with the wrong one lands in one single cell. A page cannot read the region, and the language
 * of the browser says it best: somebody in Paris reads the Console in English, and has a French Excel.
 */
import type { Language } from '../i18n/index.ts'

/** Where a number is written 1.5 and a list has semicolons all the same. */
const POINT_AND_SEMICOLON = /-(?:CH|LI)\b/i

export function separatorFor(language: Language, browser: string = navigator.language): 'comma' | 'semicolon' | 'semicolon_point' {
  // English is read everywhere. Whoever chose German in a browser of another language has a German spreadsheet more likely than that one
  const region = language === 'en' || new RegExp(`^${language}\\b`, 'i').test(browser) ? browser : language
  if (POINT_AND_SEMICOLON.test(region)) return 'semicolon_point'
  try {
    return new Intl.NumberFormat(region).format(1.5).includes(',') ? 'semicolon' : 'comma'
  } catch {
    // a browser with a language that nobody knows
    return 'comma'
  }
}
