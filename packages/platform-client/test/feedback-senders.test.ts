/** BTN-1: the allowed addresses of a feedback sender, what a message must keep to, its title and its page. */
import { describe, expect, test } from 'bun:test'
import {
  checkSentFeedback,
  CreateFeedbackSenderBody,
  isDevelopmentAddress,
  matchingAddress,
  pageOfMessage,
  SendFeedbackBody,
  senderAddress,
  titleOfWords,
  UpdateFeedbackSenderBody,
} from '../src/index.ts'

const address = (typed: string) => {
  const read = senderAddress(typed)
  return read.ok ? read.address : `no: ${read.problem}`
}

describe('an address a person types', () => {
  test.each([
    ['https://shop.example', 'https://shop.example'],
    ['shop.example', 'https://shop.example'],
    ['  SHOP.Example  ', 'https://shop.example'],
    ['//shop.example', 'https://shop.example'],
    ['HTTPS://Shop.Example:443/', 'https://shop.example'],
    ['https://shop.example:8443', 'https://shop.example:8443'],
    ['shop.example:8443', 'https://shop.example:8443'],
    ['https://www.shop.example/basket?id=1#top', 'https://www.shop.example'],
    ['https://shop.example.', 'https://shop.example'],
    ['https://*.shop.example', 'https://*.shop.example'],
    ['*.Shop.example', 'https://*.shop.example'],
    ['https://*.shop.example:8443/', 'https://*.shop.example:8443'],
    ['https://bücher.example', 'https://xn--bcher-kva.example'],
    ['https://192.0.2.7:9000', 'https://192.0.2.7:9000'],
    ['localhost:5173', 'http://localhost:5173'],
    ['http://localhost', 'http://localhost'],
    ['http://127.0.0.1:3000/x', 'http://127.0.0.1:3000'],
    ['http://[::1]:3000', 'http://[::1]:3000'],
    ['https://localhost:5173', 'https://localhost:5173'],
  ])('%p is kept as %p', (typed, kept) => expect(address(typed)).toBe(kept))

  test.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['shop', 'not_an_address'],
    ['shop example', 'not_an_address'],
    ['https://', 'not_an_address'],
    ['https://shop..example', 'not_an_address'],
    ['https://shop.example:99999', 'not_an_address'],
    ['mailto:ann@shop.example', 'not_an_address'],
    ['http://shop.example', 'not_https'],
    ['ftp://shop.example', 'not_https'],
    ['capacitor://localhost', 'not_https'],
    ['javascript://alert(1)', 'not_https'],
    ['https://*', 'wildcard'],
    ['https://*.example', 'wildcard'],
    ['https://*.*.shop.example', 'wildcard'],
    ['https://shop.*.example', 'wildcard'],
    ['https://sh*p.example', 'wildcard'],
    ['https://*.192.0.2.7', 'wildcard'],
    ['http://*.localhost', 'wildcard'],
    ['https://ann:secret@shop.example', 'credentials'],
    [`https://${'a'.repeat(60)}.${'b.'.repeat(130)}example`, 'too_long'],
  ])('%p is refused: %p', (typed, problem) => expect(address(typed)).toBe(`no: ${problem}`))

  test('the developer\'s own machine is known as such, a name that only looks like it is not', () => {
    for (const a of ['http://localhost', 'http://localhost:5173', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'https://localhost']) expect([a, isDevelopmentAddress(a)]).toEqual([a, true])
    for (const a of ['https://localhost.shop.example', 'https://127.0.0.1.shop.example', 'https://shop.example']) expect([a, isDevelopmentAddress(a)]).toEqual([a, false])
  })
})

describe('the origin a browser says', () => {
  const list = ['https://shop.example', 'https://*.shop.example', 'https://app.shop.example:8443', 'http://localhost:5173', 'https://*.pay.example:9000']
  test.each([
    ['https://shop.example', 'https://shop.example'],
    ['https://SHOP.example', 'https://shop.example'],
    ['https://shop.example:443', 'https://shop.example'],
    ['https://www.shop.example', 'https://*.shop.example'],
    ['https://app.shop.example:8443', 'https://app.shop.example:8443'],
    ['http://localhost:5173', 'http://localhost:5173'],
    ['https://eu.pay.example:9000', 'https://*.pay.example:9000'],
  ])('%p is allowed by %p', (origin, by) => expect(matchingAddress(list, origin)).toBe(by))

  test.each([
    'http://shop.example', // not encrypted
    'https://shop.example:8443', // another port
    'https://www.shop.example:8443',
    'https://a.b.shop.example', // two levels
    'https://shop.example.evil.example',
    'https://evilshop.example',
    'https://evil-shop.example',
    'https://pay.example:9000', // the level itself is not below it
    'https://eu.pay.example',
    'http://localhost:5174',
    'http://localhost',
    'null', // a sandboxed iframe, a file
    '',
    'https://shop.example/', // no browser says this
    'https://shop.example/basket',
    'https://ann@shop.example',
    'https://shop.example https://evil.example',
    'https://*.shop.example',
    'capacitor://localhost',
    'https://shop.example#x',
  ])('%p is not allowed', (origin) => {
    // the star itself is no name a browser says; it matches only as one more level, which it is not
    expect(matchingAddress(list, origin)).toBeNull()
  })
  test('no origin, and an empty list, allow nothing', () => {
    expect(matchingAddress(list, null)).toBeNull()
    expect(matchingAddress(list, undefined)).toBeNull()
    expect(matchingAddress([], 'https://shop.example')).toBeNull()
  })
})

describe('the shape of what is sent', () => {
  const ok = (body: unknown) => SendFeedbackBody.safeParse(body).success
  test('a message needs its words; unknown fields, files of other kinds and too many of them are refused', () => {
    expect(ok({ text: 'It broke' })).toBe(true)
    expect(ok({})).toBe(false)
    expect(ok({ text: 5 })).toBe(false)
    expect(ok({ text: 'x', admin: true })).toBe(false)
    expect(ok({ text: 'x', kind: 'rant' })).toBe(false)
    expect(ok({ text: 'x', id: 'short' })).toBe(false)
    expect(ok({ text: 'x', id: "1'; drop table feedback_items --" })).toBe(false)
    const picture = { name: 'a.png', contentType: 'image/png', sizeBytes: 10 }
    expect(ok({ text: 'x', picture })).toBe(true)
    expect(ok({ text: 'x', picture: { ...picture, contentType: 'image/svg+xml' } })).toBe(false)
    expect(ok({ text: 'x', picture: { ...picture, contentType: 'image/gif' } })).toBe(false)
    expect(ok({ text: 'x', picture: { ...picture, sizeBytes: 5 * 1024 * 1024 } })).toBe(true)
    expect(ok({ text: 'x', picture: { ...picture, sizeBytes: 5 * 1024 * 1024 + 1 } })).toBe(false)
    expect(ok({ text: 'x', picture: { ...picture, sizeBytes: 0 } })).toBe(false)
    const file = { name: 'a.log', contentType: 'text/plain', sizeBytes: 10 }
    expect(ok({ text: 'x', picture, files: [file, file] })).toBe(true)
    expect(ok({ text: 'x', files: [file, file, file] })).toBe(false)
    expect(ok({ text: 'x', files: [{ ...file, contentType: 'text/html' }] })).toBe(false)
    expect(ok({ text: 'x', errors: Array.from({ length: 6 }, () => ({ message: 'e' })) })).toBe(false)
  })

  test('the limits of the words are in characters, a name or an address needs the agreement', () => {
    const rules = (body: Parameters<typeof checkSentFeedback>[0]) => checkSentFeedback(body).map((p) => `${p.field} ${p.rule}`)
    // nothing that anybody could see is nothing
    for (const text of ['', ' \n\t', '\u00A0', '\u200B', '\u200D\u200D', '\u202E', '\u00AD \u2060', '\uFEFF']) expect([text, rules({ text })]).toEqual([text, ['body.text required']])
    for (const text of ['.', '🎉', '👩‍💻', '\u200Fשלום', 'می‌خواهم', '\u200B\nx']) expect([text, rules({ text })]).toEqual([text, []])
    expect(rules({ text: '🎉'.repeat(4000) })).toEqual([])
    expect(rules({ text: '🎉'.repeat(4001) })).toEqual(['body.text max_chars'])
    expect(rules({ text: ' \n ' })).toEqual(['body.text required'])
    expect(rules({ text: 'a\u0000b' })).toEqual(['body.text control_characters'])
    expect(rules({ text: 'x', name: 'Ann', email: 'ann@shop.test', agreed: true })).toEqual([])
    expect(rules({ text: 'x', name: 'Ann' })).toEqual(['body.agreed agreement'])
    expect(rules({ text: 'x', email: 'ann@shop.test', agreed: false })).toEqual(['body.agreed agreement'])
    expect(rules({ text: 'x', email: 'ann', agreed: true })).toEqual(['body.email email'])
    expect(rules({ text: 'x', name: '  ' })).toEqual([])
  })

  test("a sender's name and addresses", () => {
    const ok = (body: unknown) => CreateFeedbackSenderBody.safeParse(body).success
    expect(ok({ name: 'Shop', addresses: ['shop.example'] })).toBe(true)
    expect(CreateFeedbackSenderBody.parse({ name: ' Phone app ' })).toEqual({ name: 'Phone app', addresses: [] })
    expect(ok({ name: '' })).toBe(false)
    expect(ok({ name: 'a\nb' })).toBe(false)
    expect(ok({ name: 'a\u202Eb' })).toBe(false)
    expect(ok({ name: 'x'.repeat(101) })).toBe(false)
    expect(ok({ name: 'Shop', addresses: Array.from({ length: 11 }, (_, i) => `s${i}.example`) })).toBe(false)
    const refused = CreateFeedbackSenderBody.safeParse({ name: 'Shop', addresses: ['shop.example', 'http://shop.example'] })
    expect(refused.error?.issues.map((i) => [i.path.join('.'), i.message])).toEqual([['addresses.1', 'must start with https:// (http:// only for localhost)']])
    expect(UpdateFeedbackSenderBody.safeParse({}).success).toBe(false)
  })
})

describe('a title from the words', () => {
  test.each([
    ['My basket was empty.', 'My basket was empty.'],
    ['\n\n  First line  \nsecond', 'First line'],
    ['a\tb   c', 'a b c'],
    ['\u202Eevil', 'evil'],
    [`${'word '.repeat(40)}`, `${'word '.repeat(32).trim()}…`],
    ['x'.repeat(200), `${'x'.repeat(160)}…`],
    ['🎉'.repeat(161), `${'🎉'.repeat(160)}…`],
  ])('%p', (text, title) => expect(titleOfWords(text)).toBe(title))
})

describe('the page a message came from', () => {
  test.each([
    ['https://shop.example/basket?token=abc#pay', 'https://shop.example/basket'],
    ['https://ann:pw@shop.example/basket', 'https://shop.example/basket'],
    ['/basket?id=7', '/basket'],
    ['Checkout, step 2', 'Checkout, step 2'],
    ['  /a\nb ', '/a b'],
    ['?only=query', null],
    ['', null],
    [undefined, null],
    ['javascript:alert(1)', 'javascript:alert(1)'],
  ])('%p is kept as %p', (page, kept) => expect(pageOfMessage(page)).toBe(kept))
  test('a long one is cut', () => expect([...pageOfMessage(`/${'é'.repeat(600)}`)!].length).toBe(500))
})
