/** Texts that strangers write: a page of HTML, and a mail as it goes over the net. Whatever stands in them, they are read once and in a moment. */
import { describe, expect, test } from 'bun:test'
import { everyPart, partsOf, textFrom } from '../mime.ts'
import { textOfPage, withoutNames } from '../page.ts'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const text = (one: Uint8Array): string => new TextDecoder().decode(one)

describe('a page', () => {
  test('gives its words, with a line for each paragraph and a space between two cells', () => {
    expect(textOfPage('<style>p{}</style><p>Dear&nbsp;Mia,</p><p>pay <b>12&nbsp;€</b><br>now</p><script>alert(1)</script><!-- no -->')).toMatch(/^Dear Mia,\n+pay 12 €\nnow$/)
    expect(textOfPage('<table><tr><td>Bolt</td><td>4</td></tr><tr><td>Nut</td><td>5</td></tr></table>')).toMatch(/^Bolt\s+4\s*\nNut\s+5$/)
    expect(textOfPage('a &lt;b&gt; &amp;amp; &#8364; &#x20AC; &unknown; &#99999999;')).toStartWith('a <b> &amp; € €')
    expect(withoutNames('&amp;lt; &quot;x&quot; &#39;')).toBe(`&lt; "x" '`)
  })
  test.each([
    ['links that nobody closes', '<a href="x">'.repeat(20_000)], ['signs', '<'.repeat(500_000)], ['ends without a beginning', '</td>'.repeat(200_000)], ['comments that nobody closes', '<!--'.repeat(200_000)],
    ['styles that nobody closes', '<style>'.repeat(100_000)], ['names that nobody ends', '&'.repeat(500_000)], ['spaces', ' '.repeat(1_000_000)], ['lines', '\n'.repeat(1_000_000)], ['breaks', '<br>'.repeat(300_000)],
  ])('is read in a moment: %s', (_, page) => {
    const began = performance.now()
    textOfPage(page)
    expect(performance.now() - began).toBeLessThan(1_000)
  })
})

describe('a mail', () => {
  const mail = (head: string, body: string): Uint8Array => bytes(`${head}\r\n\r\n${body}`)
  test('with parts in parts, whose bytes stand in every form', () => {
    const inner = ['--in', 'Content-Type: text/plain; charset="utf-8"', 'Content-Transfer-Encoding: quoted-printable', '', 'Gr=C3=BC=C3=9Fe, a =', 'long line', '--in', 'Content-Type: text/html', '', '<p>x</p>', '--in--', 'after'].join('\r\n')
    const all = everyPart(partsOf(mail('Subject: x\r\nContent-Type: multipart/mixed;\r\n boundary="out"', [
      'before', '--out', 'Content-Type: multipart/alternative; boundary=in', '', inner, '--out', `Content-Type: application/pdf; name="=?utf-8?B?${btoa('a b.pdf')}?="`, 'Content-Disposition: attachment', 'Content-Transfer-Encoding: base64', '', 'JVBE\r\nRi0x', '',
      '--out', "Content-Type: application/octet-stream\r\nContent-Disposition: attachment; filename*=utf-8''Gr%C3%B6%C3%9Fe.bin; filename=other.bin", '', 'raw', '--out', 'Content-Type: image/png\r\nContent-Disposition: inline; filename="logo.png"', '', '', '--out--',
    ].join('\r\n'))))
    expect(all.map(({ type, name, isInline, bytes: inside }) => [type, name, isInline, text(inside)])).toEqual([
      ['text/plain', null, false, 'Grüße, a long line'], ['text/html', null, false, '<p>x</p>'], ['application/pdf', 'a b.pdf', false, '%PDF-1'], ['application/octet-stream', 'Größe.bin', false, 'raw'], ['image/png', 'logo.png', true, ''],
    ])
  })
  test('without a head, without an end, with lines of one sign, and with nothing in it', () => {
    expect([partsOf(bytes('')), partsOf(bytes('\r\n\r\nHello'))].map((one) => [one.type, text(one.bytes)])).toEqual([['text/plain', ''], ['text/plain', '\r\nHello']])
    expect(everyPart(partsOf(mail('Content-Type: multipart/mixed; boundary=b', '--b\n\nfirst\n--b\n\nsecond, and it ends'))).map((one) => text(one.bytes))).toEqual(['first', 'second, and it ends'])
    // a border in the middle of a line is none, and nor is one of another
    expect(everyPart(partsOf(mail('Content-Type: multipart/mixed; boundary=b', '--b\r\n\r\na --b\r\n--other\r\n--b--'))).map((one) => text(one.bytes))).toEqual(['a --b\r\n--other'])
    expect(partsOf(mail('Content-Type: multipart/mixed', 'no border')).parts).toEqual([])
    expect(text(partsOf(mail('Content-Transfer-Encoding: base64', '%%% SGVsbG8 = x')).bytes)).toStartWith('Hello')
  })
  test('is not opened deeper or in more parts than anybody sends', () => {
    let nested = 'the end'
    for (let index = 0; index < 100; index++) nested = `Content-Type: multipart/mixed; boundary=b${index}\r\n\r\n--b${index}\r\n${nested}\r\n--b${index}--`
    expect(everyPart(partsOf(bytes(nested))).length).toBe(1)
    expect(everyPart(partsOf(mail('Content-Type: multipart/mixed; boundary=b', '--b\r\n\r\nx\r\n'.repeat(5_000)))).length).toBeLessThan(500)
  })
  test.each([
    ['borders', mail('Content-Type: multipart/mixed; boundary=b', '--b\n'.repeat(500_000))], ['lines of the head', bytes('a\r\n'.repeat(500_000))], ['a line that goes on', bytes(`X: a\r\n${' b\r\n'.repeat(100_000)}`)],
    ['signs of a name', mail(`Content-Type: text/plain; name="${'=?'.repeat(200_000)}"`, 'x')], ['spaces of a name', mail(`Content-Type: text/plain${' ;'.repeat(100_000)}`, 'x')], ['quoted signs', mail('Content-Transfer-Encoding: quoted-printable', '='.repeat(1_000_000))],
  ])('is read in a moment: many %s', (_, one) => {
    const began = performance.now()
    partsOf(one)
    expect(performance.now() - began).toBeLessThan(1_500)
  })
  test('in an old alphabet, and in one that nobody knows', () => {
    expect([textFrom(new Uint8Array([0x47, 0x72, 0xf6, 0xdf, 0x65]), 'text/plain; charset="iso-8859-1"'), textFrom(new Uint8Array([0x47, 0xff]), 'text/plain; charset=made-up')]).toEqual(['Größe', 'Gÿ'])
  })
})
