import { describe, expect, test } from 'bun:test'
import { secretCleaner, withoutSecrets } from '../index.ts'

/** Signs that each way of writing changes, around a piece that no way does. */
const SECRET = `p/+"Kq7Marker"%&='<\\é 💶x`
const html = (text: string) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#39;').replaceAll('<', '&lt;')
const base64 = (text: string) => Buffer.from(text).toString('base64')

const WAYS: Array<[string, (text: string) => string]> = [
  ['as it is', (text) => text],
  ['in an address', encodeURIComponent],
  ['in an address with small letters', (text) => encodeURIComponent(text).replaceAll(/%../g, (hex) => hex.toLowerCase())],
  ['in an address that lies in an address', (text) => encodeURIComponent(encodeURIComponent(text))],
  ['as a field of a form', (text) => new URLSearchParams({ q: text }).toString().slice(2)],
  ['in JSON', (text) => JSON.stringify(text)],
  ['in JSON in JSON in JSON', (text) => JSON.stringify(JSON.stringify(JSON.stringify(text)))],
  ['in JSON of PHP', (text) => JSON.stringify(text).replaceAll('/', '\\/')],
  ['in JSON of .NET', (text) => JSON.stringify(text).replaceAll(/\\"|[+&'<é]|[\ud800-\udfff]/g, (sign) => `\\u${(sign === '\\"' ? '"' : sign).charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`)],
  ['on a page', html],
  ['on a page with numbers', (text) => text.replaceAll(/[^A-Za-z0-9]/gu, (sign) => `&#x${sign.codePointAt(0)!.toString(16)};`)],
  ['on a page in a page', (text) => html(html(text))],
  ['in base64', base64],
  ['in base64 for an address', (text) => Buffer.from(text).toString('base64url')],
  ['in digits', (text) => Buffer.from(text).toString('hex')],
  ['in large digits', (text) => Buffer.from(text).toString('hex').toUpperCase()],
]

describe('a secret in the text of somebody else', () => {
  for (const [way, write] of WAYS) {
    test(`is taken out ${way}, and the words around it stay`, () => {
      const clean = withoutSecrets(`Your key ${write(SECRET)} is not known. Key: ${write(SECRET)}`, [SECRET])
      expect(clean.replaceAll(/["\\]/g, '')).toBe('Your key [secret] is not known. Key: [secret]')
    })
  }

  test('is taken out of a longer text that somebody wrote in base64 as a whole', () => {
    for (const before of ['', 'Bearer ', 'Basic x', 'agents:', '{"authorization":"Bearer ']) {
      for (const after of ['', '"', '"}', ' and more']) {
        for (const alphabet of ['base64', 'base64url'] as const) {
          const said = Buffer.from(`${before}${SECRET}${after}`).toString(alphabet)
          const clean = withoutSecrets(`debug=${said};`, [SECRET])
          expect(clean).toContain('[secret]')
          // what is left holds at most the edges of it
          const left = clean.split('[secret]').map((piece) => Buffer.from(piece.replace('debug=', ''), alphabet).toString('latin1')).join('')
          for (const piece of ['Kq7', 'Mark', 'arker']) expect(left).not.toContain(piece)
        }
      }
    }
  })

  test('is taken out when several are known and one stands in the other, also with a line break in it', () => {
    const [long, short] = ['made-up-token-long', 'made-up-token']
    expect(withoutSecrets(`${short} ${long} ${short}`, [short, long])).toBe('[secret] [secret] [secret]')
    const key = `-----BEGIN PRIVATE KEY-----\nMIIEvQ+/a\r\nIBADAN==\n-----END PRIVATE KEY-----`
    expect(withoutSecrets(`{"key":${JSON.stringify(key)}} ${key} ${encodeURIComponent(key)}`, [key])).toBe('{"key":"[secret]"} [secret] [secret]')
  })

  test('that has two or three signs is not looked for, because every text would have it', () => {
    expect(withoutSecrets('The day is over', ['day', 'he', ''])).toBe('The day is over')
    expect(withoutSecrets('nothing', [])).toBe('nothing')
  })

  test('of any length is found, and no text makes the search long', () => {
    for (const signs of [9_000, 20_000, 400_000]) {
      const long = Array.from({ length: signs / 4 }, (_, at) => `+/"${String.fromCharCode(0x4e00 + (at % 20_000))}`).join('')
      expect(secretCleaner([long])(`<${long}|${encodeURIComponent(long)}|${JSON.stringify(long).slice(1, -1)}|${base64(long)}>`)).toBe('<[secret]|[secret]|[secret]|[secret]>')
    }
    const clean = secretCleaner([SECRET, `\\${'%25'.repeat(3)}&amp;x`, 'a'.repeat(200) + '/b'])
    const began = performance.now()
    for (const piece of ['\\', '%25', '&amp;', 'a', '\\u', 'p/+"Kq7Marke']) {
      const text = piece.repeat(Math.ceil(300_000 / piece.length))
      expect(clean(text)).toBe(text)
    }
    expect(performance.now() - began).toBeLessThan(5_000)
  })
})
