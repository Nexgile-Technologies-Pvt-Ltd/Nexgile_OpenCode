/** EDT-5: what the schema cannot hold of pasted HTML is written as text first (`../pasted-html.ts`). */
import { describe, expect, test } from 'bun:test'
import { htmlHasText } from '@nexgile/ui/copied-files'
import { picturesLeftOut, readablePaste } from '../pasted-html'

describe('raised and lowered text', () => {
  test('digits and signs become raised and lowered characters, so a power stays a power', () => {
    expect(readablePaste('10<sup>6</sup> messages, 4 m<sup>2</sup>, s<sup>-1</sup>, s<sup>−1</sup>, H<sub>2</sub>O')).toBe('10⁶ messages, 4 m², s⁻¹, s⁻¹, H₂O')
    expect(readablePaste('<p>x<sup class="a"><b>12</b></sup></p>')).toBe('<p>x¹²</p>')
  })

  test('anything else keeps a sign before it', () => {
    expect(readablePaste('t<sub>max</sub> and 2<sup>k/2</sup>')).toBe('t_max and 2^k/2')
  })

  test('an ordinal, a trademark sign and a footnote mark stay on the line; no other tag is touched', () => {
    for (const html of ['5<sup>th</sup>', 'Verdant<sup>™</sup>', 'see<sup><a href="#n1">[1]</a></sup>', 'see<sup><a href="#n">note</a></sup>', 'a<sup></sup>', '<p>supply <subject></p>']) expect(readablePaste(html)).toBe(html)
  })

  test('one inside another: the inner one first', () => {
    expect(readablePaste('2<sup>x<sub>1</sub></sup>')).toBe('2^x₁')
  })
})

describe('the lists of Word', () => {
  const item = (level: number, marker: string, text: string, list = 0) => `<p class=MsoListParagraph style='margin-left:36.0pt;text-indent:-18.0pt;mso-list:l${list} level${level} lfo${list + 1}'><![if !supportLists]><span\nstyle='font-family:Symbol'><span style='mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>${text}<o:p></o:p></p>\n`

  test('paragraphs with a bullet or a number are lists, one in the other', () => {
    const html = `<p class=MsoNormal>Before</p>${item(1, '·', 'first')}${item(2, 'o', 'nested <b>bold</b>')}${item(1, '·', 'second')}<p class=MsoNormal>Between</p>${item(1, '3.', 'three', 1)}${item(1, '4.', 'four', 1)}${item(2, 'a)', 'letter', 1)}<p>After</p>`
    expect(readablePaste(html).replace(/<o:p><\/o:p>|\n/g, '')).toBe(
      '<p class=MsoNormal>Before</p><ul><li><p>first</p><ul><li><p>nested <b>bold</b></p></li></ul></li><li><p>second</p></li></ul><p class=MsoNormal>Between</p><ol start="3"><li><p>three</p></li><li><p>four</p><ol><li><p>letter</p></li></ol></li></ol><p>After</p>',
    )
  })

  test('a bullet after a number is a list of its own; a list that starts at the second level is one list; the comments as Chrome writes them', () => {
    expect(readablePaste(item(1, '1.', 'one') + item(1, '·', 'point')).replace(/<o:p><\/o:p>|\n/g, '')).toBe('<ol><li><p>one</p></li></ol><ul><li><p>point</p></li></ul>')
    const comments = (html: string) => html.replaceAll('<![if !supportLists]>', '<!--[if !supportLists]-->').replaceAll('<![endif]>', '<!--[endif]-->')
    expect(readablePaste(comments(item(2, '1.1.', 'deep') + item(1, '2.', 'up'))).replace(/<o:p><\/o:p>|\n/g, '')).toBe('<ol><li><p>deep</p></li></ol><ol start="2"><li><p>up</p></li></ol>')
  })

  test("a heading keeps its number as text; a link to the file's own anchor goes, another stays", () => {
    const html = `<h1 style='mso-list:l0 level1 lfo1'><![if !supportLists]><span>1.2<span>&nbsp;&nbsp; </span></span><![endif]>Scope</h1><p>See<a style='mso-footnote-id:ftn1' href="#_ftn1" name="_ftnref1"><span>[1]</span></a> and <a href="https://x.test/#_a">this</a></p>`
    expect(readablePaste(html)).toBe('<h1>1.2 Scope</h1><p>See<span>[1]</span> and <a href="https://x.test/#_a">this</a></p>')
  })
})

describe('a task list, emoji and folded sections', () => {
  test('Google Docs: a ticked item without the picture of its box, and text raised by a style', () => {
    const html = `<ul><li dir="ltr" role="checkbox" aria-checked="true" aria-level="1"><img src="data:image/png;base64,AAAA" alt="checked" role="presentation"/><p role="presentation"><span>ticked</span></p></li><li role="checkbox" aria-checked="false"><img src="x"><p>open</p></li></ul>`
    expect(readablePaste(html).replace(/<li[^>]*>/g, '<li>')).toBe('<ul><li><p role="presentation"><span>[x] ticked</span></p></li><li><p>[ ] open</p></li></ul>')
    expect(readablePaste('10<span style="font-size:0.6em;vertical-align:super;">6</span> <span style="vertical-align:baseline;">x</span>')).toBe('10⁶ <span style="vertical-align:baseline;">x</span>')
  })

  test('Confluence: the items of its task list', () => {
    expect(readablePaste('<ul class="inline-task-list"><li class="checked" data-inline-task-id="1"><span>done</span></li><li data-inline-task-id="2">open</li></ul><ul><li>plain</li></ul>')).toBe('<ul class="inline-task-list"><li class="checked" data-inline-task-id="1">[x] <span>done</span></li><li data-inline-task-id="2">[ ] open</li></ul><ul><li>plain</li></ul>')
  })

  test("the boxes in front of an item's text are its state; a box elsewhere is a page's control", () => {
    expect(readablePaste('<ul><li class="task"><input type="checkbox" checked disabled> done</li><li><p><input disabled type="checkbox"> open</p></li></ul>')).toBe('<ul><li class="task">[x] done</li><li><p>[ ] open</p></li></ul>')
    for (const html of ['<p><input type="checkbox"> I agree</p>', '<li><input type="text" value="checked"> name</li>']) expect(readablePaste(html)).toBe(html)
  })

  test('an emoji drawn as a picture is its character; another picture stays one', () => {
    expect(readablePaste('Ship it <img class="emoji" alt="🚀" src="https://x.test/r.png"><img alt="👍🏽" src=a><img alt="🇩🇪" src=a>')).toBe('Ship it 🚀👍🏽🇩🇪')
    expect(readablePaste('<img alt="A > B" src="a.png">')).toBe('<img alt="A > B" src="a.png">')
    expect(readablePaste('<img alt="3" src="a.png">')).toBe('<img alt="3" src="a.png">')
  })

  test('the line of a folded section is a paragraph of its own', () => {
    expect(readablePaste('<details open><summary>More</summary>Hidden</details>')).toBe('<details open><p>More</p>Hidden</details>')
  })
})

test('whether HTML holds text: a copied picture does not, copied cells do', () => {
  expect(htmlHasText('<meta charset="utf-8"><img src="https://x.test/a.png" alt="A plan">')).toBe(false)
  expect(htmlHasText('<html><head><title>Book1</title><style>td{}</style></head><body><!--StartFragment--> &nbsp;<!--EndFragment--></body></html>')).toBe(false)
  expect(htmlHasText('<table><tr><td>5 s</td></tr></table>')).toBe(true)
})

test('the pictures of which only the address came: not emoji, not counters, not those with their bytes', () => {
  const html = '<p><img src="file:///C:/Users/x/image001.png" width=600><img src=\'https://x.test/a.png\'><img src="data:image/png;base64,AAAA"><img alt="🚀" src="https://x.test/r.png"><img src="https://x.test/c.gif" width="1" height="1"><img alt="none"></p>'
  expect(picturesLeftOut(html)).toBe(2)
  expect(picturesLeftOut('<p>text</p>')).toBe(0)
  expect(picturesLeftOut(html, () => true)).toBe(0)
})
