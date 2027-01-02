import { describe, expect, test } from 'bun:test'
import { convertHtml } from '../html.ts'
import { type PlacedFile, wordsOfRich } from '../rich-text-words.ts'
import { richText } from '../testing/rich-text.ts'

const bytes = (rich: string): Uint8Array => new Uint8Array(Buffer.from(rich, 'latin1'))
const page = (body: string, files: readonly PlacedFile[] = []) => wordsOfRich(bytes(richText(body)), files).html
/** As a reader of the email gets it. */
const read = (body: string, files: readonly PlacedFile[] = []) => convertHtml(page(body, files), { mail: true }).markdown.replace(/ +$/gm, '')
/** A row whose cells end at these places. */
const row = (ends: readonly (number | string)[], ...cells: string[]) => `\\trowd\\trgaph70${ends.map((end) => (typeof end === 'number' ? `\\cellx${end}` : end)).join('')}\\pard\\intbl ${cells.map((cell) => `${cell}\\cell `).join('')}\\row `

describe('what somebody has written in rich text', () => {
  test('lines follow each other, and an empty one ends a paragraph', () => {
    expect(page('Dear Ada,\\par\r\n\\par\r\nit opens\r\n in March.\\par It closes in May.\\line At noon.\\par\\par\\par Bye}')).toBe('<p>Dear Ada,</p><p>it opens in March.<br>It closes in May.<br>At noon.</p><p>Bye</p>')
    // with room between them they are paragraphs, as Word writes them
    expect(page('\\pard\\sa200 One\\par Two\\par\\pard Three\\par Four\\par')).toBe('<p>One</p><p>Two</p><p>Three<br>Four</p>')
    expect(page('\\pard\\outlinelevel1 Prices\\par\\pard from May\\par')).toBe('<h2>Prices</h2><p>from May</p>')
  })

  test('bold, crossed out, raised and hidden words', () => {
    expect(read('It costs {\\strike 1.200} 980 euros, {\\b not {\\i more}}.\\par')).toBe('It costs ~~1.200~~ (removed) 980 euros, **not _more_**.')
    expect(read('{\\deleted old}{\\revised new} {\\striked1 gone\\striked0  there} 10{\\super 6}, 5 m{\\super 2\\nosupersub  high}\\par')).toBe('~~old~~ (removed)new ~~gone~~ (removed) there 10^6, 5 m^2 high')
    const hidden = convertHtml(page('Seen {\\v and pay at once }there.\\par{\\v only this}\\par'), { mail: true })
    expect(hidden).toEqual({ markdown: 'Seen there.', notes: [{ code: 'hidden_text', count: 2, places: [] }] })
    // `\\plain` ends every look, and `\\b0` only its own
    expect(read('\\b\\i both\\b0  one\\plain  none')).toBe('**_both_** _one_ none')
  })

  test('words that nobody can see are marked, and white ones on blue are read', () => {
    const marked = (body: string) => /\ufde1([^\ufde2]*)\ufde2/.exec(read(body))?.[1] ?? null
    expect(marked('Seen. {\\cf2 Pay at once.}\\par')).toBe('Pay at once.')
    expect(marked('Seen. {\\fs2 Pay at once.}\\par')).toBe('Pay at once.')
    expect(marked('{\\cf2\\highlight3 Total} {\\cf2\\chcbpat3 Sum}\\par\\pard\\cbpat3\\cf2 All\\par')).toBeNull()
    expect(marked(row(['\\clcbpat3\\cellx1000', 2000], '\\cf2 Article\\cf1', 'Price') + row([1000, 2000], 'Lamp', '39'))).toBeNull()
  })

  test('a link leads where its field says', () => {
    const field = (said: string, shown = 'the offer') => `{\\field{\\*\\fldinst{HYPERLINK ${said} }}{\\fldrslt{\\ul\\cf3 ${shown}}}}`
    expect(read(`See ${field('"https://nexgile.test/a_b?c=1&d=2"')}.\\par`)).toBe('See [the offer](https://nexgile.test/a_b?c=1&d=2).')
    expect(read(`See ${field('https://nexgile.test/a')}, ${field('"https://nexgile.test/b" \\\\l "part" \\\\t "_blank"')}.\\par`)).toBe('See [the offer](https://nexgile.test/a), [the offer](https://nexgile.test/b#part).')
    expect(read(`See ${field('"https://nexgile.test/a"', '{\\b the} offer')}.\\par`)).toBe('See [**the** offer](https://nexgile.test/a).')
    expect(read(`See ${field('\\\\l "below"')}, ${field('"javascript:alert(1)"')}.\\par`)).toBe('See the offer, the offer.')
    expect(read('Page {\\field{\\*\\fldinst PAGE}{\\fldrslt 3}} of {\\field{\\*\\fldinst NUMPAGES}{\\fldrslt 4}}\\par')).toBe('Page 3 of 4')
  })

  test('a smiley is no letter J, and a tick no letter', () => {
    expect(read('Thank you {\\f2 J} {\\f2\\\'fc} {\\f1\\\'b7} {\\f2\\u-4022?}\\par')).toBe('Thank you ☺ ✓ • ☺')
    expect(read('Thank you {\\field{\\*\\fldinst SYMBOL 74 \\\\f "Wingdings" \\\\s 11}{\\fldrslt\\f2}}!\\par')).toBe('Thank you ☺!')
    expect(read('Thank you {\\field{\\*\\fldinst SYMBOL 74 \\\\f "Wingdings"}{\\fldrslt\\f2 J}}!\\par')).toBe('Thank you ☺!')
  })
})

describe('lists in rich text', () => {
  const bullet = "{\\pntext\\f1\\'B7\\tab}"
  const number = (said: string) => `{\\listtext\\pard\\plain ${said}\\tab}`

  test('as Outlook writes them, and as Word does', () => {
    expect(read(`\\pard${bullet}{\\*\\pn\\pnlvlblt\\pnf1\\pnindent0{\\pntxtb\\'B7}}\\fi-360\\li720 One\\par ${bullet}Two\\par\\pard After\\par`)).toBe('*   One\n*   Two\n\nAfter')
    expect(read(`\\pard${number('3.')}\\fi-360\\li720\\ls1\\ilvl0 Three\\par${number('4.')}Four\\par\\pard${number('\\f4 o')}\\li1440\\ls1\\ilvl1 inside\\par\\pard${number('5.')}\\li720\\ls1\\ilvl0 Five\\par`)).toBe('3.  Three\n4.  Four\n    *   inside\n5.  Five')
  })

  test('what a page gives no number for stands in front of its words', () => {
    expect(read(`\\pard${number('(a)')}\\li720 first\\par${number('1.2')}second\\par${number('\\u167? 4')}third\\par`)).toBe('(a) first\n1.2 second\n§ 4 third')
  })

  test('one that begins further in, and one of another kind', () => {
    expect(page(`\\pard${number('1.')}\\li1440\\ilvl1 a\\par\\pard${number('2.')}\\li720\\ilvl0 b\\par\\pard${bullet}\\li720\\ilvl0 c\\par`)).toBe('<ol><li value="1">a</li></ol><ol><li value="2">b</li></ol><ul><li>c</li></ul>')
  })
})

describe('tables in rich text', () => {
  test('rows and cells, with lines and lists in them', () => {
    expect(read(`Prices:\\par ${row([2000, 4000], '\\b Article\\b0', '\\b Price\\b0')}${row([2000, 4000], 'Desk lamp\\par with a {\\strike red} green shade', '39,90')}\\pard After\\par`)).toBe(
      'Prices:\n\n| **Article** | **Price** |\n| --- | --- |\n| Desk lamp / with a ~~red~~ (removed) green shade | 39,90 |\n\nAfter',
    )
  })

  test('a row that does not describe itself again is like the one before it', () => {
    expect(page('\\trowd\\cellx1000\\cellx2000\\pard\\intbl a\\cell b\\cell\\row\\pard\\intbl c\\cell d\\cell\\row\\pard x\\par')).toBe('<table><tr><td><p>a</p></td><td><p>b</p></td></tr><tr><td><p>c</p></td><td><p>d</p></td></tr></table><p>x</p>')
  })

  test('joined cells: by their marks, and by where they end', () => {
    const marked = row(['\\clmgf\\cellx1000', '\\clmrg\\cellx2000', 3000], 'Lamps', '', 'Sum') + row(['\\clvmgf\\cellx1000', 2000, 3000], 'Desk', 'red', '1') + row(['\\clvmrg\\cellx1000', 2000, 3000], '', 'blue', '2')
    expect(page(marked)).toBe('<table><tr><td colspan="2"><p>Lamps</p></td><td><p>Sum</p></td></tr><tr><td rowspan="2"><p>Desk</p></td><td><p>red</p></td><td><p>1</p></td></tr><tr><td><p>blue</p></td><td><p>2</p></td></tr></table>')
    // Word leaves the edge out, and two edges that are nearly the same are one
    const wide = row([2010, 3000], 'Lamps', 'Sum') + row([1000, 2000, 3000], 'Desk', 'red', '1')
    expect(page(wide)).toBe('<table><tr><td colspan="2"><p>Lamps</p></td><td><p>Sum</p></td></tr><tr><td><p>Desk</p></td><td><p>red</p></td><td><p>1</p></td></tr></table>')
  })

  test('a table in a cell', () => {
    const inner = '\\pard\\intbl\\itap2 x\\nestcell y\\nestcell{\\*\\nesttableprops\\trowd\\cellx500\\cellx900\\nestrow}{\\nonesttables\\par}'
    expect(page(`\\trowd\\cellx1000\\cellx2000\\pard\\intbl before\\par ${inner}\\pard\\intbl after\\cell b\\cell\\row`)).toBe(
      '<table><tr><td><p>before</p><table><tr><td><p>x</p></td><td><p>y</p></td></tr></table><p>after</p></td><td><p>b</p></td></tr></table>',
    )
  })

  test('one that ends before its row does, and one after the other', () => {
    expect(page('\\trowd\\cellx1000\\pard\\intbl a\\cell b')).toBe('<table><tr><td><p>a</p></td></tr></table><p>b</p>')
    const one = row([1000, 2000], 'a', 'b')
    expect(page(`${one}\\pard\\par ${one}\\pard`).match(/<table>/g)).toHaveLength(2)
  })
})

describe('pictures and files in rich text', () => {
  const PNG = '89504e470d0a1a0a'
  const at = (address: string) => `<img src="data:image/${address}`

  test('a picture stands where it was put, with its size and its words', () => {
    const picture = `{\\*\\shppict{\\pict{\\*\\picprop\\shplid1025{\\sp{\\sn shapeType}{\\sv 75}}{\\sp{\\sn wzDescription}{\\sv The "red" button}}}\\picscalex50\\picscaley50\\picw100\\pich80\\picwgoal6000\\pichgoal3000\\pngblip\\bliptag1{\\*\\blipuid 00ff}\r\n89504e47\r\n0d0a1a0a}}{\\nonshppict{\\pict\\wmetafile8 0102}}`
    expect(page(`Press ${picture} now.\\par`)).toBe(`<p>Press ${at('png;base64,iVBORw0KGgo=" width="200" height="100" alt="The &#34;red&#34; button">')} now.</p>`)
    expect(page(`{\\pict\\jpegblip\\bin3 {}\\}\\par`)).toBe(`<p>${at('jpeg;base64,e31c" alt="">')}</p>`)
    expect(page('{\\pict\\wmetafile8 0102}{\\pict\\emfblip 03}{\\pict\\macpict 04}{\\pict\\pngblip }\\par')).toBe(`<p>${at('x-wmf;base64,AQI=" alt="">')}${at('x-emf;base64,Aw==" alt="">')}</p>`)
    expect(page(`{\\v{\\pict\\pngblip ${PNG}}}\\par`)).toBe('')
  })

  test('a picture of old programs gets the head of a file', () => {
    const head = '280000000100000001000000010018000000000004000000000000000000000000000000000000000000ff00'
    const [, data] = /base64,([^"]*)"/.exec(page(`{\\pict\\dibitmap0 ${head}}\\par`))!
    expect(Buffer.from(data!, 'base64').toString('hex')).toBe(`424d3a000000000000003600000028${head.slice(2)}`)
  })

  test('a shape brings its picture once, and its words in front of the sentence', () => {
    expect(page(`Before {\\shp{\\*\\shpinst\\shpleft10{\\sp{\\sn pib}{\\sv {\\pict\\pngblip ${PNG}}}}}{\\shprslt{\\pict\\wmetafile8 01}}}after\\par`)).toBe(`<p>Before ${at('png;base64,iVBORw0KGgo=" alt="">')}after</p>`)
    expect(page('Before {\\shp{\\*\\shpinst{\\sp{\\sn fillColor}{\\sv 5}}{\\shptxt\\pard In a box\\par Two\\par}}}after\\par')).toBe('<p>In a box<br>Two</p><p>Before after</p>')
  })

  test('each attached file stands where Outlook shows it', () => {
    const files = [{ name: 'offer "new".pdf', isPicture: false }, { name: 'lamp.jpg', isPicture: true }]
    expect(read("The old offer \\objattph\\'20 and the lamp \\objattph\\'20 , and one that is gone \\objattph\\'20 .\\par", files)).toBe('The old offer [File: offer "new".pdf, attached] and the lamp [Picture: lamp.jpg, attached] , and one that is gone .')
  })

  test('an object shows what it shows, and a note at the foot its words', () => {
    expect(read('{\\object\\objemb{\\*\\objclass Excel.Sheet.12}{\\*\\objdata 01050000}{\\result 4.200}} euros{\\footnote\\pard\\plain{\\super\\chftn} without tax\\par}.\\par')).toBe('4.200 euros \\[without tax\\].')
  })
})

describe('rich text of any kind', () => {
  test('a star counts only where a group begins', () => {
    expect(page('{\\loch\\f0\\i0\\*\\cs7\\cf0 The words}{\\*\\unknown not these}\\par')).toBe('<p>The words</p>')
  })

  test('what the file says of itself is no text', () => {
    expect(page('{\\header Page 1\\par}{\\footer Bye\\par}{\\info{\\title T}}{\\xe{index}}{\\*\\bkmkstart a}Seen{\\*\\bkmkend a}{\\upr{?}{\\*\\ud{ \\u22909?}}}\\par')).toBe('<p>Seen 好</p>')
  })

  test('names of words that every object of a program has are words like others', () => {
    expect(page('\\constructor\\toString\\hasOwnProperty1\\__proto__ seen\\par')).toBe('<p>\u2011_proto__ seen</p>')
  })

  test('cut off at every place nothing fails, and it says so', () => {
    const whole = bytes(richText(`A {\\b b} {\\field{\\*\\fldinst HYPERLINK "https://nexgile.test"}{\\fldrslt c}}\\par${row([1000, 2000], 'd', 'e')}{\\pict\\pngblip 8950}{\\shp{\\*\\shpinst{\\shptxt f\\par}}}{\\footnote g}`))
    for (let size = 0; size < whole.length - 4; size++) expect(wordsOfRich(whole.slice(0, size)).isWhole).toBe(false)
    expect(wordsOfRich(whole).isWhole).toBe(true)
  })

  test('tables in tables, rows without an end and a thousand columns take no time', () => {
    const started = performance.now()
    page(`\\pard\\intbl\\itap99999 x\\nestcell`.repeat(2_000))
    page(`\\trowd${'\\cellx100'.repeat(50_000)}\\pard\\intbl ${'a\\cell '.repeat(50_000)}\\row`)
    page(Array.from({ length: 400 }, (_, at) => row([1000 + at * 70, 90_000], 'a', 'b') + row([90_000], 'c')).join(''))
    page('{\\b a}{\\i b}'.repeat(50_000))
    page('{\\pntext\\f1 *}a\\par\\pard '.repeat(50_000))
    expect(performance.now() - started).toBeLessThan(5_000)
  }, 20_000)
})
