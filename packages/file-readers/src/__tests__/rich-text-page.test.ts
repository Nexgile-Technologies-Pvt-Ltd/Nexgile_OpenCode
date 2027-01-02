import { describe, expect, test } from 'bun:test'
import { madeFrom, pageInside } from '../rich-text-page.ts'
import { wrappedPage } from '../testing/rich-text.ts'

const bytes = (rich: string): Uint8Array => new Uint8Array(Buffer.from(rich, 'latin1'))
const inside = (rich: string) => pageInside(bytes(rich))
const HEAD = '{\\rtf1\\ansi\\ansicpg1252\\fromhtml1 \\deff0{\\fonttbl{\\f0\\fswiss Arial;}{\\f1\\fswiss\\fcharset204 Arial;}{\\f2\\fnil\\fcharset128 MS Gothic;}{\\f3\\fnil\\fcharset2 Wingdings;}}\\uc1\\pard\\plain\\f0 '

describe('the page that Outlook has wrapped into rich text', () => {
  test('comes out as it was sent: its styles, its tags, its words and its signs', () => {
    const page = `<html><head><style><!--\n.old { text-decoration: line-through }\n\tp { margin: 0 }\n--></style></head><body><p class="old">1.200 € für „Lampe“</p><p>{\\neu} &amp; <b>980</b>&nbsp;€ 😀</p><img src="cid:image001.png@01DB" alt="a {b}"></body></html>`
    const { html, isWhole } = inside(wrappedPage(page))
    expect(isWhole).toBe(true)
    expect(html.replaceAll('\r\n', '\n')).toBe(page)
  })

  test('words for programs without pages are no part of it, and a tag between them is', () => {
    expect(inside(`${HEAD}{\\*\\htmltag64 <p>}\\htmlrtf {\\b\\htmlrtf0 One\\htmlrtf \\par}\\htmlrtf0 {\\*\\htmltag72 </p>}\\htmlrtf old words {\\*\\htmltag148 <hr>} more\\htmlrtf0  two}`).html).toBe('<p>One</p><hr> two')
    expect(inside(`${HEAD}\\htmlrtf1 gone\\htmlrtf0 there}`).html).toBe('there')
    // the end of a group gives back what was before it
    expect(inside(`${HEAD}a\\htmlrtf {\\htmlrtf0 b} c\\htmlrtf0 d}`).html).toBe('abd')
  })

  test('each letter is in the encoding of its font, and a tag in that of the whole text', () => {
    expect(inside(`${HEAD}\\'fc \\htmlrtf\\f1\\htmlrtf0 \\'d6\\'e5\\'ed\\'e0 {\\*\\htmltag84 <b title="\\'fc">}\\f2 \\'93\\'fa\\'96\\'7b \\'83J \\'83\r\n\\'5c}`).html).toBe('ü Цена <b title="ü">日本 カ ソ')
    // a font that says no encoding has that of the text
    expect(inside(HEAD.replace('ansicpg1252', 'ansicpg1250').concat("\\'b3\\'f3d\\'9f}")).html).toBe('łódź')
  })

  test('signs by their number, with and without one for old programs', () => {
    expect(inside(`${HEAD}\\u8364?\\u8364\\'80 \\uc0\\u8364 x{\\uc2\\u26085\\'93\\'fa}\\u8211 y \\uc1\\u-10179?\\u-8704? \\u8364\\{z}`).html).toBe('€€ €x日–y 😀 €z')
    expect(inside(`${HEAD}\\u55357?x \\u-8704?y}`).html).toBe('x �y')
  })

  test('room, ends of lines and signs with a name', () => {
    expect(inside(`${HEAD}a\\tab b\\par c\\line d\\\r\ne\\~f\\_g\\-h\\lquote i\\rquote\\ldblquote j\\rdblquote\\endash\\emdash\\bullet }`).html).toBe('a\tb\r\nc\r\nd\r\ne\u00a0f‑g\u00adh‘i’“j”–—•')
  })

  test('what the file says of itself, pictures and unknown groups are left out', () => {
    expect(inside(`${HEAD}{\\info{\\title secret}}{\\*\\generator x;}{\\*\\mhtmltag84 <img src="other">}{\\stylesheet{\\s0 Normal;}}{\\pict\\pngblip 89504e47}{\\*\\unknown{\\*\\htmltag84 <b>}}{\\pict\\bin5 }}}}}}seen}`).html).toBe('seen')
  })

  test('only the first words of the file say that there is a page in it', () => {
    expect(madeFrom(bytes(wrappedPage('<p>x</p>')))).toBe('page')
    expect(madeFrom(bytes('{\\rtf1\\ansi\\ansicpg1252\\fromtext \\fbidis \\deff0{\\fonttbl}x}'))).toBe('plain text')
    expect(madeFrom(bytes('{\\rtf1\\adeflang1025\\ansi\\ansicpg1252\\uc1\\adeff31507\\deff0 \\\\fromhtml1}'))).toBeNull()
    expect(madeFrom(bytes('{\\rtf1\\ansi\\fromhtml0 x}'))).toBeNull()
    expect(madeFrom(bytes('{\\rtf1\\ansi {\\b\\fromhtml1 x}}'))).toBeNull()
  })

  test('cut off at every place: it says so, and nothing fails', () => {
    const whole = bytes(wrappedPage('<table><tr><td>Lampe</td><td>39,90 €</td></tr></table>'))
    const all = pageInside(whole).html
    for (let size = 0; size < whole.length; size++) {
      const { html, isWhole } = pageInside(whole.slice(0, size))
      expect(isWhole).toBe(false)
      expect(html.length).toBeLessThanOrEqual(all.length)
    }
  })

  test('a file that only opens groups, or is one long word, is read at once', () => {
    const started = performance.now()
    expect(pageInside(bytes(`{\\rtf1\\ansi\\fromhtml1 ${'{'.repeat(2_000_000)}`))).toEqual({ html: '', isWhole: false })
    expect(pageInside(bytes(`{\\rtf1\\ansi\\fromhtml1 \\${'a'.repeat(2_000_000)}}`)).isWhole).toBe(true)
    expect(pageInside(bytes(`{\\rtf1\\ansi\\fromhtml1 \\b${'9'.repeat(2_000_000)}}`)).isWhole).toBe(true)
    expect(pageInside(bytes(`{\\rtf1\\ansi\\fromhtml1 {\\pict\\bin99999999999 ${'x'.repeat(100)}}}`)).isWhole).toBe(false)
    expect(performance.now() - started).toBeLessThan(3_000)
  })
})
