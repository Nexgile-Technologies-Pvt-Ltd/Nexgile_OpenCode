/** What the check of a database said stands in the reader's language; that the German page shows it so is in `company-map-walk-first-answer.e2e.ts`. */
import { expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { checkWords } from '../words'

setupI18n()
const words = (line: string) => checkWords(line, i18n.t)

test('in English each line stays as the check said it', () => {
  for (const line of ['The server answers in 12 ms.', 'It can read 2 tables and views.', 'It can read 1,234 tables and views.', 'The server takes the account.']) expect(words(line)).toBe(line)
})
test('what a server said itself is never taken for a line of the check', () => {
  for (const line of ['', 'FATAL: It can read 12 tables and views.', 'It can read , tables and views. <b>', 'The server answers in {{time}} ms.', 'It can read 1 tables and views.\nand more']) expect(words(line)).toBe(line)
})
