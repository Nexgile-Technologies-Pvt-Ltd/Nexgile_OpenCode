/** What stands behind the "#" of the address: the whole link, and nothing that a mail program or a person has added or lost. */
import { expect, test } from 'bun:test'
import { linkIn } from '../link.ts'

const SECRET = 'ImMA9FUaUxzltS6XIgxv9jSakBP7K-DnBOVHoXQhc_A' // gitleaks:allow: a test value, not a secret (OPS-05)
const LINK = `01a2bb0b-0793-73c9-9c2e-76e4c80c565d.12.${SECRET}`
const WHOLE = { invitation: '01a2bb0b-0793-73c9-9c2e-76e4c80c565d', number: 12, secret: SECRET, wants: null }

test('a whole link is read, also with what a mail program takes into it', () => {
  for (const more of ['', '.', ',', ')', '>', '?utm_source=x', '%3E', ' and more', '\n', '&x=1']) expect(linkIn(LINK + more)).toEqual(WHOLE)
})

test('a link without one of its parts is none, and what is too long is none either', () => {
  for (const text of ['', '#', '.', '..', 'a.1', 'a.1.', '.1.b', 'a..b', 'a.0.b', 'a.-1.b', 'a.x.b', 'a.1234567890.b', `${'a'.repeat(101)}.1.b`, 'a/b.1.c', '%.1.b']) expect(linkIn(text)).toBeNull()
})

test('the two links of an email say which answer was pressed, and nothing else is taken for one', () => {
  for (const wants of ['yes', 'no'] as const) for (const more of ['', '.', '>', '?utm_source=x']) expect(linkIn(`${LINK}.${wants}${more}`)).toEqual({ ...WHOLE, wants })
  for (const more of ['.yesterday', '.maybe', '.YES', '..yes', ' .no']) expect(linkIn(LINK + more)).toEqual(WHOLE)
})
