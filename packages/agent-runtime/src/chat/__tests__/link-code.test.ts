import { expect, test } from 'bun:test'
import { codeIn } from '../link-code.ts'

test('the number of the page in a message, as people type it and as a chat or a page gives it to who copies it', () => {
  for (const text of ['482913', ' 482 913 ', '482-913', '482\u{2011}913', '482–913', '482\u{A0}913\n', '\u{200B}482913\u{FEFF}', '４８２ ９１３', '٤٨٢٩١٣']) expect([text, codeIn(text)]).toEqual([text, '482913'])
})

test('a message that says something else holds none', () => {
  for (const text of ['', '48291', '4829134', '48 29 13', 'Order 482913', '482913 please', '482  913', '482.913']) expect([text, codeIn(text)]).toEqual([text, null])
})
