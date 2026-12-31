/** What stays of the own HTML of a design, and how what went is named. */
import { describe, expect, test } from 'bun:test'
import { cleanMailHtml } from '../clean.ts'
import { MAIL_DESIGN_LIMITS } from '../design.ts'
import { OWN } from './helpers.ts'

const clean = (html: string) => cleanMailHtml(html, { pictures: ['logo', 'map'] })
/** As a person sends it who has it from a program for emails. */
const WHOLE = `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=utf-8" /><meta name="viewport" content="width=device-width">
<title>Northwind</title>
<style type="text/css">
  /* the band */
  .band, td.head { background: #0b3d2e; color: #FFF; padding: 20px 24px !important }
  @media only screen and (max-width: 480px) { .band { padding: 12px } }
  @media (prefers-color-scheme: dark) { .page { background-color: rgb(31, 41, 55); color: #f3f4f6 } }
</style>
</head>
<body bgcolor="#f5f5f5" style="margin:0">
<table width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation"><tbody><tr>
<td class="band unused" align="left"><img src="picture:logo" width="120" height="40" alt="Northwind &amp; Sons" border="0"> <b>{{ header }}</b></td></tr>
<tr><td class="page" style="padding: 24px; font-family: Georgia, 'Times New Roman', serif; line-height: 1.5"><h1 style="font-size: 22px">{{title}}</h1>
{{text}}{{FACTS}}{{button}}<p>{{no}}</p><hr>{{who}}{{address}}
<p>See our <a href="https://www.northwind.test/terms" target="_blank">terms</a>, or write to <a href="mailto:help@northwind.test">help@northwind.test</a>.</p></td></tr></tbody></table>
</body></html>`

describe('an own HTML', () => {
  test('of somebody who writes what an email can hold stays whole, and nothing is named', () => {
    const { html, taken, problems, hasDark } = clean(WHOLE)
    expect([taken, problems, hasDark]).toEqual([[], [], true])
    expect(html).toStartWith(`<style>
.band,td.head{background-color:#0b3d2e;color:#ffffff;padding:20px 24px!important}
@media (max-width:480px){.band{padding:12px}}
@media (prefers-color-scheme:dark){.page{background-color:#1f2937;color:#f3f4f6}}
</style>`)
    expect(html).toContain('<div style="background-color:#f5f5f5;margin:0">')
    // a class without a rule says nothing
    expect(html).toContain('<td class="band" align="left"><img width="120" alt="Northwind &amp; Sons" src="picture:logo"> <b>{{header}}</b></td>')
    expect(html).toContain("font-family:georgia, 'times new roman', serif")
    expect(html).toContain('<a href="https://www.northwind.test/terms">terms</a>, or write to <a href="mailto:help@northwind.test">help@northwind.test</a>')
    expect(clean(html)).toMatchObject({ html, taken: [], problems: [] })
  })

  test('names each thing that went with the line on which it stands, in the order of the lines', () => {
    const { taken } = clean(`${OWN}
<p onclick="go()">one</p>
<div
  style="color: #333333;
    position: fixed;
    background: url(https://track.test/a.png)">two</div>

<style>
  .a { color: #333333 }
  .b > .c { color: red }
  .a { float: left; color: blue }
</style>
three
{{nobody}} <video src="x.mp4"></video>`)
    expect(taken).toEqual([
      { line: 2, what: 'script', text: 'onclick="go()"' }, { line: 5, what: 'style', text: 'position: fixed' }, { line: 6, what: 'picture', text: 'background: url(https://track.test/a.png)' },
      { line: 10, what: 'style', text: '.b > .c' }, { line: 11, what: 'style', text: 'float: left' }, { line: 14, what: 'picture', text: '<video>' }, { line: 14, what: 'place', text: '{{nobody}}' },
    ])
  })

  test('an end that is missing, or one too many, breaks nothing: what goes out is always whole', () => {
    const { html } = clean('</td></table></div><div><b>one<i>two</b></i></td><p>three<p>four<table><td>five<tr><td>six')
    expect(html.match(/<(\w+)/g)?.length).toBeGreaterThan(5)
    for (const tag of ['div', 'b', 'i', 'p', 'table', 'tr', 'td']) expect([tag, html.split(`<${tag}>`).length]).toEqual([tag, html.split(`</${tag}>`).length])
  })

  test('a link to a place of the same company is no second button, and one in the text under a coloured band neither', () => {
    const { taken, html } = clean(`${OWN}<div style="background:#f3f4f6"><p>Questions? <a href="https://www.northwind.test/help">www.northwind.test</a> or <a href="tel:+49 30 1234">+49 30 1234</a></p></div>`)
    expect(taken).toEqual([])
    expect(html).toContain('<a href="https://www.northwind.test/help">')
    expect(html).toContain('<a href="tel:+49301234">')
  })

  test('a picture of the design has its name, with or without the end of a file', () => {
    const { html, taken } = clean(`${OWN}<img src="logo.png"><img src="map"><img src="picture:logo"><img src="other.png"><img src="logo.svg"><img src="images/logo.png">`)
    expect(html.match(/src="[^"]*"/g)).toEqual(['src="picture:logo"', 'src="picture:map"', 'src="picture:logo"'])
    expect(taken.map(({ what, text }) => [what, text])).toEqual([['picture', 'other.png'], ['picture', 'logo.svg'], ['picture', 'images/logo.png']])
  })

  test('letters of other alphabets, signs and a text from right to left stay as they are', () => {
    const { html, taken } = clean(`${OWN}<p dir="rtl">מחיר ٤٢ &lt;b&gt; 😀 Größe</p>`)
    expect(taken).toEqual([])
    expect(html).toContain('<p dir="rtl">מחיר ٤٢ &lt;b&gt; 😀 Größe</p>')
  })

  test('a very large and a very deep one is read in no time, and what is too much is named', () => {
    const begun = performance.now()
    const deep = clean(OWN + '<div>'.repeat(8_000))
    expect(deep.taken.length).toBeGreaterThan(7_000)
    const rules = Array.from({ length: 900 }, (_, n) => `@media (max-width:${300 + n}px){.a{color:#333}}`).join('')
    const wide = clean(`<style>${rules}</style>${OWN}${'<i class="a">x</i>'.repeat(400)}`)
    expect(wide.taken.filter(({ what }) => what === 'style').length).toBeGreaterThan(800)
    clean('{{'.repeat(MAIL_DESIGN_LIMITS.html / 2))
    clean(`<p style="${'a:('.repeat(10_000)}">`)
    clean(`<style>${'{'.repeat(20_000)}</style>`)
    clean('<!--'.repeat(10_000))
    expect(performance.now() - begun).toBeLessThan(5_000)
  })
})
