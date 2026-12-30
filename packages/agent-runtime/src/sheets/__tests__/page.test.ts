/** Pages that a model has written (TLK-1): what may stand in one, and what is taken out and named. */
import { describe, expect, test } from 'bun:test'
import { Parser } from 'htmlparser2'
import { cleanPage, saysSomething } from '../page.ts'

const inBody = (source: string): string => /<body[^>]*>([\s\S]*)<\/body>/.exec(cleanPage(source).html)![1]!
/** What a reader of the clean page finds in it that could run or fetch something. */
function dangersIn(html: string): string[] {
  const found: string[] = []
  new Parser({ onopentag: (name, attributes) => { if (['script', 'iframe', 'object', 'form'].includes(name)) found.push(name); found.push(...Object.keys(attributes).filter((key) => key.startsWith('on') || key === 'src')) } }).end(html)
  return found
}
const refused = (source: string): string[] => cleanPage(source).refused.map(({ what, text }) => `${what}: ${text}`)

describe('what stays', () => {
  test('a page with its styles, its title and its tables', () => {
    const { html, title, refused: none } = cleanPage('<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>Umsatz 2027</title><style>h1 > b { color: #123 } @media print { h1 { color: black } }</style></head><body class="x"><h1 style="color: red">Umsatz <b>März</b></h1><table><tr><th scope="col">A</th></tr><tr><td colspan="2">1 &lt; 2 &amp; 3</td></tr></table></body></html>')
    expect(none).toEqual([])
    expect(title).toBe('Umsatz 2027')
    expect(html).toBe('<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Umsatz 2027</title><style>h1 > b { color: #123 } @media print { h1 { color: black } }</style></head><body class="x"><h1 style="color: red">Umsatz <b>März</b></h1><table><tr><th scope="col">A</th></tr><tr><td colspan="2">1 &lt; 2 &amp; 3</td></tr></table></body></html>')
    expect(cleanPage(html).html).toBe(html)
  })
  test('a part of a page becomes a whole one', () => {
    expect(inBody('<h1>Offer</h1>Text & more')).toBe('<h1>Offer</h1>Text &amp; more')
    expect(inBody('Only words')).toBe('Only words')
  })
  test('a drawing keeps its names as they are written in a file of its own', () => {
    expect(inBody('<svg viewBox="0 0 10 10"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="red"/></linearGradient></defs><title>A bar</title><rect fill="url(#g)" width="5" height="5"/><use href="#g"/></svg>')).toBe(
      '<svg viewBox="0 0 10 10"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="red"></stop></linearGradient></defs><title>A bar</title><rect fill="url(#g)" width="5" height="5"></rect><use href="#g"></use></svg>')
  })
  test('a picture in the page itself, and a link into the page', () => {
    expect(inBody('<img src="data:image/png;base64,iVBO" alt="A lamp"><a href="#end">Down</a>')).toBe('<img src="data:image/png;base64,iVBO" alt="A lamp"><a href="#end">Down</a>')
    expect(refused('<img src="data:image/png;base64,iVBO"><a href="#end">Down</a>')).toEqual([])
  })
  test('what was typed as text stays text', () => {
    expect(inBody('<p>&lt;script&gt;alert(1)&lt;/script&gt; &quot;“ümläut” 🎉 שלום</p>')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt; "“ümläut” 🎉 שלום</p>')
  })
  test('whether there is something to see', () => {
    expect(saysSomething(cleanPage('<script>x()</script>').html)).toBe(false)
    expect(saysSomething(cleanPage('<title>Only a title</title>').html)).toBe(false)
    expect(saysSomething(cleanPage('<p>x</p>').html)).toBe(true)
    expect(saysSomething(cleanPage('<svg><path d="M0 0"/></svg>').html)).toBe(true)
  })
})

describe('what is taken out and named', () => {
  test.each([
    ['a script', '<script src="https://a.test/x.js">steal()</script><p>x</p>', '<p>x</p>', ['script: <script> https://a.test/x.js']],
    ['a handler', '<p onclick="steal()" ONLOAD=x>x</p>', '<p>x</p>', ['script: onclick="steal()"', 'script: onload="x"']],
    ['a script in an address', '<a href="java\nscript:steal()">x</a>', '<a>x</a>', ['script: javascript:steal()']],
    ['a link that leads out', '<a href="https://a.test/?q=secret" target="_blank" ping="https://b.test">x</a>', '<a>x</a>', ['link: https://a.test/?q=secret', 'address: https://b.test']],
    ['a picture from outside', '<img src="https://a.test/x.png" srcset="https://a.test/y.png 2x" alt="A lamp">', '<img alt="A lamp">', ['address: https://a.test/x.png', 'address: https://a.test/y.png2x']],
    ['a form', '<form action="https://a.test"><label>Your password <input type="password"></label><button formaction="https://b.test">Send</button></form>', 'Your password Send', ['form: <form> https://a.test', 'form: <input>', 'form: <button> https://b.test']],
    ['frames', '<iframe src="https://a.test"><p>x</p></iframe><object data="x.swf"></object><embed src="y"><p>z</p>', '<p>z</p>', ['frame: <iframe> https://a.test', 'frame: <object> x.swf', 'frame: <embed> y']],
    ['another start of all addresses', '<base href="https://a.test/"><p>x</p>', '<p>x</p>', ['address: <base> https://a.test/']],
    ['a page that leads on by itself', '<meta http-equiv="refresh" content="0;url=https://a.test"><p>x</p>', '<p>x</p>', ['address: <meta> refresh']],
    ['a style from outside', '<link rel="stylesheet" href="https://a.test/x.css"><p>x</p>', '<p>x</p>', ['style: <link> https://a.test/x.css']],
    ['a style that fetches', '<p style="color: red; background: url(https://a.test/x.png)">x</p>', '<p style="color: red; background: none">x</p>', ['address: https://a.test/x.png']],
    ['HTML inside a drawing', '<svg><foreignObject><p>x</p></foreignObject><animate attributeName="href" to="javascript:x"/><circle r="1"/></svg>', '<svg><circle r="1"></circle></svg>', ['other: <foreignobject>', 'other: <animate>']],
    ['a drawing that fetches', '<svg><use href="https://a.test/x.svg#a"/><rect fill="url(https://a.test/#g)"/></svg>', '<svg><use></use><rect></rect></svg>', ['address: https://a.test/x.svg#a', 'address: url(https://a.test/#g)']],
    ['a film', '<video src="https://a.test/x.mp4" autoplay></video><p>x</p>', '<p>x</p>', ['address: <video> https://a.test/x.mp4']],
    ['the background of an old page', '<table background="https://a.test/x.png"><tr><td>x</td></tr></table>', '<table><tr><td>x</td></tr></table>', ['address: https://a.test/x.png']],
  ])('%s', (_what, source, left, named) => {
    expect(inBody(source)).toBe(left)
    expect(refused(source)).toEqual(named)
  })
  test('a style that hides what it wants', () => {
    for (const style of ['@import url("https://a.test/x.css"); p { color: red }', '@im\\70ort "https://a.test/x.css";', 'p { background: \\75 rl(https://a.test) }', 'p { background: u\\72l("https://a.test") }', 'p{background:image-set("https://a.test/x.png" 1x)}', '@font-face { font-family: x; src: url(https://a.test/x.woff) }', 'p{width:expression(steal())}']) {
      const { html, refused: named } = cleanPage(`<style>${style}</style><p>x</p>`)
      expect([style, /a\.test|steal/.test(html), named.length > 0]).toEqual([style, false, true])
    }
  })
  test('a style cannot end before its end', () => {
    expect(cleanPage('<style>p{content:"<\\/style><img src=x onerror=steal()>"}</style><p>x</p>').html).not.toMatch(/<img/)
    expect(cleanPage('<svg><style><img src=x onerror=steal()></style></svg>').html).not.toMatch(/onerror=|src=/)
  })
  test('what a browser would read in another way than a program', () => {
    for (const source of ['<noscript><p title="</noscript><img src=x onerror=steal()>">x</p></noscript>', '<math><mtext><table><mglyph><style><img src onerror=steal()></style></mglyph></table></mtext></math>', '<xmp><img src=x onerror=steal()></xmp>', '<!--><img src=x onerror=steal()>-->', '<svg></p><style><a id="</style><img src=x onerror=steal()>">', '<textarea></textarea><script>steal()</script>', '<img src="x` `<script>steal()</script>"` `>', '<p title="\"><script>steal()</script>">x</p>', '<scr<script>ipt>steal()</script>']) {
      const { html } = cleanPage(source)
      expect([source, dangersIn(html)]).toEqual([source, []])
    }
  })
  test('the same thing often is named once, with how often it was there', () => {
    const { refused: all } = cleanPage('<img src="https://a.test/x.png">'.repeat(500) + Array.from({ length: 200 }, (_, at) => `<a href="https://a.test/${at}">x</a>`).join(''))
    expect(all[0]).toEqual({ what: 'address', text: 'https://a.test/x.png', times: 500 })
    expect(all).toHaveLength(60)
  })
})

test('a page of 2 MB is clean in less than a second, and one with a hundred thousand open tags too', () => {
  const large = `<table>${'<tr><td style="color: red">Lamp</td><td>12.00 EUR</td></tr>'.repeat(35_000)}</table>`
  const began = performance.now()
  expect(cleanPage(large).refused).toEqual([])
  expect(cleanPage('<div>'.repeat(100_000)).html).toEndWith('</div></body></html>')
  expect(performance.now() - began).toBeLessThan(2_000)
})
