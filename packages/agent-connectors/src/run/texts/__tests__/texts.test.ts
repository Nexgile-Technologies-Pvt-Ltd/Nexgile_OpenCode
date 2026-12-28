/**
 * The texts of Jira, Confluence and Asana in both directions. Trees by chance hold every sign that one of the formats could take for its own: what is
 * written is read back, and written again it is the same.
 */
import { describe, expect, test } from 'bun:test'
import { type Block, inlineOf, plainOf } from '@nexgile/agent-spec/text-tree'
import { readXml } from '@nexgile/agent-spec/xml'
import { madeTree } from '@nexgile/agent-spec/testing'
import { BadInput } from '../../../calls/fill.ts'
import type { Json } from '../../../json.ts'
import { readAdf, writeAdf } from '../adf.ts'
import { readAsana, writeAsana } from '../asana.ts'
import { readStorage, writeStorage } from '../storage.ts'
import { losesNothing, markdownOf, type Parts, treeOf } from '../there.ts'
import { readWiki, writeWiki } from '../wiki.ts'

const SEEDS = Array.from({ length: 400 }, (_, index) => index + 1)
/** Made trees name this part. */
const kept = <Raw>(raw: Raw, isLine: boolean): Parts<Raw> => new Map([['1a2b3c4d', { raw, isLine, what: 'macro "toc"' }]])
const doc = (...content: Json[]) => ({ type: 'doc', version: 1, content })
const paragraph = (...content: Json[]) => ({ type: 'paragraph', content })
const words = (text: string, ...marks: Json[]) => ({ type: 'text', text, ...(marks.length > 0 && { marks }) })

describe('the documents of Atlassian', () => {
  test('any text goes there and back', () => {
    for (const seed of SEEDS) {
      const once = writeAdf(madeTree(seed), kept<Json>({ type: 'inlineExtension', attrs: { extensionKey: 'toc' } }, true))
      const { blocks, there } = readAdf(once)
      expect(writeAdf(blocks, there.parts)).toEqual(once)
      expect(there.lost.size).toBe(0)
    }
  })

  test('is read as Markdown, with names for what Markdown cannot say', () => {
    const { blocks, there } = readAdf(doc(
      { type: 'heading', attrs: { level: 2 }, content: [words('Order 4711')] },
      paragraph(words('For '), { type: 'mention', attrs: { id: '712020:ab', text: '@Mia Member' } }, words(' until '), { type: 'date', attrs: { timestamp: '1798761600000' } }, words(', '), { type: 'status', attrs: { text: 'OPEN', color: 'red' } }),
      { type: 'panel', attrs: { panelType: 'warning' }, content: [paragraph(words('Mind the '), words('gap', { type: 'textColor', attrs: { color: '#ff0000' } }))] },
      { type: 'taskList', attrs: { localId: 'a' }, content: [{ type: 'taskItem', attrs: { localId: 'b', state: 'DONE' }, content: [words('Pack')] }, { type: 'taskList', attrs: { localId: 'c' }, content: [{ type: 'taskItem', attrs: { localId: 'd', state: 'TODO' }, content: [words('Send')] }] }] },
      { type: 'mediaSingle', content: [{ type: 'media', attrs: { id: 'f-1', type: 'file', collection: '', alt: 'plan.png' } }] },
    ))
    const text = markdownOf(blocks)
    expect(text).toMatch(/^## Order 4711\n\nFor \[@Mia Member\]\(mention:712020:ab\) until \[\[date 2027-01-01 #[0-9a-f]{8}\]\], \[\[status "OPEN" #[0-9a-f]{8}\]\]\n\n> Mind the gap\n\n- \[x\] Pack\n {2,4}- \[ \] Send\n\n\[\[file "plan.png" #[0-9a-f]{8}\]\]$/)
    expect([...there.lost].toSorted()).toEqual(['coloured boxes', 'colours'])
    // the parts go back to where they stand, as they were
    const again = JSON.stringify(writeAdf(treeOf(text), there.parts))
    expect(again).toContain('{"type":"date","attrs":{"timestamp":"1798761600000"}}')
    expect(again).toContain('"collection":"","alt":"plan.png"')
  })

  test('nothing and a kind of block of tomorrow are read', () => {
    expect(readAdf(null).blocks).toEqual([])
    expect(readAdf(undefined).blocks).toEqual([])
    const { blocks, there } = readAdf(doc({ type: 'newThing', attrs: { a: 1 } }))
    expect(writeAdf(blocks, there.parts)).toEqual(doc({ type: 'newThing', attrs: { a: 1 } }))
  })

  test('a quote and an entry of a list hold only what Atlassian lets into them', () => {
    const inside = JSON.stringify(writeAdf(treeOf('> # Head\n>\n> - [ ] a\n>\n> | a |\n> | - |\n> | b |\n\n- > said\n- # Head')))
    expect(inside).not.toMatch(/"heading"|"table"|"taskList"/)
    expect(inside).toContain('☐ ')
  })
})

describe('what a new text would lose', () => {
  const there = readAdf(doc(paragraph(words('Look: ', { type: 'textColor', attrs: { color: '#ff0000' } }), { type: 'status', attrs: { text: 'OPEN' } }))).there

  test('is said, unless the text keeps it or somebody wants it', () => {
    const tree = treeOf('New')
    const say = (isAllowed: boolean, blocks: Block[] = tree) => () => losesNothing(there, blocks, { isAllowed, instead: 'Add to it instead.' })
    expect(say(false)).toThrow(BadInput)
    expect(say(false)).toThrow('The text that is there has something that would be gone: status "OPEN", colours. Add to it instead.')
    expect(say(true)).not.toThrow()
    const [id] = there.parts.keys()
    expect(say(false, treeOf(`Kept [[status "OPEN" #${id}]]`))).toThrow('would be gone: colours.')
    there.lost.clear()
    expect(say(false, treeOf(`| a |\n| - |\n| [[status "OPEN" #${id}]] |`))).not.toThrow()
  })

  test('a part of another text is refused, and one in a code is only text', () => {
    expect(() => writeAdf(treeOf('[[macro "toc" #00000001]]'))).toThrow('which is not there')
    expect(() => writeWiki(treeOf('a [[macro "toc" #00000001]]'))).toThrow(BadInput)
    expect(() => writeStorage(treeOf('[[macro "toc" #00000001]]'))).toThrow(BadInput)
    expect(() => writeAsana(treeOf('[[file #00000001]]'), { isTask: true })).toThrow(BadInput)
    expect(JSON.stringify(writeAdf(treeOf('`[[macro "toc" #00000001]]`')))).toContain('code')
  })
})

describe('the markup of Jira Data Center', () => {
  const markdown = (wiki: string) => markdownOf(readWiki(wiki).blocks)

  test('is read as Markdown', () => {
    expect(markdown('h2. Order *4711*\n\nFor [~mia], see [the plan|https://example.test/a?b=1] and https://example.test/_x_.\nNext line\\\\one more')).toBe('## Order **4711**\n\nFor [@mia](mention:mia), see [the plan](https://example.test/a?b=1) and <https://example.test/_x_>.\nNext line\none more')
    expect(markdown('* a\n** b\n*# c\n# one\n# two')).toBe(markdownOf(treeOf('- a\n  - b\n  1. c\n\n1. one\n2. two')))
    expect(markdown('||Name||Size||\n|a|{{b|c}}|\n|[x|https://example.test]| |')).toBe(markdownOf(treeOf('| Name | Size |\n| --- | --- |\n| a | `b\\|c` |\n| [x](https://example.test) | |')))
    expect(markdown('{code:sql}\nselect *\n\nfrom b\n{code}\nafter')).toBe('```sql\nselect *\n\nfrom b\n```\n\nafter')
    expect(markdown('{noformat}*a*{noformat}')).toBe('```\n*a*\n```')
    expect(markdown('{quote}\nsaid\n{quote}\nbq. and this')).toBe('> said\n\n> and this')
    expect(markdown('a_b_c 5 * 3 * 2 -not- {*}x{*}y')).toBe(markdownOf(treeOf('a\\_b\\_c 5 \\* 3 \\* 2 ~~not~~ **x**y')))
  })

  test('names what Markdown cannot say, and puts it back', () => {
    const source = '{color:red}Mind{color} !plan.png|thumbnail! and [^offer.pdf]\n\n{toc:maxLevel=2}\n\n{panel:title=Note}\ntext\n{panel}'
    const { blocks, there } = readWiki(source)
    expect(markdownOf(blocks)).toMatch(/^Mind \[\[file "plan.png" #\w{8}\]\] and \[\[file "offer.pdf" #\w{8}\]\]\n\n\[\[macro toc #\w{8}\]\]\n\n> \*\*Note\*\*\n>\n> text$/)
    expect([...there.lost]).toEqual(['colours', 'coloured boxes'])
    expect(writeWiki(treeOf(markdownOf(blocks)), there.parts)).toBe('Mind !plan.png|thumbnail! and [^offer.pdf]\n\n{toc:maxLevel=2}\n\n{quote}\n*Note*\n\ntext\n{quote}')
  })

  test('no sign of a text turns into markup', () => {
    for (const text of ['*a*', '_a_', '-a-', '+a+', '^a^', '~a~', '{code}', '[a|b]', '[~mia]', '!a.png!', '{{a}}', '??a??', 'h1. a', 'bq. a', '# a', '* a', '- a', '|a|', '----', '\\\\', 'C:\\temp\\*', '&amp;', '&#65;', '{color:red}', '[^a.pdf]', '\\{x']) {
      const wiki = writeWiki([{ kind: 'paragraph', inside: [{ kind: 'text', text }] }])
      expect(readWiki(wiki)).toMatchObject({ blocks: [{ kind: 'paragraph', inside: [{ kind: 'text', text }] }] })
    }
  })

  test('the words of any text go there and back', () => {
    // an entry holds no quote and no table, so their lists turn into lines of words
    const simple = (blocks: readonly Block[]): Block[] => blocks.flatMap((block): Block[] => (block.kind === 'list' ? [{ ...block, from: 1, items: block.items.map((item) => ({ ...item, blocks: item.blocks.filter(({ kind }) => kind === 'paragraph').slice(0, 1) })) }] : block.kind === 'quote' ? [{ ...block, blocks: block.blocks.filter(({ kind }) => kind === 'paragraph') }] : [block]))
    const seen = (blocks: Block[]) => plainOf(inlineOf(blocks).map((piece) => (piece.kind === 'mention' ? { ...piece, name: piece.id } : piece))).replace(/\[\[macro[^\]]*\]\]/g, 'P').replace(/\d+\. |\s+/g, '')
    for (const seed of SEEDS) {
      const tree = simple(madeTree(seed))
      expect(seen(readWiki(writeWiki(tree, kept('{toc}', true))).blocks)).toBe(seen(tree))
    }
  })

  test('a long text without an end takes no time', () => {
    const from = performance.now()
    for (const sign of ['*', '[', '{', '|', '{*}', '{{', '!', '\\', '# ', '{quote}', '??', '[a|', 'http://']) readWiki(sign.repeat(4_000))
    expect(performance.now() - from).toBeLessThan(4_000)
  })
})

describe('the pages of Confluence Data Center', () => {
  test('any text goes there and back, as XML that is well formed', () => {
    const parts = kept('<ac:structured-macro ac:name="toc"><ac:parameter ac:name="maxLevel">2</ac:parameter></ac:structured-macro>', false)
    for (const seed of SEEDS) {
      const once = writeStorage(madeTree(seed), parts)
      expect(readXml(`<x xmlns:ac="a" xmlns:ri="r">${once}</x>`).ok).toBe(true)
      const { blocks, there } = readStorage(once)
      expect(writeStorage(blocks, there.parts)).toBe(once)
      expect(there.lost.size).toBe(0)
    }
  })

  test('is read as Markdown, with names for what Markdown cannot say', () => {
    const link = '<ac:link><ri:page ri:content-title="Prices" ri:space-key="SALES" /><ac:plain-text-link-body><![CDATA[all <prices>]]></ac:plain-text-link-body></ac:link>'
    const { blocks, there } = readStorage(`<h1>Rates&nbsp;&amp; terms</h1>
      <p>For <ac:link><ri:user ri:userkey="0123456789abcdef0123456789abcdef" /></ac:link>:
        see ${link} &ndash; <span style="text-decoration: line-through;">old</span></p>
      <ac:structured-macro ac:name="info"><ac:rich-text-body><p>Mind it</p></ac:rich-text-body></ac:structured-macro>
      <ac:structured-macro ac:name="code"><ac:parameter ac:name="language">sql</ac:parameter><ac:plain-text-body><![CDATA[a < b]]]]><![CDATA[>]]></ac:plain-text-body></ac:structured-macro>
      <ac:task-list><ac:task><ac:task-id>1</ac:task-id><ac:task-status>complete</ac:task-status><ac:task-body>Pack</ac:task-body></ac:task></ac:task-list>
      <ul><li>a<ul><li>b</li></ul></li></ul>
      <ac:structured-macro ac:name="toc" />`)
    const text = markdownOf(blocks)
    expect(text).toMatch(/^# Rates & terms\n\nFor \[@0123456789abcdef0123456789abcdef\]\(mention:0123456789abcdef0123456789abcdef\): see \[\[link "all prices " #\w{8}\]\] – ~~old~~\n\n> Mind it\n\n```sql\na < b\]\]>\n```\n\n- \[x\] Pack\n\n\* a\n {2,4}- b\n\n\[\[macro "toc" #\w{8}\]\]$/)
    expect([...there.lost]).toEqual(['coloured boxes'])
    const again = writeStorage(treeOf(text), there.parts)
    expect(again).toContain(link)
    expect(again).toContain('<ri:user ri:userkey="0123456789abcdef0123456789abcdef" />')
    expect(again).toContain('<ac:structured-macro ac:name="toc" />')
  })

  test('a page that is broken off, and one with a thousand tags in each other, are read', () => {
    expect(markdownOf(readStorage('<p>a <strong>b').blocks)).toBe('a **b**')
    expect(markdownOf(readStorage('<p>a</b></i></p><p>c').blocks)).toBe('a\n\nc')
    expect(() => readStorage('<div>'.repeat(5_000))).not.toThrow()
    const from = performance.now()
    for (const text of ['<', '<a ', '<a b="', '<!--', '<![CDATA[', '&', '</p>']) readStorage(text.repeat(5_000))
    expect(performance.now() - from).toBeLessThan(4_000)
  })
})

describe('the texts of Asana', () => {
  test('any text of a task goes there and back', () => {
    // Asana writes the name of a person itself
    const filled = (html: string) => html.replace(/<a data-asana-gid="([^"]*)"\/>/g, '<a href="https://app.asana.com/0/1/list" data-asana-type="user" data-asana-gid="$1">@$1</a>')
    for (const seed of SEEDS.slice(0, 240)) {
      const once = writeAsana(madeTree(seed), { isTask: true, parts: kept('<img data-asana-gid="12"/>', true) })
      expect(readXml(once).ok).toBe(true)
      const { blocks, there } = readAsana(filled(once))
      expect(writeAsana(blocks, { isTask: true, parts: there.parts })).toBe(once)
    }
  })

  test('a remark holds only the tags that a remark may have, and no list stands in a quote', () => {
    for (const seed of SEEDS) {
      const html = writeAsana(madeTree(seed), { isTask: false, parts: kept('<img data-asana-gid="12"/>', true) })
      const tags = new Set([...html.matchAll(/<([a-z]\w*)/g)].map(([, name]) => name!))
      expect([...tags].filter((name) => !['body', 'strong', 'em', 'u', 's', 'code', 'ol', 'ul', 'li', 'a', 'blockquote', 'pre'].includes(name))).toEqual([])
      expect(html).not.toMatch(/<blockquote>(?:(?!<\/blockquote>)[^])*<(?:ul|ol|li|pre)\b/)
      expect(html).not.toMatch(/<li>(?:(?!<\/li>)[^])*<(?:h1|h2|pre|blockquote)\b/)
    }
  })

  test('is read as Markdown', () => {
    const { blocks, there } = readAsana('<body>For <a href="https://app.asana.com/0/56789/list" data-asana-accessible="true" data-asana-dynamic="true" data-asana-type="user" data-asana-gid="54321">@Tim</a>,\nsee <a href="https://app.asana.com/0/5678/1234" data-asana-type="task" data-asana-gid="1234">Buy milk</a>\n\n<ul><li>a</li><li>b</li></ul><img data-asana-gid="77" alt="plan.png" src="https://example.test/x?token=1"/></body>')
    expect(markdownOf(blocks)).toMatch(/^For \[@Tim\]\(mention:54321\),\nsee \[Buy milk\]\(https:\/\/app\.asana\.com\/0\/5678\/1234\)\n\n- a\n- b\n\n\[\[file "plan.png" #\w{8}\]\]$/)
    expect(writeAsana(blocks, { isTask: true, parts: there.parts })).toContain('<img data-asana-gid="77"/>')
  })
})
