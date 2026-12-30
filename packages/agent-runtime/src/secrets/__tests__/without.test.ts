import { describe, expect, test } from 'bun:test'
import { inTurns, Turns } from '../../clock/index.ts'
import { longestStop } from '../../testing/standstill.ts'
import { cleanedValue, secretCleaner, withoutSecrets } from '../index.ts'
import { valueCleaned, withoutMasked, withoutSecret } from '../without.ts'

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
  ['in JSON of .NET', (text) => JSON.stringify(text).replaceAll(/\\([^"])|\\"|[+&'<é]|[\ud800-\udfff]/g, (sign, other) => (other ? sign : `\\u${(sign === '\\"' ? '"' : sign).charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`))],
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

  describe('in base64 as a whole', () => {
    const TOKEN = 'x7Rk2mPq9TfWc4YbZs8LhNd3VgJe6UaQ1oKi5CtBw0EuXrSyHnMvDzGpFlAj' // gitleaks:allow: a test value, not a secret (OPS-05)
    const inLines = (text: string, signs: number, end: string) => text.replaceAll(new RegExp(`.{${signs}}`, 'g'), (line) => line + end) + end
    const ends: Array<[string, (text: string) => string]> = [
      ['as they are', (text) => text],
      ['in JSON', (text) => JSON.stringify(text)],
      ['in JSON in JSON', (text) => JSON.stringify(JSON.stringify(text))],
      ['in an address', encodeURIComponent],
      ['on a page', (text) => text.replaceAll(/[\r\n]/g, (sign) => `&#${sign.charCodeAt(0)};`)],
    ]
    for (const signs of [60, 64, 76]) {
      for (const [way, write] of ends) {
        test(`it is found in lines of ${signs} signs, with the ends of the lines ${way}`, () => {
          for (const end of ['\n', '\r\n']) {
            for (const before of ['', 'Bearer ', 'a:', '{"authorization":"Bearer ']) {
              const lines = inLines(base64(`${before}${TOKEN}", "more": "and more"}`), signs, end)
              const clean = withoutSecrets(`debug: ${write(lines)} and the rest`, [TOKEN])
              expect(clean).toContain('[secret]')
              expect(clean).toEndWith(' and the rest')
              const left = clean.replace('debug: ', '').split('[secret]').map((piece) => Buffer.from(piece.replace(/\\+[rn]|%0[AD]|&#1[03];/g, ''), 'base64').toString('latin1')).join('')
              for (let at = 2; at + 4 < TOKEN.length - 2; at++) expect(left).not.toContain(TOKEN.slice(at, at + 4))
            }
          }
        })
      }
    }

    test('it is found where base64 has a plus or a slash, in an address and in the JSON of PHP', () => {
      const ways: Array<(text: string) => string> = [encodeURIComponent, (text) => encodeURIComponent(encodeURIComponent(text)), (text) => text.replaceAll('/', '\\/'), (text) => text.replaceAll('+', '\\u002b').replaceAll('/', '\\u002F'), (text) => text.replaceAll('+', '&#43;').replaceAll('/', '&#x2F;')]
      let signs = ''
      for (const [at, odd] of ['~', '~', '~', '?', '?', '?', '>', '>', '>'].entries()) {
        const secret = `made${'x'.repeat(at % 3)}Up8Q${odd}Token${odd}${odd}${odd}End`
        for (const before of ['', 'Bearer ', 'a:b']) {
          const coded = base64(`${before}${secret}`)
          signs += coded.replaceAll(/[^+/]/g, '')
          for (const write of ways) {
            const clean = withoutSecrets(`https://made-up.test/?auth=${write(coded)}&more=1`, [secret])
            expect(clean).toStartWith('https://made-up.test/?auth=')
            expect(clean).toContain('[secret]')
            expect(clean).toEndWith('&more=1')
            const left = Buffer.from(clean.slice(27, -7).split('[secret]').join(''), 'base64').toString('latin1')
            expect(left).not.toMatch(/Up8|Tok|ken/)
          }
        }
      }
      expect(new Set(signs)).toEqual(new Set('+/'))
    })

    test('the text around it stays as it is, with its lines', () => {
      const text = `one\r\ntwo%0Athree \\n &#10; a+b/c=d %2B\n${base64(TOKEN)}\nfour\n\n`
      expect(withoutSecrets(text, [TOKEN])).toBe(text.replace(base64(TOKEN), '[secret]'))
      const nothing = text.replace(base64(TOKEN), 'nothing')
      expect(withoutSecrets(nothing, [TOKEN])).toBe(nothing)
    })
  })

  test('is taken out where it stands as a number, and other numbers stay', () => {
    const clean = secretCleaner(['4711081512345', '98765432109876543210', '0081547'])
    const value = { key: 4711081512345, more: [98765432109876543210, 81547, 47110815, 1, 0.5, -3, 1e21, true, null], '4711081512345': 'a', text: 'key 4711081512345' }
    expect(cleanedValue(value, clean)).toEqual({ key: '[secret]', more: ['[secret]', '[secret]', 47110815, 1, 0.5, -3, 1e21, true, null], '[secret]': 'a', text: 'key [secret]' })
  })

  test('in a large value is looked for in pieces of time', async () => {
    const value = Array.from({ length: 20_000 }, (_, i) => ({ id: `inv-${i}`, note: i % 100 === 0 ? `key ${SECRET}` : `Main Street ${i}` }))
    const clean = secretCleaner([SECRET])
    let cleaned: unknown
    const stopped = await longestStop(async () => {
      cleaned = await inTurns(valueCleaned(value, clean), new Turns())
    })
    expect(Bun.deepEquals(cleaned, cleanedValue(value, clean))).toBe(true)
    expect(JSON.stringify(cleaned).split('key [secret]').length - 1).toBe(200)
    expect(stopped).toBeLessThan(250)
  })

  test('with many backslashes is found in each way of writing, and a text of backslashes does not make the search long', () => {
    const run = '\\'.repeat(12)
    for (const secret of [`${run}a`, `ab${run}"x`, `${run}\n${run}/`, `ab ${run}`, `${run}é${run}💶x`]) {
      for (const [way, write] of WAYS) expect([way, withoutSecrets(`<${write(secret)}>`, [secret]).replaceAll(/["\\]/g, '')]).toEqual([way, '<[secret]>'])
      const clean = secretCleaner([secret])
      const text = '\\'.repeat(100_000)
      const began = performance.now()
      expect(clean(text)).toBe(text)
      expect(performance.now() - began).toBeLessThan(1_000)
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

describe('a key that a vendor shows in part', () => {
  const key = 'sk-made0up0key0021f'
  test.each([
    ['Your api key: ****021f is invalid', 'Your api key: [secret] is invalid'],
    ['Incorrect API key provided: sk-made*****************021f.', 'Incorrect API key provided: [secret].'],
    ['key sk-m...21f, key sk-made…, key …1f', 'key [secret], key [secret], key [secret]'],
  ])('%s', (said, clean) => expect(withoutMasked(said, [key])).toBe(clean))

  test('other stars and dots stay, and so does a single sign', () => {
    for (const said of ['** 021f **', 'wait...', '…f', '***other***', 'a...b', 'It is 021f', '***']) expect(withoutMasked(said, [key])).toBe(said)
    expect(withoutMasked('****021f', [])).toBe('****021f')
    const began = performance.now()
    withoutMasked('a'.repeat(200_000) + '*'.repeat(200_000), [key])
    expect(performance.now() - began).toBeLessThan(2_000)
  })
})

test('what a system says to one secret has none of its parts and none of its last signs', () => {
  const said = (secret: string) => withoutSecret('The shop does not know wg-2027-next (****next) of the user shop.', secret)
  expect(said('wg-2027-next')).toBe('The shop does not know [secret] ([secret]) of the user shop.')
  expect(said(JSON.stringify({ username: 'shop', password: 'wg-2027-next' }))).toBe('The shop does not know [secret] ([secret]) of the user shop.')
  for (const other of ['another one', '{ no JSON', '{"password": 7}']) expect(said(other)).toContain('wg-2027-next (****next)')
})
