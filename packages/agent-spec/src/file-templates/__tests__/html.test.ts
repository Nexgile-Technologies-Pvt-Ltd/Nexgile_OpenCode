/** Pages of HTML that a program writes (BLD-5): from a template, from Markdown, from blocks and from a list. */
import { describe, expect, test } from 'bun:test'
import { HtmlValidate } from 'html-validate'
import { Parser } from 'htmlparser2'
import type { ExprType } from '../../expr/index.ts'
import type { Json } from '../../schema/index.ts'
import { checkPlaces, freeNames, readContent, readTemplate, starterTemplate, lossesOf, textOfBlocks, withTexts, writeRows, writeText, type Writing, type Written } from '../index.ts'
import { TRICKS } from './tricks.ts'

const TEXT: ExprType = { kind: 'text' }
const WRITING: Writing = { timeZone: 'Europe/Berlin' }
const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const template = (text: string) => readTemplate('html', encode(text), 'A file')
const textOf = (written: Written): string => { if (!written.ok) throw new Error(written.message || written.needs?.join()); return new TextDecoder().decode(written.bytes) }
const object = (fields: Record<string, ExprType>, optional: readonly string[] = []): ExprType => ({ kind: 'object', fields: Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, { type, ...(optional.includes(name) && { optional: true as const }) }])) })
const list = (of: ExprType): ExprType => ({ kind: 'list', of })
const typeOf = (value: Json): ExprType => (Array.isArray(value) ? list(value[0] === undefined ? { kind: 'unknown' } : typeOf(value[0])) : typeof value === 'object' && value !== null ? object(Object.fromEntries(Object.entries(value).map(([name, one]) => [name, typeOf(one)]))) : typeof value === 'boolean' ? { kind: 'boolean' } : typeof value === 'number' ? { kind: 'whole' } : TEXT)
const filled = (text: string, data: Json, { type = typeOf(data), ...writing }: Partial<Writing> & { type?: ExprType } = {}): Written => template(text).fill(data, type, { ...WRITING, ...writing })
const bodyOf = (written: Written): string => /<body[^>]*>\n([\s\S]*)\n<\/body>/.exec(textOf(written))![1]!
const problemsOf = (text: string): string[] => template(text).problems.map(({ where, message }) => `${where}: ${message}`)

interface Tag { name: string; attributes: Record<string, string> }
function tagsOf(html: string): Tag[] {
  const tags: Tag[] = []
  new Parser({ onopentag: (name, attributes) => void tags.push({ name, attributes }) }).end(html)
  return tags
}
/** All that could run, send or fetch something. */
function dangersIn(html: string): string[] {
  return tagsOf(html).flatMap(({ name, attributes }) => [
    ...(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea', 'base', 'link', 'template', 'noscript', 'math'].includes(name) ? [name] : []),
    ...(name === 'meta' && /refresh/i.test(attributes['http-equiv'] ?? '') ? ['refresh'] : []),
    ...Object.entries(attributes).flatMap(([key, value]) => (key.startsWith('on') || key === 'srcdoc' || (key === 'style' && /url|expression|import/i.test(value)) ? [key] : [])),
    ...(['href', 'src', 'action', 'data'] as const).flatMap((key) => { const value = attributes[key]?.replace(/[\s\u0000-\u0020]/g, ''); return value !== undefined && (/^(?:javascript|vbscript):/i.test(value) || (/^data:/i.test(value) && !/^data:image\//i.test(value)) || (key !== 'href' && /^(?:https?:)?\/\//i.test(value))) ? [value] : [] }),
  ])
}

const PRODUCT = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>{{product.name}}</title><style>.price { font-weight: bold } @media print { .price { color: black } }</style></head>
<body>
<main>
<h1>{{product.name}}</h1>
{{#photos}}
<figure><img src="{{file}}" alt="{{says}}"><figcaption>{{says}}</figcaption></figure>
{{/photos}}
<p class="price">{{price}}</p>
<p class="words">{{free words}}</p>
<h2>Sizes</h2>
<table>
<thead><tr><th scope="col">Size</th><th scope="col">In stock</th></tr></thead>
<tbody><tr><td>{{#sizes}}{{size}}</td><td>{{count}}{{/sizes}}</td></tr></tbody>
</table>
{{#note}}<p>Please note: {{note}}</p>{{/note}}
{{^sizes}}<p>There is no size at the moment.</p>{{/sizes}}
<p><a href="https://shop.example/p/{{product.id}}">Look at it in the shop</a></p>
</main>
</body>
</html>`
const PRODUCT_TYPE = object({
  product: object({ name: TEXT, id: TEXT }), price: { kind: 'money', currency: 'EUR' }, note: TEXT, words: TEXT,
  photos: list(object({ file: { kind: 'text', isFile: true }, says: TEXT })), sizes: list(object({ size: TEXT, count: { kind: 'whole' } })),
}, ['note'])
const PICTURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const PHOTOS = { file_1: PICTURE, file_2: PICTURE, file_3: PICTURE }
const product = (more: Record<string, Json> = {}): Json => ({
  product: { name: 'Trail shoe “Föhn”', id: 'ts-7' }, price: '89.90', note: 'Runs small.', words: 'Light and **firm**.\n\n- for stones\n- for snow', photos: [{ file: 'file_1', says: 'From the front' }, { file: 'file_2', says: 'From the side' }, { file: 'file_3', says: 'The sole' }],
  sizes: [{ size: '42', count: 3 }, { size: '43', count: 0 }], ...more,
})
const productPage = (more: Record<string, Json> = {}, writing: Partial<Writing> = {}) => filled(PRODUCT, product(more), { type: PRODUCT_TYPE, pictures: PHOTOS, language: 'de', ...writing })

const checker = new HtmlValidate({ extends: ['html-validate:recommended', 'html-validate:a11y'], rules: { 'no-inline-style': 'off', 'no-trailing-whitespace': 'off', 'long-title': 'off', 'require-sri': 'off' } })
async function findingsOf(html: string): Promise<string[]> {
  const { results } = await checker.validateString(html)
  return results.flatMap(({ messages }) => messages.map(({ ruleId, message, line }) => `${line}: ${ruleId}: ${message}`))
}

describe('a page from a template', () => {
  test('has each value in its place, its pictures inside, and its title', () => {
    const html = textOf(productPage())
    expect(html).toContain('<title>Trail shoe “Föhn”</title>')
    expect(html).toContain('<h1>Trail shoe “Föhn”</h1>')
    expect(html).toContain('<p class="price">89,90</p>')
    expect(html).toContain('<p class="words">Light and <strong>firm</strong>.</p>\n<ul>\n<li>for stones</li>\n<li>for snow</li></ul>')
    expect(html).toContain('<tbody><tr><td>42</td><td>3</td></tr><tr><td>43</td><td>0</td></tr></tbody>')
    expect(html).toContain('<p>Please note: Runs small.</p>')
    expect(html).not.toContain('There is no size')
    expect(html).toContain('href="https://shop.example/p/ts-7"')
    expect(tagsOf(html).filter(({ name }) => name === 'img').map(({ attributes }) => attributes)).toEqual(['From the front', 'From the side', 'The sole'].map((alt) => ({ src: PICTURE, alt })))
    expect(html).not.toContain('{{')
  })
  test('is the same file for the same values, byte for byte', () => {
    expect(textOf(productPage())).toBe(textOf(productPage()))
  })
  test('without what is missing, and with what stands there for an empty list', () => {
    const { note: _, ...without } = product({ sizes: [] }) as Record<string, Json>
    const html = textOf(filled(PRODUCT, without, { type: PRODUCT_TYPE, pictures: PHOTOS }))
    expect(html).not.toContain('Please note')
    expect(html).toContain('<tbody></tbody>')
    expect(html).toContain('<p>There is no size at the moment.</p>')
  })
  test('names the pictures that it needs, and says which one is not there', () => {
    expect(productPage({}, { pictures: undefined })).toEqual({ ok: false, message: 'The pictures of the page are missing.', needs: ['file_1', 'file_2', 'file_3'] })
    expect(productPage({}, { pictures: { file_1: PICTURE, file_3: PICTURE } })).toEqual({ ok: false, message: 'There is no picture “file_2” in this case that can stand in a page.' })
  })
  test('is not written when a value is missing', () => {
    const { price: _, ...without } = product() as Record<string, Json>
    expect(filled(PRODUCT, without, { type: PRODUCT_TYPE, pictures: PHOTOS })).toEqual({ ok: false, message: 'There is no value for {{price}} in “{{price}}”.' })
    expect(checkPlaces(template(PRODUCT).places, PRODUCT_TYPE)).toEqual([])
    expect(freeNames(template(PRODUCT).places, object({}))).toEqual(['words'])
  })
  test('is a whole page, also when the template is a part of one', () => {
    const html = textOf(filled('<p>{{a}}</p>', { a: 'x' }))
    expect(html).toStartWith('<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; form-action \'none\'; base-uri \'none\'">')
    expect(html).toContain('<title>A file</title>')
    expect(html).toContain('max-width:46rem')
    expect(textOf(filled('<p>{{a}}</p>', { a: 'x' }, { language: 'de-CH' }))).toContain('<html lang="de-CH">')
    // the language of its words is that of the template, and the numbers have that of the step
    expect(textOf(filled('<html lang="fr" dir="ltr"><body class="x"><p>{{a}}</p></body></html>', { a: 'x' }, { language: 'de' }))).toContain('<html lang="fr" dir="ltr">')
  })
  test('the look of a template stays, and only what is needed on paper stands before it', () => {
    const html = textOf(productPage())
    expect(html).toContain('<style>.price { font-weight: bold } @media print { .price { color: black } }</style>')
    expect(html).not.toContain('max-width:46rem')
    expect(html).toContain('thead{display:table-header-group}')
  })
  test('a value with several lines keeps them, and one that runs from right to left takes nothing along', () => {
    expect(bodyOf(filled('<p>{{a}}</p><pre>{{a}}</pre><p title="{{a}}">x</p>', { a: 'one\ntwo' }))).toBe('<p>one<br>two</p><pre>one\ntwo</pre><p title="one two">x</p>')
    expect(bodyOf(filled('<p>Name: {{a}}!</p>', { a: 'שלום' }))).toBe('<p>Name: <bdi>שלום</bdi>!</p>')
  })
  test('counts the entries of a list, and an entry finds what stands around it', () => {
    expect(bodyOf(filled('<ol>{{#list}}<li>{{@number}}. {{name}} for {{who}}</li>{{/list}}</ol>', { who: 'Ann', list: [{ name: 'A' }, { name: 'B' }] }))).toBe('<ol><li>1. A for Ann</li><li>2. B for Ann</li></ol>')
  })
})

describe('where the marks of a part can stand', () => {
  const type = object({ list: list(object({ a: TEXT, b: TEXT })), note: TEXT })
  const data = { list: [{ a: '1', b: '2' }, { a: '3', b: '4' }], note: 'n' }
  const written = (text: string) => bodyOf(filled(text, data, { type }))
  test.each([
    ['around elements', '<div>{{#list}}<p>{{a}}</p>{{/list}}</div>', '<div><p>1</p><p>3</p></div>'],
    ['in the words of one element', '<p>{{#list}}{{a}}, {{/list}}</p>', '<p>1, 3, </p>'],
    ['in two cells of a row', '<table><tbody><tr><td>{{#list}}{{a}}</td><td>{{b}}{{/list}}</td></tr></tbody></table>', '<table><tbody><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></tbody></table>'],
    ['in rows of their own, which go', '<table><tbody><tr><td colspan="2">{{#list}}</td></tr><tr><td>{{a}}</td><td>{{b}}</td></tr><tr><td colspan="2">{{/list}}</td></tr></tbody></table>', '<table><tbody><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></tbody></table>'],
    ['in paragraphs of their own, which go', '<p>{{#note}}</p><h2>A</h2><p>{{note}}</p><p>{{/note}}</p>', '<h2>A</h2><p>n</p>'],
    ['at the beginning of one element and the end of another', '<ul><li>{{#list}}{{a}}</li><li>{{b}}{{/list}}</li></ul>', '<ul><li>1</li><li>2</li><li>3</li><li>4</li></ul>'],
    ['one part in another one, with their marks beside each other', '<p>{{#note}}{{#list}}</p><p>{{a}}{{note}}</p><p>{{/list}}{{/note}}</p>', '<p>1n</p><p>3n</p>'],
    ['in an attribute', '<p class="{{#note}}has-note{{/note}}">x</p>', '<p class="has-note">x</p>'],
    ['a part with nothing in it', '<p>{{#note}}{{/note}}x</p>', '<p>x</p>'],
    ['around everything', '{{#list}}<p>{{a}}</p>{{/list}}', '<p>1</p><p>3</p>'],
  ])('%s', (_, text, expected) => {
    expect(problemsOf(text)).toEqual([])
    expect(written(text)).toBe(expected)
  })
  test('what crosses, has no end or stands in the middle is said, and nothing is written', () => {
    expect(problemsOf('<p>a {{#list}} b</p><p>c {{/list}}</p>')).toEqual(['a {{#list}} b: {{#list}} stands in the middle of an element, and {{/list}} in another one. Put both of them into the same element, or each into a line of its own.'])
    expect(problemsOf('<p>{{#list}}{{a}}</p>')).toEqual(['{{#list}}{{a}}: {{#list}} has no end. Write {{/list}} behind the part.'])
    expect(problemsOf('<p>{{a b}} {{ x</p>')).toEqual(['{{a b}} {{ x: {{a b}} is no place. A name has no spaces, only letters a to z, digits and underscores.', '{{a b}} {{ x: This place begins with {{ and does not end in the same line. Write }} behind its name.'])
    expect(filled('<p>{{#list}}{{a}}</p>', data).ok).toBe(false)
  })
  test('no value stands in a style or a script', () => {
    expect(problemsOf('<style>p{color:{{a}}}</style><p>{{a}}</p>')).toEqual(['the style of the page: A value cannot stand in a style. Write a class for each look, and put marks such as {{#sale}} … {{/sale}} around the element that has it.'])
    expect(problemsOf('<p style="color:{{a}}">x</p>')[0]).toStartWith('style="color:{{a}}": A value cannot stand in a style.')
    expect(template('<script>var a = "{{a}}"</script>').fill({ a: 'x' }, object({ a: TEXT }), { ...WRITING, html: { scripts: true } })).toEqual({ ok: false, message: 'The template has a mistake in “a script”: A value cannot stand in a script: it could change what the script does. Put it into an attribute such as data-price="{{price}}", and let the script read it there.' })
  })
  test('a file that is no UTF-8 is said', () => {
    expect(readTemplate('html', new Uint8Array([0x3c, 0x70, 0xe4, 0xff])).problems).toEqual([{ where: '', message: 'The letters of this file are no UTF-8. Save it with the encoding UTF-8.' }])
  })
})

describe('what a text of a model gets', () => {
  const type = withTexts(object({}), ['text'])
  const written = (text: string, words: string) => bodyOf(filled(text, { text: words }, { type }))
  test('alone, headings, lists and tables', () => {
    expect(written('<div>{{free text}}</div>', '## A\n\nb\n\n| x | y |\n| --- | --: |\n| 1 | 2 |')).toBe('<div><h2>A</h2>\n<p>b</p>\n<section class="wide" tabindex="0" aria-label="x, y">\n<table>\n<thead><tr><th scope="col">x</th><th scope="col" class="end">y</th></tr></thead>\n<tbody>\n<tr><td>1</td><td class="end">2</td></tr>\n</tbody>\n</table>\n</section></div>')
  })
  test('beside other words, its words alone', () => {
    expect(written('<p>Look: {{free text}}</p>', '# A\n\n- b\n- **c**')).toBe('<p>Look: A<br>b<br><strong>c</strong></p>')
    expect(written('<h2>{{free text}}</h2>', 'A\n\nB')).toBe('<h2>A<br>B</h2>')
    expect(written('<img src="data:image/png;base64,iVBO" alt="{{free text}}">', '**A** shoe\n\nin red')).toBe('<img src="data:image/png;base64,iVBO" alt="A shoe in red">')
  })
  test('no link and no picture: nobody follows what a model has written', () => {
    expect(written('<div>{{free text}}</div>', 'See [here](https://evil.test/a) and ![a cat](https://evil.test/x.png)')).toBe('<div><p>See here (https://evil.test/a) and [Picture: a cat]</p></div>')
  })
})

describe('what is taken out', () => {
  const FOREIGN = `<html><head><title>T</title><script src="https://cdn.example/a.js"></script><link rel="stylesheet" href="https://cdn.example/a.css"></head>
<body onload="go()">
<script>go()</script>
<iframe src="https://video.example/1"></iframe>
<form action="https://shop.example/buy"><p>Buy it</p><button>Buy</button></form>
<img src="https://cdn.example/a.png" alt="A shoe">
<a href="javascript:go()">Go</a> <a href="mailto:shop@shop.example">Write</a> <a href="/cart">Cart</a>
</body></html>`
  test('scripts, frames, forms, and what a page wants from outside, each with its line', () => {
    expect(lossesOf(FOREIGN).out.map(({ what, text, line }) => `${line} ${what}: ${text}`)).toEqual([
      '1 script: <script> https://cdn.example/a.js', '1 style: <link> https://cdn.example/a.css', '2 script: onload="go()"', '3 script: <script>', '4 frame: <iframe> https://video.example/1', '5 form: <form> https://shop.example/buy', '5 form: <button>',
      '6 picture: https://cdn.example/a.png', '7 script: javascript:go()',
    ])
    const written = filled(FOREIGN, {})
    expect(dangersIn(textOf(written))).toEqual([])
    expect(bodyOf(written)).toBe('<p>Buy it</p>Buy\nA shoe\n<a>Go</a> <a href="mailto:shop@shop.example">Write</a> <a href="/cart">Cart</a>')
    expect(written.ok && written.out?.length).toBe(9)
  })
  test('a script of the template stays when the package says so, and one from another address never', () => {
    const written = filled(FOREIGN, {}, { html: { scripts: true } })
    const html = textOf(written)
    expect(html).toContain('<body onload="go()">')
    expect(html).toContain('<script>go()</script>')
    expect(html).toContain("script-src 'unsafe-inline'")
    expect(html).not.toContain('cdn.example')
    expect(html).not.toContain('javascript:')
    expect(lossesOf(FOREIGN, { scripts: true }).out.filter(({ what }) => what === 'script').map(({ text }) => text)).toEqual(['<script> https://cdn.example/a.js', 'javascript:go()'])
  })
  test('a picture of a host that the package names keeps its address, and one of another host does not', () => {
    const html = textOf(filled(FOREIGN, {}, { html: { picturesFrom: ['cdn.example'] } }))
    expect(html).toContain('<img src="https://cdn.example/a.png" alt="A shoe">')
    expect(html).toContain('img-src data: https://cdn.example;')
    for (const address of ['http://cdn.example/a.png', 'https://cdn.example.evil.test/a.png', 'https://cdn.example@evil.test/a.png', '//cdn.example/a.png', 'https://CDN.example:444/a.png'])
      expect(tagsOf(textOf(filled('<img src="{{a}}" alt="x">', { a: address }, { html: { picturesFrom: ['cdn.example'] } }))).some(({ name }) => name === 'img')).toBe(false)
    expect(textOf(filled('<img src="https://cdn.example/{{a}}.png" alt="x">', { a: '../b?c' }, { html: { picturesFrom: ['cdn.example'] } }))).toContain('src="https://cdn.example/b%3Fc.png"')
  })
  test('a comment of the author is for whoever reads the package', () => {
    expect(bodyOf(filled('<p>a</p><!-- ask {{a}} first --><p>b</p>', {}))).toBe('<p>a</p><p>b</p>')
  })
})

describe('tricks in a value', () => {
  const PLACES = '<html><head><title>{{a}}</title></head><body class="{{a}}"><p title="{{a}}">{{a}}</p><a href="{{a}}">x</a><a href="https://shop.example/{{a}}?q={{a}}">y</a><a href="https://{{a}}/">z</a><img src="{{a}}" alt="{{a}}"><svg viewBox="0 0 9 9"><title>{{a}}</title><text>{{a}}</text></svg><pre>{{a}}</pre><div>{{free b}}</div><p>And {{free b}}</p><ul>{{#c}}<li data-a="{{.}}">{{.}}</li>{{/c}}</ul></body></html>'
  const type = object({ a: TEXT, b: TEXT, c: list(TEXT) })
  const shapeOf = (html: string): string => tagsOf(html).map(({ name, attributes }) => `${name}(${Object.keys(attributes).filter((key) => key !== 'href' && key !== 'dir').join()})`).filter((name) => !/^(?:br|bdi|img|p|em|strong|code|ul|li|pre|h\d|blockquote|div|table|thead|tbody|tr|th|td)\(/.test(name)).join(' ')
  const plain = shapeOf(textOf(filled(PLACES, { a: 'x', b: 'x', c: ['x'] }, { type, pictures: { x: PICTURE } })))
  test('there are at least sixty', () => expect(new Set(TRICKS).size).toBeGreaterThanOrEqual(60))
  test.each(TRICKS.map((trick) => [trick]))('%j', (trick) => {
    const written = filled(PLACES, { a: trick, b: trick, c: [trick, trick] }, { type, pictures: { [trick.trim()]: PICTURE } })
    const html = textOf(written)
    expect(dangersIn(html)).toEqual([])
    expect(shapeOf(html)).toBe(plain)
    // also as a page from Markdown, as a list and in blocks
    const content = readContent('# {{a}}\n\n{{a}} and [link]({{a}}) ![{{a}}]({{a}})\n\n| {{a}} | b |\n| --- | --- |\n{{#c}}\n| {{.}} | {{a}} |\n{{/c}}\n\n{{free b}}').fill({ a: trick, b: trick, c: [trick] }, type, WRITING)
    if (!content.ok) throw new Error(content.message)
    const page = writeText('html', content.markdown, { ...WRITING, pictures: { [trick]: PICTURE } }, { name: trick, isOurs: true })
    if (page.ok) expect(dangersIn(textOf(page))).toEqual([])
    expect(dangersIn(textOf(writeText('html', trick, WRITING, { name: trick })))).toEqual([])
    expect(dangersIn(textOf(writeRows('html', { name: trick, rows: [{ a: trick }], fields: [{ field: 'a', heading: trick, type: TEXT }] }, WRITING)))).toEqual([])
  })
})

describe('a page from a text, from blocks and from a list', () => {
  test('Markdown of the package has links, and pictures of the case', () => {
    const page = writeText('html', '# Trail shoe\n\nLook at [the **shop**](https://shop.example/a?b=1&c=2) or [write](mailto:a@shop.example).\n\n![The front](file\\_1)\n\n> Quoted\n\n1. one\n2. two\n   - inner\n\n   more of two\n3. three\n\n```\n<code>\n```\n\n---', { ...WRITING, pictures: PHOTOS }, { name: 'Shoe', isOurs: true })
    const html = textOf(page)
    expect(html).toContain('<title>Shoe</title>')
    expect(html).toContain('<p>Look at <a href="https://shop.example/a?b=1&amp;c=2">the <strong>shop</strong></a> or <a href="mailto:a@shop.example">write</a>.</p>')
    expect(html).toContain(`<p><img src="${PICTURE}" alt="The front"></p>`)
    expect(html).toContain('<blockquote>\n<p>Quoted</p>\n</blockquote>')
    expect(html).toContain('<ol>\n<li>one</li>\n<li>two\n<ul>\n<li>inner</li></ul>\n<p>more of two</p></li>\n<li>three</li></ol>')
    expect(html).toContain('<pre><code>&lt;code&gt;</code></pre>\n<hr>')
  })
  test('Markdown of a model has neither', () => {
    const html = textOf(writeText('html', '# A\n\n[x](https://evil.test) ![y](file_1)', WRITING, { name: 'A' }))
    expect(tagsOf(html).filter(({ name }) => name === 'a' || name === 'img')).toEqual([])
  })
  test('blocks become the text that somebody could have written', () => {
    const type = object({ name: TEXT, price: { kind: 'money', currency: 'EUR' }, photo: { kind: 'text', isFile: true }, lines: list(object({ part: TEXT, amount: { kind: 'money', currency: 'EUR' } }, ['amount'])) })
    const { text, blockWith } = textOfBlocks([
      { heading: '{{name}} | new' }, { text: 'Light.\n\nFirm.\n' }, { heading: 'Price' }, { figures: [{ label: 'Price', value: '{{price}} EUR' }, { label: 'A | B', value: 'x' }] },
      { table: 'lines', columns: [{ field: 'part', heading: 'Part' }, { field: 'amount' }] }, { picture: 'photo', alt: '{{name}} [front]' },
    ], type)
    expect(text).toBe('# {{name}} | new\n\nLight.\n\nFirm.\n\n## Price\n\n| Price | A \\| B |\n| --- | --- |\n| {{price}} EUR | x |\n\n| Part | amount |\n| --- | --: |\n{{#lines}}\n| {{part}} | {{#amount}}{{amount}}{{/amount}} |\n{{/lines}}\n\n![{{name}} \\[front\\]]({{photo}})\n')
    expect(['# {{name}} | new', 'Firm.', '## Price', '| {{price}} EUR | x |', '…{{part}} |…', '![{{name}} \\[front\\]]({{photo}})', 'nowhere'].map(blockWith)).toEqual([0, 1, 2, 3, 4, 5, null])
    const content = readContent(text)
    expect(content.problems).toEqual([])
    expect(checkPlaces(content.places, type, { onlyFiles: true })).toEqual([])
    const address: ExprType = { kind: 'object', fields: { ...(type as Extract<ExprType, { kind: 'object' }>).fields, photo: { type: TEXT } } }
    expect(checkPlaces(content.places, address)).toEqual([])
    expect(checkPlaces(content.places, address, { onlyFiles: true }).map(({ message }) => message)).toEqual(['{{photo}} is a picture, and this is a text. Give it a file of the case: a field with "format: file". An address needs the name of its server in "html", under "pictures_from".'])
    const filledText = content.fill({ name: 'Shoe', price: '89.90', photo: 'file_1', lines: [{ part: 'Sole', amount: '10.00' }, { part: 'Lace' }] }, type, WRITING)
    const html = textOf(writeText('html', filledText.ok ? filledText.markdown : '', { ...WRITING, pictures: PHOTOS }, { name: 'Shoe', isOurs: true }))
    expect(html).toContain('<h1>Shoe | new</h1>')
    expect(html).toContain('<tr><td>89.90 EUR</td><td>x</td></tr>')
    expect(html).toContain('<tr><td>Sole</td><td class="end">10.00</td></tr>\n<tr><td>Lace</td><td class="end"></td></tr>')
    expect(html).toContain('alt="Shoe [front]"')
  })
  test('a list is a table with the names of its columns', () => {
    const html = textOf(writeRows('html', { name: 'Turnover <2027>', rows: [{ a: 'x & y', b: '1234.50' }, { a: 'שלום' }], fields: [{ field: 'a', heading: 'Name', type: TEXT }, { field: 'b', heading: 'Amount', type: { kind: 'money', currency: null } }] }, { ...WRITING, language: 'de' }))
    expect(html).toContain('<html lang="de">')
    expect(html).toContain('<h1>Turnover &lt;2027&gt;</h1>')
    expect(html).toContain('<th scope="col">Name</th><th scope="col" class="end">Amount</th>')
    expect(html).toContain('<tr><td>x &amp; y</td><td class="end">1.234,50</td></tr>\n<tr><td><bdi>שלום</bdi></td><td class="end"></td></tr>')
    expect(textOf(writeRows('html', { name: 'None', rows: [], fields: [] }, WRITING))).toContain('<h1>None</h1>')
  })
})

describe('a checker for HTML and for accessibility finds nothing', () => {
  const starter = starterTemplate({ kind: 'html', title: 'Product & more', data: PRODUCT_TYPE, free: ['story'] })
  const starterText = textOf(starter)
  test.each([
    ['the product page', () => productPage()],
    ['the page of a text', () => writeText('html', '# A\n\n## B\n\n- a\n- b\n  - c\n\n1. x\n\n| a | b |\n| --- | --- |\n| 1 | |\n\n[link](https://shop.example) ![A shoe](file_1)\n\n> q\n\n```\nx\n```', { ...WRITING, pictures: PHOTOS }, { name: 'A', isOurs: true })],
    ['the page of a list', () => writeRows('html', { name: 'L', rows: [{ a: '1' }], fields: [{ field: 'a', heading: 'A', type: TEXT }] }, WRITING)],
    ['the template to begin with', () => template(starterText).fill({ ...(product() as Record<string, Json>), story: 'Once' }, withTexts(PRODUCT_TYPE, ['story']), WRITING)],
  ])('%s', async (_, write) => expect(await findingsOf(textOf(write()))).toEqual([]))
  test('and it would find something', async () => expect((await findingsOf('<!DOCTYPE html><html lang="en"><head><title>x</title></head><body><img src="a.png"><p><div>x</div></p></body></html>')).length).toBeGreaterThan(0))
  test('the template to begin with has a place for each value', () => {
    expect(template(starterText).problems).toEqual([])
    expect(checkPlaces(template(starterText).places, withTexts(PRODUCT_TYPE, ['story']))).toEqual([])
    expect(starterText).toContain('<tr><th scope="row">{{#note}}Note</th><td>{{note}}{{/note}}</td></tr>')
  })
})

test('a page with 20,000 rows and a picture of 10 MB is written in a few seconds', () => {
  const rows = Array.from({ length: 20_000 }, (_, at) => ({ a: `Part ${at} <b>`, b: '1234.50' }))
  const began = performance.now()
  const html = textOf(filled('<img src="{{photo}}" alt="x"><table><tbody><tr><td>{{#rows}}{{a}}</td><td>{{b}}{{/rows}}</td></tr></tbody></table>', { rows, photo: 'big' }, { pictures: { big: `data:image/png;base64,${'A'.repeat(14_000_000)}` } }))
  expect(html.match(/<tr>/g)?.length).toBe(20_000)
  expect(performance.now() - began).toBeLessThan(5_000)
})
