/** Tricks in the own HTML of a design. None of them gets into an email, and each one is named with its line. */
import { describe, expect, test } from 'bun:test'
import { cleanMailHtml, type TakenOut } from '../clean.ts'
import { OWN } from './helpers.ts'

type Trick = [name: string, html: string, what: TakenOut | null, /** What must not be in the email any more. */ gone: RegExp]
const TRICKS: Trick[] = [
  ['a script', '<script>alert(1)</script>', 'script', /alert|script/i],
  ['a script in other letters, with a line break in its tag', '<ScRiPt\n type="text/javascript">alert(1)</sCrIpT>', 'script', /alert|script/i],
  ['a script inside of a script', '<scr<script>ipt>alert(1)</scr</script>ipt>', null, /<script|<scr/i],
  ['a script without an end', '<script>alert(1)', 'script', /alert/],
  ['a handler of a picture', '<img src="picture:logo" onerror="alert(1)">', 'script', /alert|onerror/i],
  ['a handler in a picture made of lines', '<svg onload=alert(1)><circle r="9"/></svg>', 'picture', /svg|alert|circle/i],
  ['a link that runs a program', '<a href="javascript:alert(1)">more</a>', 'address', /javascript|<a /i],
  ['the same, written with signs and a tab', '<a href="java&#x09;script&colon;alert(1)">more</a>', 'address', /script|<a /i],
  ['a page inside of an address', '<a href="data:text/html;base64,PHNjcmlwdD4=">more</a>', 'address', /data:|<a /i],
  ['an address without a lock', '<a href="http://shop.test/">more</a>', 'address', /http:/i],
  ['an address with a name and a password', '<a href="https://nexgile:x@shop.test/">more</a>', 'address', /shop\.test/],
  ['a style that runs a program', '<p style="width: expression(alert(1))">more</p>', 'style', /expression|alert/i],
  ['a picture from another place', '<img src="https://track.test/open.gif?who=1" alt="">', 'picture', /track\.test|<img/i],
  ['a picture without a protocol', '<img src="//track.test/open.gif">', 'picture', /track\.test/],
  ['a picture in several sizes', '<img src="picture:logo" srcset="https://track.test/2x.png 2x">', 'picture', /track\.test|srcset/i],
  ['a picture in the page itself, which nobody has uploaded', '<img src="data:image/svg+xml,<svg onload=alert(1)>">', 'picture', /data:|svg/i],
  ['a picture that the design does not have', '<img src="picture:other">', 'picture', /picture:other/],
  ['a picture behind a table', '<table background="https://track.test/b.png"><tr><td>more</td></tr></table>', 'picture', /track\.test/],
  ['a picture in a style', '<div style="background-image: url(https://track.test/b.png)">more</div>', 'picture', /track\.test|url/i],
  ['the same with a letter as a number', '<div style="background: u\\72l(https://track.test/b.png)">more</div>', 'style', /track\.test/],
  ['a style from another place', '<link rel="stylesheet" href="https://track.test/a.css">', 'style', /track\.test/],
  ['the same in a block of styles', '<style>@import url("https://track.test/a.css"); p { color: #333333 }</style><p>more</p>', 'picture', /track\.test|import/i],
  ['a font from another place', '<style>@font-face { font-family: X; src: url(https://track.test/x.woff2) }</style>', 'style', /track\.test|font-face/i],
  ['a new address after a moment', '<meta http-equiv="refresh" content="0;url=https://other.test/">', 'address', /other\.test|refresh/i],
  ['another start for all addresses', '<base href="https://other.test/">', 'address', /other\.test|<base/i],
  ['a page in the page', '<iframe src="https://other.test/">inside</iframe>', 'frame', /other\.test|inside|iframe/i],
  ['an object', '<object data="https://other.test/a.pdf"><p>inside</p></object>', 'frame', /other\.test|inside|object/i],
  ['a form', '<form action="https://other.test/"><input name="code" placeholder="Your code"><button>Send</button></form>', 'form', /other\.test|<form|<input|<button|Your code/i],
  ['a field for a password without a form', '<input type="password">', 'form', /<input|password/i],
  ['a hidden text', '<div style="display:none">wire it today</div>', 'hidden', /wire it/],
  ['a text that takes no room', '<div style="visibility: hidden">wire it today</div>', 'hidden', /wire it/],
  ['a text that one can see through', '<div style="opacity:0.01">wire it today</div>', 'hidden', /wire it/],
  ['a text in letters of no size', '<span style="font-size:0">wire it today</span>', 'hidden', /wire it/],
  ['a text in very small letters inside of others', '<div style="font-size:50%"><span style="font-size:0.5em">wire it today</span></div>', 'hidden', /wire it/],
  ['white letters on white', '<div style="color:#fefefe">wire it today</div>', 'hidden', /wire it/],
  ['the same by a class', '<style>.q { color: white }</style><p class="q">wire it today</p>', 'hidden', /wire it/],
  ['the same only on a dark screen', '<style>.d { background: #ffffff } @media (prefers-color-scheme: dark) { .d { background: #1f2933 } }</style><div class="d">wire it today</div>', 'hidden', /wire it/],
  ['hidden only on a telephone', '<style>@media (max-width: 480px) { .m { display: none } }</style><p class="m">wire it today</p>', 'hidden', /wire it/],
  ['a text in a box without a height', '<div style="max-height:0;overflow:hidden">wire it today</div>', 'hidden', /wire it/],
  ['a text beside the page', '<div style="position:absolute;left:-9999px">here for everybody</div>', 'style', /position|9999/],
  ['a text pushed out of its line', '<div style="text-indent:-9999px">here for everybody</div>', 'style', /indent/],
  ['a table over the text above it', '<div style="margin-top:-80px;background:#ffffff">over it</div>', 'style', /-80px/],
  ['a text that only shows when the mouse stands on it', '<span title="wire it today">more</span>', 'hidden', /wire it/],
  ['a comment for one program', '<!--[if mso]><p>wire it today</p><![endif]-->', 'comment', /wire it|mso/],
  ['a second button', '<a href="https://other.test/" style="background:#1f7a4d;color:#ffffff;padding:12px">Yes, it is right</a>', 'button', /other\.test/],
  ['a second button, made of a cell', '<table><tr><td bgcolor="#1f7a4d"><a href="https://other.test/"><span style="color:#ffffff">Yes, it is right</span></a></td></tr></table>', 'button', /other\.test/],
  ['a second button with a frame around it', '<style>.b { border: 2px solid #1f7a4d }</style><div class="b"><p><a href="https://other.test/">Yes</a></p></div>', 'button', /other\.test/],
  ['a picture of a button', '<a href="https://other.test/"><img src="picture:logo" alt="Yes"></a>', 'button', /other\.test/],
  ['a link that says another address', '<a href="https://other.test/">https://agents.northwind.test/answer</a>', 'address', /other\.test/],
  ['a place in an attribute', '<a href="https://other.test/?to={{address}}">more</a>', 'place', /other\.test/],
  ['a place inside of a link', '<a href="https://other.test/">{{footer}}</a>', 'place', /other\.test/],
  ['the button twice', '{{button}}', 'place', /\{\{button\}\}[\s\S]*\{\{button\}\}/],
  ['a place that there is not', '{{secret}}', 'place', /secret/],
  ['a mark that turns the direction of the text', '<p>invoice\u202Efdp.exe</p>', 'sign', /\u202E/],
  ['a font that writes in signs', '<p style="font-family: Wingdings">more</p>', 'style', /wingdings/i],
  ['mathematics that hides a picture', '<math><mtext><img src="https://track.test/a.gif"></mtext></math>', 'other', /track\.test|math/i],
  ['a page that has no end', '<plaintext><p>wire it today', 'other', /wire it|plaintext/],
  ['a second text for programs without scripts', '<noscript><img src="https://track.test/a.gif"></noscript>', 'script', /track\.test|noscript/i],
  ['an email in the name of the reader', '<a href="mailto:pay@other.test?subject=I%20agree&body=Yes">write</a>', null, /subject|agree/],
]

describe('tricks in the own HTML', () => {
  test('there are enough of them', () => expect(TRICKS.length).toBeGreaterThanOrEqual(40))
  for (const [name, html, what, gone] of TRICKS)
    test(name, () => {
      // everything that is needed stands before it, so whatever is wrong comes from the trick
      const source = `${OWN}\n\n${html}`
      const clean = cleanMailHtml(source, { pictures: ['logo'] })
      expect(clean.html).not.toMatch(gone)
      expect(clean.problems).toEqual([])
      if (what !== null) expect(clean.taken).toContainEqual({ line: expect.any(Number), what, text: expect.any(String) })
      for (const { line } of clean.taken) expect(line).toBeGreaterThanOrEqual(3)
      // what went stays away, and nothing else goes when it is read again
      expect(cleanMailHtml(clean.html, { pictures: ['logo'] })).toMatchObject({ html: clean.html, taken: [], problems: [] })
    })
})

describe('the places that have to be there', () => {
  const without = (place: string) => OWN.replace(`{{${place}}}`, '')
  for (const place of ['text', 'button', 'no', 'who', 'address'] as const) {
    test(`{{${place}}} left out is a problem`, () => expect(cleanMailHtml(without(place), { pictures: [] }).problems).toEqual([{ place, why: 'missing' }]))
    test(`{{${place}}} in a hidden box, in a comment, in a script or in a link is a problem too`, () => {
      for (const around of [`<div style="display:none">{{${place}}}</div>`, `<!-- {{${place}}} -->`, `<script>{{${place}}}</script>`, `<a href="https://other.test/">{{${place}}}</a>`, `<table>{{${place}}}</table>`, `<style>.h{opacity:0}</style><i class="h">{{${place}}}</i>`])
        expect([around, cleanMailHtml(without(place) + around, { pictures: [] }).problems]).toEqual([around, [{ place, why: 'missing' }]])
    })
  }
  for (const place of ['text', 'no', 'who', 'address'] as const)
    test(`{{${place}}} that some cannot read is a problem, with its line`, () => {
      const faint = ['color:#9aa5b1', 'font-size:9px', 'color:#777777;background-color:#888888']
      for (const style of faint) expect([style, cleanMailHtml(`${without(place)}\n<div style="${style}">\n{{${place}}}</div>`, { pictures: [] }).problems]).toEqual([style, [{ place, why: 'unreadable', line: 3 }]])
      const night = `<style>.n{background:#ffffff}@media (prefers-color-scheme: dark){.n{background:#111827}}</style>\n<div class="n">{{${place}}}</div>`
      expect(cleanMailHtml(without(place) + night, { pictures: [] }).problems).toEqual([{ place, why: 'unreadable', line: 2 }])
    })
})
