/** SRC-12 (#915): Notion's text as Markdown. */
import { describe, expect, test } from 'bun:test'
import { notionBlockOf, notionIdOf, notionMarkdown } from './notion-markdown.ts'

const md = (text: string, titles?: ReadonlyMap<string, string>) => notionMarkdown(text, titles).markdown
const HEX = 'be633bf1dfa0436db259571129a590e5'
const ID = 'be633bf1-dfa0-436d-b259-571129a590e5'
const signed = (name: string) => `https://prod-files-secure.s3.us-west-2.amazonaws.com/w/1/${name}?X-Amz-Algorithm=AWS4&amp;X-Amz-Signature=${crypto.randomUUID()}`

describe('ids in addresses', () => {
  test('a page, with a title, dashes or a query', () => {
    expect(notionIdOf(`https://app.notion.com/p/Bug-bash-${HEX}`)).toBe(ID)
    expect(notionIdOf(`https://www.notion.so/fabrikam/${HEX.toUpperCase()}?pvs=4#x`)).toBe(ID)
    expect(notionIdOf(`https://app.notion.com/p/${ID}/`)).toBe(ID)
    expect(notionIdOf('https://app.notion.com/p/Bug-bash')).toBeNull()
    expect(notionIdOf(`https://app.notion.com/${HEX}/history`)).toBeNull()
  })
  test('a block', () => {
    expect(notionBlockOf(`https://app.notion.com/p/Page-11111111dfa0436db259571129a590e5#${HEX}`)).toBe(ID)
    expect(notionBlockOf(`https://app.notion.com/p/Page-${HEX}`)).toBeNull()
  })
})

describe('what Markdown has too stays as it is', () => {
  test('plain text, lists, links, code and tables', () => {
    const text = '# Refunds\n\nWithin **14 days**. See [the law](https://law.test/a_(b)).\n\n- one\n  - two\n- [x] done\n\n| A | B |\n| --- | --- |\n| 1 | a \\| b |\n\n```sql\nselect 1 < 2  \n\n\n\nfrom t -- <page url="x">\n```\n\nUse `<b>` and a < b, 5 <6> 7 and \\<page>.'
    expect(md(text)).toBe(text)
  })
  test('a tag it does not know, and one that is not closed', () => {
    expect(md('A <blink>word</blink>')).toBe('A <blink>word</blink>')
    expect(md('<callout icon="x">\nStill here')).toBe('Still here')
    expect(md('</callout>Nothing opened it')).toBe('Nothing opened it')
    expect(md('A stray ` backtick and ~ tilde ! [x]')).toBe('A stray ` backtick and ~ tilde ! [x]')
  })
  test('a fence that is not closed ends with the text', () => {
    expect(md('```\n<page url="x">A</page>')).toBe('```\n<page url="x">A</page>')
  })
  test('a longer fence holds a shorter one', () => {
    const text = '````md\n```\n<b>x</b>\n```\n````\n\nafter'
    expect(md(text)).toBe(text)
  })
})

describe('blocks', () => {
  test('headings, toggles and what is folded in them', () => {
    expect(md('<h2 color="blue">\nReturns\n</h2>\n\nText')).toBe('## Returns\n\nText')
    expect(md('<toggle heading="h3">\nCosts\n\nWe pay.\n\n- both ways\n</toggle>')).toBe('### Costs\n\nWe pay.\n\n- both ways')
    expect(md('<toggle>\nMore\n\n<toggle>\nEven more\n\nDeep\n</toggle>\n</toggle>')).toBe('More\n\nEven more\n\nDeep')
    expect(md('<toggle heading="h1">\n<p />\n\nOnly a child\n</toggle>')).toBe('Only a child')
  })
  test('quotes, callouts, columns, tabs and synced blocks', () => {
    expect(md('<quote>\nOne\n\n- two\n</quote>\n\nafter')).toBe('> One\n>\n> - two\n\nafter')
    expect(md('<callout icon="💡" color="yellow_bg">\nMind this\n</callout>')).toBe('Mind this')
    expect(md('<columns>\n<column ratio="50">\nLeft\n</column>\n<column>\nRight\n</column>\n</columns>')).toBe('Left\n\nRight')
    expect(md('<tabs>\n<tab icon="x">\nGermany\n\n19 %\n</tab>\n<tab>\nFrance\n\n20 %\n</tab>\n</tabs>')).toBe('Germany\n\n19 %\n\nFrance\n\n20 %')
    expect(md('<synced-block-reference url="https://app.notion.com/x" notice="Synced">\nShared text\n</synced-block-reference>')).toBe('Shared text')
  })
  test('lists with children, numbers and boxes', () => {
    expect(md('<ul>\n<li color="red">\nOne\n\n- child\n</li>\n<li>Two</li>\n</ul>')).toBe('- One\n\n  - child\n- Two')
    expect(md('<ol type="a">\n<li>First</li>\n<li>Second</li>\n</ol>')).toBe('1. First\n2. Second')
    expect(md('<todo checked="true" color="red">Sent</todo>\n\n<todo checked="false">Paid</todo>')).toBe('- [x] Sent\n\n- [ ] Paid')
  })
  test('a table with colours is a table, also without a heading', () => {
    expect(md('<table header-row="true">\n<colgroup><col width="180" /></colgroup>\n<tr>\n<th>\nCountry\n</th>\n<th>Rate</th>\n</tr>\n<tr color="red">\n<td>A | B<br />C</td>\n<td>`x|y`</td>\n</tr>\n<tr><td>only one</td></tr>\n</table>')).toBe(
      '| Country | Rate |\n| --- | --- |\n| A \\| B / C | `x\\|y` |\n| only one |  |',
    )
    expect(md('<table header-row="false"><tr><td>1</td><td>2</td></tr></table>')).toBe('|  |  |\n| --- | --- |\n| 1 | 2 |')
    expect(md('<table></table>')).toBe('')
  })
  test('equations, a meeting, a mail and a table of contents', () => {
    expect(md('<equation color="red">a < b</equation>')).toBe('$$\na < b\n$$')
    expect(md('<meeting-notes attendees="user://1" view-url="https://x.test">Weekly<meeting-notes-section-notes>We decided.</meeting-notes-section-notes><meeting-notes-section-transcript>Transcript omitted</meeting-notes-section-transcript></meeting-notes>')).toBe('Weekly\n\nWe decided.\n\n(Transcript, not included.)')
    const mail = md('<mail to="mia@fabrikam.test" subject="Offer">\nHello\n</mail>')
    expect(mail).toBe('E-mail: Offer\n\nHello')
    expect(md('<table-of-contents color="gray" />\n\nText')).toBe('Text')
  })
})

describe('what is only named', () => {
  test('an uploaded file by its name, never by its address', () => {
    expect(md(`<pdf source="${signed('Price%20list.pdf')}">Prices of 2026</pdf>`)).toBe('(PDF, not included: Price list.pdf. Prices of 2026.)')
    expect(md(`<file source="${signed('a.zip')}" />`)).toBe('(File, not included: a.zip.)')
    expect(md(`Before ![The gate](${signed('gate.png').replaceAll('&amp;', '&')}) after`)).toBe('Before (Picture, not included: The gate.) after')
    expect(md(`<image source="${signed('x.png')}" />`)).toBe('(Picture, not included.)')
  })
  test('a file of another place with its address', () => {
    expect(md('![Logo](https://fabrikam.test/logo_(1).png)')).toBe('(Picture, not included: Logo [https://fabrikam.test/logo_(1).png](https://fabrikam.test/logo_%281%29.png).)')
    expect(md('<video source="https://video.test/1">Tour</video>')).toBe('(Video, not included: Tour [https://video.test/1](https://video.test/1).)')
  })
  test('the same text twice is the same, though the addresses are signed anew', () => {
    const text = () => `<image source="${signed('x.png')}">A</image>\n\n[Download](${signed('y.csv').replaceAll('&amp;', '&')})`
    expect(md(text())).toBe(md(text()))
    expect(md(text())).not.toContain('X-Amz')
  })
  test('what Notion did not write down', () => {
    expect(md('<unknown url="https://app.notion.com/x" alt="child_page"/>')).toBe('(Not included: a page that this connection does not see.)')
    expect(md('<unknown url="https://app.notion.com/x" alt="link_to_page"/>')).toBe('(Not included: link to page.)')
    expect(md('<unknown url="https://app.notion.com/x"/>')).toBe('(Not included: a part of the page.)')
    expect(md('<custom-block definition-id="1" />')).toBe('(A block of a program, not included.)')
    expect(md('<external_object_instance integration="google_drive">Plan</external_object_instance>')).toBe('(google drive, not included: Plan.)')
  })
})

describe('links and words', () => {
  test('sub-pages, databases and folders are links, and are answered', () => {
    const found = notionMarkdown(`<page url="https://app.notion.com/p/Refunds-${HEX}" color="red">\nRefunds &amp; [returns]\n</page>\n\n<columns><column><database url="https://app.notion.com/p/${HEX.replace('b', '1')}" data-source-url="collection://x" inline="true">Orders</database></column></columns>\n\n<folder url="https://app.notion.com/p/F-${HEX.replace('b', '2')}">Old</folder>`)
    expect(found.links).toEqual([
      { kind: 'page', id: ID, title: 'Refunds & [returns]', url: `https://app.notion.com/p/Refunds-${HEX}` },
      { kind: 'database', id: ID.replace('b', '1'), title: 'Orders', url: `https://app.notion.com/p/${HEX.replace('b', '1')}` },
      { kind: 'folder', id: ID.replace('b', '2'), title: 'Old', url: `https://app.notion.com/p/F-${HEX.replace('b', '2')}` },
    ])
    expect(found.markdown).toStartWith(`Page: [Refunds &amp; \\[returns\\]](https://app.notion.com/p/Refunds-${HEX})`)
    expect(found.markdown).toContain('Table: [Orders](')
  })
  test('one in code or without an address is no link', () => {
    expect(notionMarkdown('`<page url="https://app.notion.com/p/x">A</page>`\n\n<page url="">B</page>').links).toEqual([])
    expect(md('<page url="javascript:alert(1)">B</page>')).toBe('Page: B')
  })
  test('people are initials, and a page that is mentioned gets its title', () => {
    expect(md('Ask <mention url="user://1">@Mia Member</mention> or <mention url="user://2" />.')).toBe('Ask MM or somebody.')
    const address = `https://app.notion.com/p/${HEX}`
    expect(notionMarkdown(`See <mention url="${address}" />`)).toMatchObject({ markdown: `See [a page](${address})`, unnamed: [ID] })
    expect(notionMarkdown(`See <mention url="${address}" />`, new Map([[ID, 'Refunds']]))).toMatchObject({ markdown: `See [Refunds](${address})`, unnamed: [] })
    expect(md('<mention url="collection://1">Orders</mention>')).toBe('Orders')
  })
  test('dates', () => {
    expect(md('Due <date start="2026-03-31" />.')).toBe('Due 2026-03-31.')
    expect(md('<date start="2026-03-31" start-time="09:00" end="2026-04-01" end-time="17:30" time-zone="Europe/Berlin" />')).toBe('2026-03-31 09:00 to 2026-04-01 17:30 (Europe/Berlin)')
  })
  test('inline tags, with the spaces outside', () => {
    expect(md('A<b> bold </b>word, <i>it</i>, <s>old</s>, <u>line</u> and <span color="red" discussion-urls="discussion://1">red</span>; <code>a`b</code>')).toBe("A **bold** word, *it*, ~~old~~, line and red; `a'b`")
    expect(md('<b> </b>x')).toBe('x')
    expect(md('<bookmark source="https://shop.test/a">Shop</bookmark>\n\n<link-preview url="https://git.test/1" source="github" />')).toBe('[Shop](https://shop.test/a)\n\n[https://git.test/1](https://git.test/1)')
  })
})

test('a long text with many tags and stray signs is read at once', () => {
  const text = '<callout>\nA `stray\n\n<b>x</b> ![\n\n'.repeat(20_000)
  const from = performance.now()
  expect(md(text).length).toBeGreaterThan(100_000)
  expect(performance.now() - from).toBeLessThan(5_000)
})
