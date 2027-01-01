/** What comes along with a key that somebody copies, and what is kept of it (pasted-key.ts). */
import { describe, expect, test } from 'bun:test'
import { pastedKey } from '../pasted-key'

const KEY = 'sk-made-up_0123456789'

describe('a pasted key', () => {
  for (const [name, text, left] of [
    ['alone', KEY, []],
    ['with the line break of its line', `${KEY}\r\n`, []],
    ['with a blank behind it', `${KEY} `, [null]],
    ['with a blank before it and an empty line', `\n  ${KEY}\n\n`, []],
    ['in quotation marks', `"${KEY}"`, ['"…"']],
    ['in those of Word', `“${KEY}”`, ['“…”']],
    ['in the German ones', `„${KEY}“`, ['„…“']],
    ['in those of a chat for code', `\`${KEY}\``, ['`…`']],
    ['out of a list', `"${KEY}",`, ['"…"']],
    ['out of an example', `Bearer ${KEY}`, ['Bearer']],
    ['out of an example with the name of the header', `Authorization: bearer ${KEY}`, ['Bearer']],
    ['out of a file with settings', `OPENAI_API_KEY=${KEY}`, ['OPENAI_API_KEY=']],
    ['out of a file with settings, in quotation marks', `export SHOP_KEY = '${KEY}'\n`, ['SHOP_KEY=', "'…'"]],
    ['out of PowerShell', `$env:SHOP_KEY="Bearer ${KEY}"`, ['SHOP_KEY=', '"…"', 'Bearer']],
    ['out of an example that stood in quotation marks', `"Bearer ${KEY}"`, ['"…"', 'Bearer']],
    ['broken in two by a narrow window', `${KEY.slice(0, 9)}\n  ${KEY.slice(9)}`, []],
  ] as const) test(name, () => expect(pastedKey(text)).toEqual({ text: KEY, left: [...left] }))

  for (const [name, text] of [
    ['a password with a blank in it', 'correct horse battery'],
    ['one in which quotation marks stand', `a"b"c`],
    ['one that only begins with one', `"abc`],
    ['a sentence in quotation marks', '"correct horse"'],
    ['two values in quotation marks', '"a","b"'],
    ['what looks like a name, in small letters', 'some_name=value'],
    ['one word with an equals sign, as at the end of a key', 'QUJDREVG=='],
    ['a name without a value', 'OPENAI_API_KEY='],
    ['nothing but quotation marks', '""'],
    ['the word alone', 'Bearer'],
    ['a name and a password', 'mara:Bearer x y'],
  ] as const) test(`is kept: ${name}`, () => expect(pastedKey(text)).toEqual({ text, left: [] }))

  test('a file is no key of one line', () => {
    expect(pastedKey('-----BEGIN PRIVATE KEY-----\nTUFERSBVUA==\n-----END PRIVATE KEY-----\n')).toBeNull()
    expect(pastedKey('{\n  "key": "value"\n}')).toBeNull()
  })

  test('only blanks are nothing', () => expect(pastedKey(' \n ')).toEqual({ text: '', left: [] }))

  test('a long text takes no time', () => {
    const from = performance.now()
    for (const text of [`a${' '.repeat(200_000)}b`, ' '.repeat(200_000) + 'x', `"${'a'.repeat(200_000)}`, `${'A_'.repeat(100_000)}`, `Bearer ${' '.repeat(200_000)}a b`, `${'\n \n'.repeat(60_000)}x`]) pastedKey(text)
    expect(performance.now() - from).toBeLessThan(500)
  })
})
