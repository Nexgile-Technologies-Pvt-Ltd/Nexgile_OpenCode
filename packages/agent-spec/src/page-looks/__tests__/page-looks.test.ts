/** Checked by hand against a browser, with thousands of random pages: what these rules hide here is hidden there. */
import { describe, expect, test } from 'bun:test'
import { canBeSigns, isAnswer, isSeen, isSignFont, isWrittenOut, lookOf, mayHoldSigns, ownOf, PLAIN, Sheet, signsIn, styleOf, type Tag } from '../index.ts'

interface Made extends Tag { last: Made | null }
/** "div.a.b#x[data-k=one]" below `around`, behind what stands there already. */
function put(around: Made | null, said: string): Made {
  const before = around?.last ?? null
  const attributes = new Map([...said.matchAll(/\[([\w-]+)=([^\]]*)\]/g)].map(([, name, value]) => [name!, value!]))
  const plain = said.replace(/\[.*$/, '')
  const made: Made = {
    name: /^\w+/.exec(plain)![0], classes: [...plain.matchAll(/\.([\w-]+)/g)].map(([, name]) => name!), id: /#([\w-]+)/.exec(plain)?.[1],
    attribute: (name) => attributes.get(name), around, before, place: (before?.place ?? 0) + 1, last: null,
  }
  if (around) around.last = made
  return made
}
/** html > body > div.a#x[data-k=one two] > (p, p.b, span.b[lang=en-US]) */
function page() {
  const html = put(null, 'html')
  put(html, 'head')
  const body = put(html, 'body')
  const div = put(body, 'div.a#x[data-k=one two]')
  return { html, body, div, first: put(div, 'p'), second: put(div, 'p.b'), third: put(div, 'span.b.C[lang=en-US][href=https://a.test]') }
}
type Name = keyof ReturnType<typeof page>
/** The elements of that page that the sheet hides by a rule of their own. */
function hides(css: string): Name[] {
  const sheet = new Sheet()
  sheet.read(css)
  return Object.entries(page()).filter(([, tag]) => sheet.styleFor(tag, new Map()).get('display')?.value === 'none').map(([name]) => name as Name)
}
const hidden = (selector: string): string => hides(`${selector}{display:none}`).join(' ')

describe('which elements a rule is for', () => {
  const ALL = 'html body div first second third'
  const CASES: ReadonlyArray<readonly [string, string]> = [
    ['p', 'first second'], ['P', 'first second'], ['*', ALL], ['.b', 'second third'], ['p.b', 'second'], ['.b.C', 'third'], ['.c', ''], ['#x', 'div'], ['div#x.a', 'div'], ['p,span', 'first second third'],
    // where it stands
    ['.a .b', 'second third'], ['.a > p', 'first second'], ['body > p', ''], ['html p', 'first second'], ['.a>.b', 'second third'], ['p + .b', 'second third'], ['p:first-child + p', 'second'], ['p ~ span', 'third'], ['span ~ p', ''],
    ['body>div p~span', 'third'], ['div div', ''], ['* > * > p', 'first second'],
    // what it says about itself
    ['[lang]', 'third'], ['[lang=en-US]', 'third'], ['[lang="en-us"]', ''], ['[lang="en-us" i]', 'third'], ['[lang|=en]', 'third'], ['[lang|="e"]', ''], ['[data-k~=two]', 'div'], ['[data-k~="one two"]', ''], ['[data-k^=one]', 'div'], ["[href$='.test']", 'third'],
    ['[data-k*="e t"]', 'div'], ['[data-k*=""]', ''], ['[DATA-K]', 'div'], ['[ lang = en-US ]', 'third'],
    // the place among those beside it
    [':root', 'html'], ['p:first-child', 'first'], ['.a :nth-child(2)', 'second'], ['.a :nth-child(odd)', 'first third'], ['.a :nth-child( 2n + 2 )', 'second'], ['.a :nth-child(-n+2)', 'first second'], ['.a :nth-child(n+3)', 'third'],
    ['.a :nth-of-type(1)', 'first third'], ['.a p:nth-of-type(2)', 'second'], ['.a :first-of-type', 'first third'], ['.a :NTH-CHILD(EVEN)', 'second'],
    // one of several, and none of them
    ['.a :not(.b)', 'first'], ['.a :not(p, .C)', ''], ['.a :is(span, :first-child)', 'first third'], [':where(.a) > p', 'first second'], ['p:not(.a p)', ''],
    // a person who only looks at it does none of this
    ['p:hover', ''], ['a:visited, p:focus', ''], ['p::before', ''], ['p:before', ''], ['.b:hover, .C', 'third'],
    // escapes
    ['.\\62', 'second third'], ['.\\000062 .x, #\\78', 'div'],
    // what is not to be read hides nothing
    ['p:', ''], ['', ''], ['p[', ''], ['> p', ''], ['p >', ''], ['p > > span', ''], ['p:not(', ''], ['..b', ''], ['p:nth-child(x)', ''], ['a|p', ''],
  ]
  for (const [selector, expected] of CASES) test(`${selector || 'none'} is for ${expected || 'nothing'}`, () => expect(hidden(selector)).toBe(expected))
})

describe('which of several rules counts', () => {
  const display = (css: string, own = ''): string | undefined => {
    const sheet = new Sheet()
    sheet.read(css)
    return sheet.styleFor(page().second, styleOf(own)).get('display')?.value
  }
  test('the last one, the one that says more, the element itself, and above all of them what is important', () => {
    expect(display('p{display:none} p{display:block}')).toBe('block')
    expect(display('.b{display:none} p{display:block}')).toBe('none')
    expect(display('#x p{display:none} .a p.b{display:block}')).toBe('none')
    expect(display(':where(#x) p{display:none} p{display:block}')).toBe('block')
    expect(display(':is(#x, i) p{display:none} .a .b{display:block}')).toBe('none')
    expect(display('#x .b{display:none}', 'display:block')).toBe('block')
    expect(display('p{display:none !important} #x .b{display:block}', 'display:block')).toBe('none')
    expect(display('p{display:none !important}', 'display:block !important')).toBe('block')
  })
})

describe('a window on a screen', () => {
  const YES = ['screen', 'all', 'only screen', 'screen and (min-width: 600px)', '(max-width: 2000px)', 'print, screen', 'SCREEN', 'not print', '(min-width: 20em)', 'screen and (min-width:400px) and (max-width:1200px)', '(width >= 600px)', '(400px <= width)', '(orientation: landscape)']
  const NO = ['print', 'screen and (max-width: 600px)', 'only screen and (max-width:480px)', '(min-width: 1400px)', 'not screen', 'not all', 'print and (min-width: 1px)', '(prefers-color-scheme: dark)', '(width < 600px)', '(600px > width)', 'speech', '(max-width: 40em)', '(what: ever)']
  for (const said of YES) test(`@media ${said} counts`, () => expect(hides(`@media ${said}{p{display:none}}`)).toEqual(['first', 'second']))
  for (const said of NO) test(`@media ${said} does not`, () => expect(hides(`@media ${said}{p{display:none}} span{display:none}`)).toEqual(['third']))
  test('a block in a block, a layer, and other blocks that hold no rules', () => {
    expect(hides('@media screen{@media (min-width:10px){p{display:none}} span{display:none}}')).toEqual(['first', 'second', 'third'])
    expect(hides('@media screen{@media print{p{display:none}}}')).toEqual([])
    expect(hides('@layer x{p{display:none}} @supports (display:grid){span{display:none}}')).toEqual(['first', 'second', 'third'])
    expect(hides('@supports not (display:grid){p{display:none}}')).toEqual([])
    expect(hides('@font-face{font-family:x;src:url(a)} @keyframes k{from{display:none}to{display:none}} p{display:none}')).toEqual(['first', 'second'])
    expect(hides('@import url("a.css"); @charset "utf-8"; p{display:none}')).toEqual(['first', 'second'])
  })
})

describe('sheets as mail programs write them', () => {
  test('marks of a comment around it, a note in it, and a rule that is never closed', () => {
    expect(hides('<!-- p{display:none} -->')).toEqual(['first', 'second'])
    expect(hides('/* a } */ p/**/.b{display:/* x */none} /* never closed')).toEqual(['second'])
    expect(hides('p{display:none')).toEqual(['first', 'second'])
    expect(hides('} p{display:none}')).toEqual([])
  })
  test('hidden in other letters', () => {
    for (const said of ['display:/**/none', 'd\\69splay:none', 'DISPLAY:NONE', 'display:n\\6f ne', ' display : none ']) expect([said, ownOf(styleOf(said)).isGone]).toEqual([said, true])
    for (const said of ['color: #fff', 'font-size: 0', 'visibility: hidden', 'display: none']) expect([said, isSeen(lookOf(PLAIN, ownOf(styleOf(said))))]).toEqual([said, false])
    expect(isSeen(lookOf(PLAIN, ownOf(styleOf('dis/**/play: none'))))).toBe(true)
  })
})

describe('nobody knows the colours', () => {
  const others = (css: string): boolean => { const sheet = new Sheet(); sheet.read(css); return sheet.hasOthers }
  test('only where a rule gives one and it is not clear to what', () => {
    expect(others('p:last-child{color:red}')).toBe(true)
    expect(others('p:has(a){background:#fff}')).toBe(true)
    expect(others('p:last-child{display:none}')).toBe(false)
    expect(others('a:hover{color:red}')).toBe(false)
    expect(others('.a .b{color:red}')).toBe(false)
  })
})

describe('fonts that hold signs in place of letters', () => {
  const inFont = (style: string): string | null | undefined => ownOf(styleOf(style)).signs
  test('the font of a style, of which the first name counts', () => {
    for (const style of ['font-family:Wingdings', "font-family: 'Wingdings'", 'font-family:"WINGDINGS",Arial', 'font:12pt Wingdings', 'font: italic bold 7.0pt/9pt "Wingdings", serif', 'font:medium Wingdings']) expect([style, inFont(style) !== null && inFont(style) !== undefined]).toEqual([style, true])
    for (const style of ['font-family:Arial', 'font-family:Arial,Wingdings', 'font:7.0pt "Times New Roman"', 'font-family:"Segoe UI Symbol"', 'font-family:"Wingdings Regular Copy"', 'font-family:constructor']) expect([style, inFont(style)]).toEqual([style, null])
    for (const style of ['color:red', 'font-size:12pt', 'font:12pt', 'font:caption', 'font-family:inherit', 'font-weight:bold']) expect([style, inFont(style)]).toEqual([style, undefined])
  })
  test('goes on to what stands inside, until another font is said', () => {
    const around = lookOf(PLAIN, ownOf(styleOf('font-family:Symbol')))
    expect(lookOf(around, ownOf(styleOf('color:red'))).signs).toBe('symbol')
    expect(lookOf(around, ownOf(styleOf('font:7.0pt "Times New Roman"'))).signs).toBeNull()
  })
  test.each([
    ['Wingdings', 'J', '☺'], ['Wingdings', 'L', '☹'], ['Wingdings', 'ü', '✓'], ['Wingdings', 'û', '✗'], ['Wingdings', '\uf04a', '☺'], ['Wingdings', '\uf0fc', '✓'], ['Wingdings', 'à', '→'], ['Wingdings', ' J ', ' ☺ '],
    ['Wingdings 2', 'P', '✓'], ['Wingdings 2', 'O', '✗'], ['Wingdings 2', '—', '●'], ['Webdings', 'a', '✓'], ['Symbol', '·', '•'], ['Symbol', 'm', 'μ'], ['Symbol', '\uf0b7', '•'], ['symbol', 'D', 'Δ'],
    // no letter of it is lost where nothing here knows the sign, and a room stays one
    ['Wingdings', '€', '€'], ['Symbol', '\u00a0', '\u00a0'], ['Wingdings', '', ''], ['Wingdings', '😀', '😀'], ['Wingdings', '\uf0f6', '\uf0f6'],
    // a sentence of somebody who took the wrong font
    ['Wingdings', 'Hello', 'Hello'], ['Symbol', 'We agree to this.', 'We agree to this.'], ['Wingdings', 'JJJJ', '☺☺☺☺'],
    // a rating, and a word of few letters
    ['Wingdings', 'lllmm', '●●●❍❍'], ['Wingdings', 'JLJLx', 'JLJLx'], ['Wingdings', '\uf06c\uf06c\uf06c\uf0a1\uf0a1\uf0fc\uf04a', '●●●○○✓☺'], ['Wingdings', 'We agree \uf04a', 'We agree ☺'],
    // as a PDF writes the names
    ['ABCDEF+Wingdings-Regular', 'ü', '✓'], ['ABCDEF+Wingdings2', 'P', '✓'], ['SymbolMT', '\uf0b1', '±'], ['Symbol,Bold', '\uf0a3', '≤'], ['ZapfDingbats', '4', '✔'], ['Marlett', 'a', '✓'],
    // a program has put another font in place of it, and nobody wrote this number by hand
    ['BAAAAA+OpenSymbol', '\uf0fc', '✓'], ['Calibri', '\uf0fe', '☑'], ['OpenSymbol', '\uf06d', 'μ'], ['OpenSymbol', '\uf0a8', '☐'], ['', '\uf0b7', '•'], ['OpenSymbol', 'ü', 'ü'],
    // fonts of web pages have their own numbers
    ['FontAwesome', '\uf00c', '✓'], ['ABCDEF+FontAwesome5Free-Solid', '\uf00d', '✗'], ['FontAwesome', '\uf0fc', '\uf0fc'], ['MaterialIcons-Regular', '\ue5ca', '✓'], ['icomoon', '\uf0fc', '✓'], ['Glyphicons', '\uf0fc', '\uf0fc'],
    // Adobe has numbers of its own for the signs that stand in Symbol twice
    ['Symbol', '\uf6da', '®'], ['ABCDEF+SymbolMT', '\uf8e9', '©'],
    ['Arial', 'J', 'J'], ['', 'J', 'J'], ['constructor', 'J', 'J'], ['Wingdings', 'constructor', 'constructor'],
  ])('%s: %j is %j', (font, letters, seen) => {
    expect(signsIn(font, letters)).toBe(seen)
  })
  test('is asked only for these', () => {
    expect(['Wingdings', 'wingdings 3', 'Symbol', '"Webdings"', 'ABCDEF+Wingdings-Regular'].map(isSignFont)).toEqual([true, true, true, true, true])
    expect(['Arial', '', 'toString', 'Symbols', 'Segoe UI Symbol'].map(isSignFont)).toEqual([false, false, false, false, false])
  })
  test('the quick look misses none of them', () => {
    for (const font of ['Wingdings', 'ABCDEF+Wingdings2', 'Webdings', 'SymbolMT', 'Marlett', 'ZapfDingbats', 'Monotype Sorts']) expect([font, mayHoldSigns(font)]).toEqual([font, true])
    for (const text of ['<w:t>\uf0fc</w:t>', '<t>&#xF0FC;</t>', '<t>&#61692;</t>', '\uf6da']) expect([text, mayHoldSigns(text)]).toEqual([text, true])
    for (const text of ['Arial', '<w:t>Tür, 5 × 3</w:t>', 'Helvetica-Bold']) expect([text, mayHoldSigns(text)]).toEqual([text, false])
  })
  test('a sign in front of a line says yes or no, or only that a line begins', () => {
    expect([...'✓✗☑☒☐👍'].map(isAnswer)).toEqual(Array.from({ length: 6 }, () => true))
    expect(['•', '▪', '➢', '→', '★', '✓✓', ''].map(isAnswer)).toEqual(Array.from({ length: 7 }, () => false))
  })
  test('a PDF can say itself what the signs are, and then "×" is no "⋅"', () => {
    expect(['≤ 3', '×', '3 × 4', 'μ', '✓', '±'].map((all) => isWrittenOut('ABCDEF+SymbolMT', all))).toEqual([true, true, true, true, true, true])
    expect(['£', 'm', 'a×', '®', '£×'].map((all) => isWrittenOut('ABCDEF+SymbolMT', all))).toEqual([false, false, false, false, false])
    expect([isWrittenOut('Wingdings', '✓'), isWrittenOut('Wingdings', 'ü'), isWrittenOut('Wingdings', '—'), isWrittenOut('Wingdings', '\uf0fc')]).toEqual([true, false, false, false])
    expect([signsIn('Symbol', '× ≤', true), signsIn('Symbol', '\uf0b4', true)]).toEqual(['× ≤', '×'])
  })
  test('a long text is not worked through for each cell that shows it', () => {
    expect(['ü', 'JJJJJJJJJJ', 'Thank you \uf04a'].map(canBeSigns)).toEqual([true, true, true])
    const long = 'x y '.repeat(2_000_000)
    const begin = performance.now()
    for (let at = 0; at < 10; at++) expect(canBeSigns(`abc${long}`)).toBe(false)
    expect(performance.now() - begin).toBeLessThan(3_000)
  })
})

test('a sheet that is made to take long ends, and the words stay', () => {
  const begin = performance.now()
  const sheet = new Sheet()
  sheet.read('div div div div x{display:none} '.repeat(4_000))
  let around = page().div
  for (let at = 0; at < 2_000; at++) around = put(around, 'div')
  for (let at = 0; at < 3_000; at++) sheet.styleFor(put(around, 'x'), new Map())
  expect(sheet.hasOthers).toBe(true)
  for (const css of [`${':not('.repeat(100_000)}a{display:none}`, '@media all{'.repeat(50_000), 'a[b='.repeat(100_000), '/*'.repeat(200_000), `a${' '.repeat(300_000)}b{display:none}`, '{'.repeat(300_000), '\\'.repeat(300_000)]) new Sheet().read(css)
  expect(performance.now() - begin).toBeLessThan(6_000)
})
