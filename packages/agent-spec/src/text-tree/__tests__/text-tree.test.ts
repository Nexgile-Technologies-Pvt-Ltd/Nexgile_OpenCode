/** Markdown to the tree and back: a text keeps its form, and what somebody typed never becomes a sign of Markdown. */
import { describe, expect, test } from 'bun:test'
import { type Block, type Inline, inlineOf, type Look, LOOKS, markdownOf, meantTree, partOf, partText, plainOf, treeOf } from '../index.ts'
import { madeTree, tidy } from '../../testing/index.ts'

/** Letter by letter, each with its look. How a text is cut into pieces says nothing, an address is a link by itself, and room looks like nothing. */
function letters(inside: readonly Inline[], withLooks: boolean): string[] {
  return tidy(inside).flatMap((piece) => {
    if (piece.kind !== 'text') return [JSON.stringify(piece)]
    const link = piece.link !== undefined && !piece.text.includes(piece.link.replace(/^(?:https?:\/\/|mailto:)/, '')) ? piece.link : ''
    return [...piece.text].map((letter) => (/\s/.test(letter) ? ' ' : `${letter}${withLooks ? LOOKS.filter((name) => piece[name]).join() : ''}${link}`))
  })
}
/** More than one of these at once is more than every reader can follow beside other signs. Then the words count. */
const isHard = (inside: readonly Inline[]) => inside.some((piece) => piece.kind === 'text' && [piece.strong, piece.em, piece.struck].filter(Boolean).length > 1)
const compared = (blocks: readonly Block[], hard: Set<string>, at = ''): unknown[] =>
  blocks.map((block, index) => {
    const place = `${at}/${index}`
    const words = (inside: readonly Inline[], where: string) => {
      if (isHard(inside)) hard.add(where)
      return letters(inside, !hard.has(where))
    }
    switch (block.kind) {
      case 'paragraph':
      case 'heading': return { ...block, inside: words(block.inside, place) }
      case 'quote': return { ...block, blocks: compared(block.blocks, hard, place) }
      case 'list': return { ...block, items: block.items.map((item, one) => ({ done: item.done, blocks: compared(item.blocks, hard, `${place}.${one}`) })) }
      case 'table': return { ...block, head: block.head?.map((cell, one) => words(cell, `${place}.h${one}`)) ?? null, rows: block.rows.map((row, line) => row.map((cell, one) => words(cell, `${place}.${line}.${one}`))) }
      default: return block
    }
  })

const same = (markdown: string) => expect(markdownOf(treeOf(markdown))).toBe(markdown)
const p = (text: string, look: Look = {}): Block => ({ kind: 'paragraph', inside: [{ kind: 'text', ...look, text }] })

describe('there and back', () => {
  test('trees by chance, with signs in every place', () => {
    for (let seed = 1; seed <= 1_500; seed++) {
      const tree = madeTree(seed)
      const hard = new Set<string>()
      const wanted = compared(tree, hard)
      const markdown = markdownOf(tree)
      expect({ seed, tree: compared(treeOf(markdown), hard) }).toEqual({ seed, tree: wanted })
      // and for the reader of what a model means
      expect({ seed, tree: compared(meantTree(markdown), hard) }).toEqual({ seed, tree: wanted })
    }
  }, 30_000)
  test('what a person would write stays letter for letter', () => {
    same('## Steps\n\nPlease **check** the *late* order ~~4711~~ `SO-4711`:\n\n1. Open it\n2. Look at:\n   - the date\n   - the [address](https://example.test/a)\n3. Call [@Mia Member](mention:712020:ab-cd)\n\n- [x] asked\n- [ ] answered\n\n> He said:\n> tomorrow\n\n```sql\nSELECT 1\n```\n\n| Part | Price |\n| --- | --: |\n| A | 1 |\n\n___\n\nThe end')
  })
  test('a new line is a new line, as in a comment of GitHub', () => {
    expect(treeOf('Example Street 1\n12345 Berlin')).toEqual([{ kind: 'paragraph', inside: [{ kind: 'text', text: 'Example Street 1' }, { kind: 'break' }, { kind: 'text', text: '12345 Berlin' }] }])
    same('Example Street 1\n12345 Berlin')
  })
})

describe('what somebody typed is a text', () => {
  test('a tag is shown as it was typed, but for the three that say what Markdown cannot', () => {
    expect(plainOf(inlineOf(treeOf('Kim <b>Kunde</b> <script>x</script>\n\n<div onclick="x">y</div>')))).toBe('Kim <b>Kunde</b> <script>x</script>\n<div onclick="x">y</div>')
    expect(treeOf('H<sub>2</sub>O <u>now</u>')).toEqual([{ kind: 'paragraph', inside: [{ kind: 'text', text: 'H' }, { kind: 'text', text: '2', sub: true }, { kind: 'text', text: 'O ' }, { kind: 'text', text: 'now', underlined: true }] }])
    expect(treeOf('a <u>b')).toEqual([p('a <u>b')])
  })
  test('a link leads to a page or a mailbox, and nowhere else', () => {
    expect(treeOf('[here](javascript:alert(1))')).toEqual([p('here (javascript:alert(1))')])
    expect(treeOf('[file](file:///etc/passwd)')).toEqual([p('file (file:///etc/passwd)')])
    expect(treeOf('[mail](mailto:kim@kunde.test)')).toEqual([p('mail', { link: 'mailto:kim@kunde.test' })])
  })
  test('a picture is a link: nobody who opens the text asks its address for it', () => {
    expect(treeOf('![a map](https://elsewhere.test/x.png?who=1)')).toEqual([p('a map', { link: 'https://elsewhere.test/x.png?who=1' })])
  })
  test('"[Note]: call" is a sentence, and the address of a link is none', () => {
    expect(treeOf('[Note]: call')).toEqual([p('[Note]: call')])
    expect(treeOf('See [the page][1].\n\n[1]: https://example.test/a')).toEqual([{ kind: 'paragraph', inside: [{ kind: 'text', text: 'See ' }, { kind: 'text', text: 'the page', link: 'https://example.test/a' }, { kind: 'text', text: '.' }] }])
  })
  test('signs that nobody sees are gone, and the others are all there', () => {
    expect(treeOf('a\u0000b\u0007c\ud800 🙂 שלום')).toEqual([p('abc 🙂 שלום')])
    expect(treeOf('&amp; &#65; &copy; &lt;b&gt;')).toEqual([p('& A &copy; <b>')])
  })
})

describe('a mention and a part', () => {
  test('a mention has the number of a person, whatever signs are in it', () => {
    const inside: Inline[] = [{ kind: 'mention', id: 'dom\\kim (x)%', name: 'Kim [K] *Kunde*' }]
    expect(treeOf(markdownOf([{ kind: 'paragraph', inside }]))).toEqual([{ kind: 'paragraph', inside }])
  })
  test('a part has a number of its own, and is another one when it was changed', () => {
    const toc = partOf('macro "toc"', '<ac:structured-macro ac:name="toc"/>')
    expect(toc).toEqual({ kind: 'part', what: 'macro "toc"', id: expect.stringMatching(/^[0-9a-f]{8}$/) })
    expect(partOf('macro "toc"', '<ac:structured-macro ac:name="toc" />').id).not.toBe(toc.id)
    expect(partOf('a [[b]] #c\n', 'x').what).toBe('a b c')
    expect(treeOf(`Before\n\n${partText(toc)}\n\nand ${partText(toc)} after`)).toEqual([p('Before'), toc, { kind: 'paragraph', inside: [{ kind: 'text', text: 'and ' }, toc, { kind: 'text', text: ' after' }] }])
  })
  test('a part is found again wherever it stands, whatever it is called', () => {
    for (const name of ['all <prices>', 'http://example.test/a_b.png', '_plan_.png', 'my_plan_2.png', 'formula x^2', 'formula $a^2$', 'H~2~O and 2*3*4', '• a', '<b>a</b>', 'kim@kunde.test', 'a|b', '**a**', '&amp;', 'A & B', '&#65;', '`x`', '~~x~~', 'C:\\new\\x', '🙂'.repeat(60), ']] #1', '1. a', '- a', '# a', '', 'www.example.test', '\u0000', '!', '"', "O'Neill"]) {
      const part = partOf(name, name)
      const line: Inline[] = [{ kind: 'text', text: 'a ' }, part, { kind: 'text', text: ' b' }]
      const tree: Block[] = [part, { kind: 'heading', level: 2, inside: line }, { kind: 'list', isNumbered: false, from: 1, items: [{ blocks: [{ kind: 'paragraph', inside: line }], done: null }] }, { kind: 'table', sides: [null], head: [line], rows: [[[part]]] }]
      expect(treeOf(markdownOf(tree))).toEqual(tree)
      expect(meantTree(markdownOf(tree))).toEqual(tree)
    }
  })
})

describe('boxes, parts that open and pictures, for a system that has them', () => {
  const has = { boxes: true, pictures: true }
  const forms = [
    '> [!NOTE]\n> Only until March.', '> [!WARNING] Mind the gap\n> - a\n> - b', '> [!CAUTION]', '> [!TIP]\n> ```js\n> a\n> ```', '- one\n\n  > [!TIP]\n  > in a list',
    '<details><summary>More &amp; more</summary>\n\nHidden **text**\n\n<details><summary>In it</summary>\n\nx\n\n</details>\n\n</details>\n\nafter',
    '![A plan](plan.png) and ![x](https://acme.test/b.png)', '![](a%20b.png) ![x](50%25%20off.png)', '| a |\n| --- |\n| ![p](x.png) |',
  ]
  for (const text of forms) test(JSON.stringify(text), () => {
    const tree = treeOf(text, has)
    expect(JSON.stringify(tree)).toMatch(/"(?:box|picture)":/)
    expect(treeOf(markdownOf(tree), has)).toEqual(tree)
    // for every other system the same signs are what somebody typed
    expect(JSON.stringify(treeOf(text))).not.toMatch(/"(?:box|picture)":/)
  })
  test('what each of them is', () => {
    expect(treeOf('> [!note] Mind *this*\n> Words.', has)).toEqual([{ kind: 'quote', box: { kind: 'notice', tone: 'note', title: 'Mind this' }, blocks: [p('Words.')] }])
    expect(treeOf('<details><summary>More</summary>\n\nWords.\n\n</details>', has)).toEqual([{ kind: 'quote', box: { kind: 'fold', title: 'More' }, blocks: [p('Words.')] }])
    expect(treeOf('![A plan](a%20plan.png)', has)).toEqual([{ kind: 'paragraph', inside: [{ kind: 'text', text: 'A plan', picture: 'a plan.png' }] }])
  })
  test('the same signs as words stay words', () => {
    for (const typed of ['> \\[!NOTE] typed', '> [!NOBODY] knows it', '<details><summary>open</summary>\n\nnever closed', '</details>']) expect(JSON.stringify(treeOf(typed, has))).not.toContain('"box":')
    const said: Block[] = [{ kind: 'quote', blocks: [p('[!NOTE] was typed by somebody')] }]
    expect(treeOf(markdownOf(said), has)).toEqual(said)
  })
  test('however deep they are, it does not take long', () => {
    const started = performance.now()
    for (const text of ['<details><summary>a</summary>\n\n'.repeat(500), `${'<details><summary>a</summary>\n\n'.repeat(500)}${'</details>\n\n'.repeat(500)}`, '> [!NOTE]\n'.repeat(2_000), '![a](b.png)'.repeat(2_000)]) treeOf(text, has)
    expect(performance.now() - started).toBeLessThan(5_000)
  })
})

test('what has room for one line only gets the words of all, one below the other', () => {
  expect(plainOf(inlineOf(treeOf('# Title\n\n1. one\n   - [x] in\n2. two\n\n> said\n\n| a | b |\n|-|-|\n| 1 | 2 |')))).toBe('Title\n1. one\n\u00a0\u00a0☑ in\n2. two\nsaid\na | b\n1 | 2')
})

test('no text takes long', () => {
  const before = performance.now()
  for (const text of ['*a ', '**a ', '_a *b ', '~a ', '[', '![', '[a](', '`a``b', '<a ', '> ', '- ', '|a', '\\', 'a\n', 'https://']) treeOf(text.repeat(Math.ceil(12_000 / text.length)))
  expect(performance.now() - before).toBeLessThan(5_000)
})

test('an entry without words that holds another list stays an entry, and becomes no line', () => {
  const list = (items: Block[][], isNumbered = false): Block => ({ kind: 'list', isNumbered, from: 1, items: items.map((blocks) => ({ blocks, done: null })) })
  const words: Block = { kind: 'paragraph', inside: [{ kind: 'text', text: 'after' }] }
  for (const inner of [[[], [words]], [[], []], [[words], []], [[]]] as Block[][][]) {
    for (let tree = list(inner), deep = 1; deep < 6; deep++) {
      tree = list([[tree], [words]])
      for (const read of [treeOf, meantTree]) expect(read(markdownOf([tree]))).toEqual([tree])
      const numbered = list([[tree], []], true)
      for (const read of [treeOf, meantTree]) expect(read(markdownOf([numbered]))).toEqual([numbered])
    }
  }
})

describe('lines that end with the tag of HTML', () => {
  const meant = (text: string): string => markdownOf(meantTree(text))
  test.each([
    ['Two parts:<br>- one<br>- two', 'Two parts:\n\n- one\n- two'],
    ['Parts:<br/>1. one<BR />2. two<br>', 'Parts:\n\n1. one\n2. two'],
    ['• one<br>• two', '- one\n- two'],
    ['1. one\n2. two<br>3. three', '1. one\n2. two\n3. three'],
    ['- a\n  - b<br>- c\n- d', '- a\n  - b\n  - c\n- d'],
    ['> - a<br>- b', '> - a\n> - b'],
  ])('%j is a list', (text, list) => { expect(meantTree(text)).toEqual(treeOf(list)) })
  test('one dash alone stands before a name, and code and cells keep the tag', () => {
    expect(meantTree('Kind regards<br>- Mia')).toEqual([{ kind: 'paragraph', inside: [{ kind: 'text', text: 'Kind regards' }, { kind: 'break' }, { kind: 'text', text: '- Mia' }] }])
    expect(meantTree('a\\<br>- b\\<br>- c')).toEqual([{ kind: 'paragraph', inside: [{ kind: 'text', text: 'a<br>- b<br>- c' }] }])
    expect(meantTree('`a<br>- b<br>- c`')).toEqual([{ kind: 'paragraph', inside: [{ kind: 'text', text: 'a<br>- b<br>- c', code: true }] }])
    expect(meantTree('```\na<br>- b<br>- c\n```')).toMatchObject([{ kind: 'code', text: 'a<br>- b<br>- c' }])
    expect(meantTree('| a | b |\n|---|---|\n| x<br>- y<br>- z | 1 |')).toHaveLength(1)
    expect(meant('| a | b |\n|---|---|\n| x<br>- y<br>- z | 1 |')).toMatch(/^\| a/)
  })
})
