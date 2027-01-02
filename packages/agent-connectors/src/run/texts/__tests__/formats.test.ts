/**
 * The texts of Jira, Confluence, Asana, ClickUp, Notion and Contentful in both directions. Trees by chance hold every sign that one of the formats could take for its own: what is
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
import { lettersIn, namedIn, readClickup, writeClickup } from '../clickup.ts'
import { readStorage, writeStorage } from '../storage.ts'
import { inlineFrom, readNotion, richFrom, whoIn, writeNotion } from '../notion.ts'
import { losesNothing, markdownOf, type Parts, treeOf } from '../there.ts'
import { type Pages, readRichText, richTextOf, writeRichText } from '../rich-text.ts'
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
    expect(again).toContain('<ri:user ri:userkey="0123456789abcdef0123456789abcdef" />') // gitleaks:allow: a test value, not a secret (OPS-05)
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

describe('the comments of ClickUp', () => {
  type Pieces = Array<{ text?: string; type?: string; user?: { id: number }; attributes?: Record<string, unknown> }>
  const written = (markdown: string) => writeClickup(treeOf(markdown), new Map([['mia', 183], ['183', 183]])) as Pieces
  /** Without the parts that only another system knows: a comment has none. */
  const plain = (blocks: Block[]): Block[] => {
    const isBlock = (one: { kind: string }) => one.kind !== 'text'
    return JSON.parse(JSON.stringify(blocks), (name, value) => (value?.kind === 'part' ? { kind: 'text', text: 'part' } : name === 'blocks' ? value.filter(isBlock) : value)).filter(isBlock)
  }
  const people = (blocks: Block[]) => new Map(namedIn(blocks).map((id, index) => [id, /^\d+$/.test(id) ? Number(id) : 100 + index]))

  test('any text goes there and back', () => {
    for (const seed of SEEDS) {
      const tree = plain(madeTree(seed))
      const once = writeClickup(tree, people(tree))
      const blocks = readClickup(once)
      expect(writeClickup(blocks, people(blocks))).toEqual(once)
      expect(lettersIn(once)).toBe(lettersIn(writeClickup(readClickup(once), people(blocks))))
    }
  })

  test('have only the looks that are written down for them, and a line has its look at its end', () => {
    for (const seed of SEEDS) {
      const tree = plain(madeTree(seed))
      for (const { type, text, attributes = {} } of writeClickup(tree, people(tree)) as Pieces) {
        if (type === 'tag') continue
        const ofLine = Object.keys(attributes).filter((name) => ['list', 'indent', 'code-block'].includes(name))
        expect(Object.keys(attributes).filter((name) => !['bold', 'italic', 'code', 'link', ...ofLine].includes(name))).toEqual([])
        expect(text === '\n').toBe(!text!.includes('\n') ? false : true)
        if (ofLine.length > 0) expect(text).toBe('\n')
      }
    }
  })

  test('are written with what there is', () => {
    const [plainLine, bullet, none, done] = [{}, { list: { list: 'bullet' } }, { list: { list: 'none' }, indent: 1 }, { list: { list: 'checked' }, indent: 1 }]
    expect(written('# New\n\nAsk [@Mia](mention:mia) for **it**.\n\n- one\n\n  more\n  - [x] two\n\n```sh\na\n\nb\n```\n\n> said\n\n| A | B |\n| - | - |\n| 1 | 2 |')).toEqual([
      { text: 'New', attributes: { bold: true } }, { text: '\n', attributes: plainLine }, { text: '\n', attributes: plainLine },
      { text: 'Ask ', attributes: {} }, { type: 'tag', user: { id: 183 } }, { text: ' for ', attributes: {} }, { text: 'it', attributes: { bold: true } }, { text: '.', attributes: {} }, { text: '\n', attributes: plainLine },
      { text: 'one', attributes: {} }, { text: '\n', attributes: bullet }, { text: 'more', attributes: {} }, { text: '\n', attributes: none }, { text: 'two', attributes: {} }, { text: '\n', attributes: done }, { text: '\n', attributes: plainLine },
      { text: 'a', attributes: {} }, { text: '\n', attributes: { 'code-block': { 'code-block': 'sh' } } }, { text: '\n', attributes: { 'code-block': { 'code-block': 'sh' } } }, { text: 'b', attributes: {} }, { text: '\n', attributes: { 'code-block': { 'code-block': 'sh' } } },
      { text: '> said', attributes: {} }, { text: '\n', attributes: plainLine }, { text: '\n', attributes: plainLine },
      { text: 'A', attributes: { bold: true } }, { text: ' | ', attributes: {} }, { text: 'B', attributes: { bold: true } }, { text: '\n', attributes: plainLine }, { text: '1 | 2', attributes: {} },
    ])
    expect(() => written('Ask [@Eddie](mention:eddie).')).toThrow(BadInput)
    expect(() => written('See [[macro "toc" #1a2b3c4d]].')).toThrow(BadInput)
  })

  test('are read as Markdown', () => {
    const text = (words: string, attributes: Json = {}) => ({ text: words, attributes })
    const read = (...pieces: Json[]) => markdownOf(readClickup(pieces))
    expect(read(text('Look at '), { type: 'tag', user: { id: 183, username: 'Mia Member' }, text: '@Mia Member' }, text(' and '), text('this', { link: 'https://app.example.com/a', bold: true }), text('\nnow'))).toBe('Look at [@Mia Member](mention:183) and [**this**](https://app.example.com/a)\nnow')
    expect(read(text('Steps\n'), text('one'), text('\n', { list: { list: 'ordered' }, 'block-id': 'block-1' }), text('deeper'), text('\n', { list: { list: 'unchecked' }, indent: 1 }), text('two'), text('\n', { list: { list: 'ordered' } }))).toBe('Steps\n\n1. one\n   - [ ] deeper\n2. two')
    expect(read(text('What is inside'), text('\n', { list: { list: 'toggled' } }), text('This'), text('\n', { list: { list: 'none' }, indent: 1 }))).toBe('- What is inside\n\n  This')
    expect(read(text('a < b\n\nc'), text('\n', { 'code-block': { 'code-block': 'plain' } }))).toBe('a < b\n\n```\nc\n```')
    // what we do not know says its words, and nothing breaks
    expect(read({ type: 'emoticon', text: 'x', emoticon: { code: '1f60a' } }, { type: 'image', text: 'plan.png', image: { name: 'plan.png', url: 'https://files.example.com/plan.png' } }, { type: 'task_mention', text: 'Buy milk', task_mention: { task_id: '86abc' } }, { type: 'tomorrow', text: 'new' })).toBe('😊[plan.png](https://files.example.com/plan.png)[Buy milk](https://app.clickup.com/t/86abc)new')
    for (const nothing of [null, undefined, [], [null], 'x', [{ text: 1, attributes: null }], [{ type: 'emoticon', emoticon: { code: 'ffffff' } }]]) expect(readClickup(nothing as Json)).toEqual([])
  })
})

describe('the texts of Notion', () => {
  const MIA = '1f3a5d10-0000-4000-8000-0000000000a1'
  const people = (blocks: Block[]) => new Map(namedIn(blocks).map((id, index) => [id, /^[0-9a-f-]{36}$/.test(id) ? id : `1f3a5d10-0000-4000-8000-${String(index).padStart(12, '0')}`]))
  const written = (markdown: string) => writeNotion(treeOf(markdown), new Map([['mia', MIA], [MIA, MIA]]), null)
  const read = (markdown: string) => markdownOf(readNotion(markdown, new Map([[MIA, 'Mia Member']])).blocks)
  /** What Notion has, in the way that it is read back: four headings, tables without sides, lists from one and never two in a row. */
  const known = (blocks: Block[]): Block[] =>
    blocks.reduce<Block[]>((made, block) => {
      const last = made.at(-1)
      if (block.kind === 'part') made.push({ kind: 'paragraph', inside: [block] })
      else if (block.kind !== 'list') made.push(block.kind === 'heading' ? { ...block, level: Math.min(4, block.level) as 4 } : block.kind === 'quote' ? { ...block, blocks: known(block.blocks) } : block)
      else {
        const items = block.items.map((item) => ({ ...item, blocks: known(item.blocks) }))
        if (last?.kind === 'list' && last.isNumbered === block.isNumbered) last.items.push(...items)
        else made.push({ ...block, from: 1, items })
      }
      return made
    }, [])

  test('any text goes there and back', () => {
    for (const seed of SEEDS) {
      const tree = known(madeTree(seed))
      const once = writeNotion(tree, people(tree), { ...readNotion('').there, parts: kept('<mention url="https://app.notion.com/p/1">A page</mention>', true) } as never)
      const { blocks, there } = readNotion(once)
      expect([seed, writeNotion(blocks, people(blocks), there)]).toEqual([seed, once])
      expect(there.lost.size).toBe(0)
    }
  })

  test('are written with tags for every look, and no sign of a text means anything', () => {
    expect(written('**bold** *it* ~~no~~ `a<b>`\\\nnext [@Mia](mention:mia) [here](<https://a.test/x (1)>)')).toBe(`<b>bold</b> <i>it</i> <s>no</s> <code>a<b></code><br />next <mention url="user://${MIA}" /> [here](https://a.test/x%20%281%29)`)
    expect(written('5 \\* 3, a_b, 5$ to 6$, \\<b\\>, :smile:, &amp;lt; \\[x\\] a|b')).toBe(String.raw`5 \* 3, a\_b, 5\$ to 6\$, \<b>, \:smile:, &amp;lt; \[x\] a\|b`)
    expect(written('`` a</code>` ``')).toBe('`` a</code>` ``')
    expect(written('\\# a\n\n1\\. b\n\n\\- c')).toBe('\\# a\n\n1\\. b\n\n\\- c')
    expect(written('- a\n  1. b\n- c\n\n- [ ] d\n- [x] e')).toBe('- a\n  1. b\n- c\n\n- [ ] d\n- [x] e')
    // an entry with more than words has no plain form there
    expect(written('- a\n\n  more\n- b')).toBe('<ul>\n<li>\na\n\nmore\n</li>\n<li>\nb\n</li>\n</ul>')
    expect(written('- [x] a\n\n  more')).toBe('<todo checked="true">\na\n\nmore\n</todo>')
    expect(written('| A | B |\n| - | - |\n| 1 | 2 |')).toBe('| A | B |\n| --- | --- |\n| 1 | 2 |')
    // a bar among letters would end the cell
    expect(written('| A |\n| - |\n| `a\\|b` |')).toBe('<table header-row="true">\n<tr>\n<td>\nA\n</td>\n</tr>\n<tr>\n<td>\n<code>a|b</code>\n</td>\n</tr>\n</table>')
    expect(written('```sh\na\n```\n\n```\n```')).toBe('```sh\na\n```\n\n```txt\n\n```')
    expect(() => written('Ask [@Eddie](mention:eddie).')).toThrow(BadInput)
    expect(() => written('See [[page "Plan" #1a2b3c4d]].')).toThrow(BadInput)
  })

  test('are read as Markdown, with names for what Markdown cannot say', () => {
    const page = `Hi <mention url="user://${MIA}" />, <span color="red" discussion-urls="discussion://1">look</span> on <date start="2027-04-30" />: $E=mc^2$ \\* 2 &lt; 3<br />in <mention url="https://app.notion.com/p/1">Plan</mention>

<callout icon="💡" color="blue_bg">
Mind this

- one
</callout>

![Menu](https://files.example.com/a/menu.png?X-Amz-Signature=1)

<page url="https://app.notion.com/p/2">
Below
</page>

<file source="https://files.example.com/b/report%201.pdf?X-Amz-Signature=2" />

<toggle heading="h2">
More

inside
</toggle>

<p>
in

further in
</p>

<table header-row="false">
<tr>
<td>
x
</td>
<td color="red">
</td>
</tr>
</table>

<columns>
<column>
left
</column>
<column>
right
</column>
</columns>

<unknown url="https://app.notion.com/p/3#4" alt="button" />`
    const { blocks, there } = readNotion(page, new Map([[MIA, 'Mia Member']]))
    const ours = markdownOf(blocks)
    expect(ours.replace(/ #[0-9a-f]{8}\]\]/g, ']]')).toBe(`Hi [@Mia Member](mention:${MIA}), look on [[date 2027-04-30]]: [[formula E=mc^2]] * 2 < 3
in [[page "Plan"]]

> Mind this
>
> - one

[[image "Menu"]]

[[page "Below"]]

[[file "report 1.pdf"]]

## More

inside

in

further in

|  |  |
| --- | --- |
| x |  |

left

right

[[button]]`)
    expect([...there.lost].sort()).toEqual(['boxes with a sign', 'colours', 'columns', 'comments on words', 'what is indented', 'what opens and closes'])
    // what has a name goes back as it was, with the link of now; and the same file has the same name when its link is another one
    const back = writeNotion(treeOf(ours), new Map([[MIA, MIA]]), there)
    for (const raw of ['<date start="2027-04-30" />', '$E=mc^2$', '![Menu](https://files.example.com/a/menu.png?X-Amz-Signature=1)', '<page url="https://app.notion.com/p/2">\nBelow\n</page>', '<unknown url="https://app.notion.com/p/3#4" alt="button" />']) expect(back).toContain(raw)
    expect(read(page.replaceAll('X-Amz-Signature=', 'X-Amz-Signature=9'))).toBe(ours)
    expect(() => losesNothing(there, [], { isAllowed: false, instead: 'X' })).toThrow(BadInput)
    expect(whoIn(page)).toEqual([MIA])
  })

  test('what is broken off or unknown is read as words, and in no time', () => {
    for (const [text, seen] of [['<b>open', '\\<b\\>open'], ['</b> x', '\\</b\\> x'], ['<strange>x', '\\<strange\\>x'], ['[a](javascript:alert(1))', 'a'], ['```\nopen', '```\nopen\n```'], ['', '']] as const) expect(read(text)).toBe(seen.replace(/\\>/g, '>').replace(/\\</g, '\\<'))
    const from = performance.now()
    for (const sign of ['<b>', '[', '<ul>\n<li>\n', '- ', '> ', '$', '\\', '| ', '<p>', '```', '<table><tr><td>', '<span color="red">', '&lt;']) readNotion(sign.repeat(2_000))
    expect(performance.now() - from).toBeLessThan(4_000)
  })

  test('fields and comments are pieces of text with looks', () => {
    const rich = (markdown: string) => richFrom(treeOf(markdown), new Map([['mia', MIA]]))
    expect(rich('Ask [@Mia](mention:mia) **now** [there](https://a.test/)\\\nor\n\n- a\n- b')).toEqual([
      { type: 'text', text: { content: 'Ask ' } }, { type: 'mention', mention: { type: 'user', user: { id: MIA } } }, { type: 'text', text: { content: ' ' } }, { type: 'text', text: { content: 'now' }, annotations: { bold: true } }, { type: 'text', text: { content: ' ' } },
      { type: 'text', text: { content: 'there', link: { url: 'https://a.test/' } } }, { type: 'text', text: { content: '\nor\n\n• a\n• b' } },
    ])
    // 2,000 signs in a piece, and no sign is cut in two
    const long = rich(`${'a'.repeat(1_999)}😀${'b'.repeat(2_500)}`) as Array<{ text: { content: string } }>
    expect(long.map(({ text }) => text.content.length)).toEqual([1_999, 2_000, 502])
    expect(() => rich(Array.from({ length: 60 }, (_, index) => `**a${index}** b`).join(' '))).toThrow('at most 100 pieces')
    expect(() => rich('[[page "Plan" #1a2b3c4d]]')).toThrow(BadInput)
    const answer: Json = [{ type: 'text', text: { content: 'Two\nlines', link: null }, annotations: { bold: true, color: 'red' }, plain_text: 'Two\nlines', href: null }, { type: 'mention', mention: { type: 'user', user: { id: MIA } }, plain_text: '@Mia Member' }, { type: 'mention', mention: { type: 'date', date: { start: '2027-04-30' } }, plain_text: '2027-04-30' }, { type: 'equation', equation: { expression: 'x^2' }, plain_text: 'x^2' }]
    expect(markdownOf([{ kind: 'paragraph', inside: inlineFrom(answer) }])).toBe(`**Two**\n**lines**[@Mia Member](mention:${MIA})2027-04-30x\\^2`)
    for (const nothing of [null, undefined, 'x', {}, [null], [{}]]) expect(plainOf(inlineFrom(nothing as Json))).toBe('')
  })
})

describe('the rich text of Contentful', () => {
  const PAGE = 'https://app.contentful.com/spaces/northwind/environments/master/'
  const pages: Pages = {
    addressOf: (kind, id) => `${PAGE}${kind === 'Entry' ? 'entries' : 'assets'}/${id}`,
    linkOf: (address) => { const [, kind, id] = /\/(entries|assets)\/([\w.-]+)$/.exec(address) ?? []; return id && address.startsWith(PAGE) ? { kind: kind === 'entries' ? 'Entry' : 'Asset', id } : null },
  }
  const node = (nodeType: string, content: Json[], data: Json = {}) => ({ nodeType, data, content })
  const text = (value: string, ...marks: string[]) => ({ nodeType: 'text', value, marks: marks.map((type) => ({ type })), data: {} })
  const to = (linkType: string, id: string) => ({ target: { sys: { type: 'Link', linkType, id } } })

  test('any text goes there and back', () => {
    for (const seed of SEEDS) {
      const once = writeRichText(madeTree(seed), pages, kept<Json>(node('embedded-entry-inline', [], to('Entry', 'price-1')), true))
      const { blocks, there } = readRichText(once, pages)
      expect(writeRichText(blocks, pages, there.parts)).toEqual(once)
      expect(there.lost.size).toBe(0)
    }
  })

  test('is read as Markdown, with names for what Markdown cannot say', () => {
    const { blocks, there } = readRichText(node('document', [
      node('heading-2', [text('Opening hours')]),
      node('paragraph', [text('See '), node('entry-hyperlink', [text('our prices')], to('Entry', 'prices')), text(' and '), node('hyperlink', [text('the map', 'bold')], { uri: 'https://maps.example/x' }), text(', now '), node('embedded-entry-inline', [], to('Entry', 'price-1')), text('.\nBye', 'superscript')]),
      node('embedded-asset-block', [], to('Asset', 'shop-front')),
      node('table', [node('table-row', [node('table-header-cell', [node('paragraph', [text('Day')])])]), node('table-row', [node('table-cell', [node('paragraph', [text('Monday', 'sparkling')])], { colspan: 2 })])]),
      node('paragraph', [text('')]),
    ]), pages)
    const words = markdownOf(blocks)
    expect(words).toMatch(/^## Opening hours\n\nSee \[our prices\]\(https:\/\/app\.contentful\.com\/spaces\/northwind\/environments\/master\/entries\/prices\) and \[\*\*the map\*\*\]\(https:\/\/maps\.example\/x\), now \[\[entry "price-1" #[0-9a-f]{8}\]\]/)
    expect(words).toMatch(/\[\[asset "shop-front" #[0-9a-f]{8}\]\]/)
    expect([...there.lost].toSorted()).toEqual(['how some letters look', 'joined cells'])
    const again = JSON.stringify(writeRichText(treeOf(words), pages, there.parts))
    expect(again).toContain(JSON.stringify(node('entry-hyperlink', [text('our prices')], to('Entry', 'prices'))))
    expect(again).toContain(JSON.stringify(node('embedded-asset-block', [], to('Asset', 'shop-front'))))
  })

  test('nothing and a kind of block of tomorrow are read, and nothing is written as one empty paragraph', () => {
    expect(readRichText(null, pages).blocks).toEqual([])
    const { blocks, there } = readRichText(node('document', [node('carousel', [text('x')])]), pages)
    expect(writeRichText(blocks, pages, there.parts)).toEqual(node('document', [node('carousel', [text('x')])]))
    expect(writeRichText([], pages)).toEqual(node('document', [node('paragraph', [text('')])]))
  })

  test('a quote holds only paragraphs, and code stands in a line of its own', () => {
    expect(writeRichText(treeOf('> # Mind\n>\n> - the gap\n\n```\na\nb\n```'), pages)).toEqual(node('document', [
      node('blockquote', [node('paragraph', [text('Mind', 'bold')]), node('paragraph', [text('• the gap')])]), node('paragraph', [text('a\nb', 'code')]),
    ]))
  })

  test('a text goes behind the one that is there, and one in its place says what would be gone', () => {
    const way = richTextOf(pages)
    const before = node('document', [node('paragraph', [text('Hello', 'sparkling')])])
    expect(way.behind(before, 'More')).toEqual(node('document', [...before.content, node('paragraph', [text('More')])]))
    expect(() => way.instead(before, 'New', false)).toThrow('how some letters look')
    expect(way.instead(before, 'New', true)).toEqual(node('document', [node('paragraph', [text('New')])]))
  })
})
