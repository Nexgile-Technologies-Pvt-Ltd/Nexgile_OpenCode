/** Words with a line through them: whoever opens the document sees that they do not hold, so each part says it for itself. */
import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../testing/random.ts'
import { convert, type Form } from '../convert.ts'
import { partsOf } from '@nexgile/agent-spec/documents'
import { withoutStruck } from '@nexgile/agent-spec/documents'
import { docxFile, heading, paragraph, pdfFile, run } from '../../testing/made-up-documents.ts'

async function parts(form: Form, content: string | Uint8Array): Promise<string[]> {
  const done = await convert(form, typeof content === 'string' ? new TextEncoder().encode(content) : content)
  if (done.kind !== 'text') throw new Error(done.why)
  return partsOf(done).map(({ text }) => text)
}
const NEW = 'Goods [struck out: within 60 days] within 14 days.'
/** A Word file whose styles say more than those of the other files. */
const styled = (body: string, styles: string) => docxFile(body, { more: { 'word/styles.xml': `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${styles}</w:styles>` } })
const style = (id: string, look: string, from = '', type = 'character') => `<w:style w:type="${type}" w:styleId="${id}">${from && `<w:basedOn w:val="${from}"/>`}<w:rPr>${look}</w:rPr></w:style>`

describe('the line through words is noticed', () => {
  test.each([
    ['an element', '<p>Goods <s>within 60 days</s> within 14 days.</p>'],
    ['a style, as Outlook writes it', '<p>Goods <span style="color:red; text-decoration:line-through">within 60 days</span> within 14 days.</p>'],
    ['a style with two lines', '<p>Goods <span style="text-decoration-line: underline line-through">within <b>60</b> days</span> within 14 days.</p>'],
    ['a class, as Google Docs writes it', '<html><head><style type="text/css">.c1{color:#000}ol{margin:0}.c0,span.c5{font-size:11pt;text-decoration:line-through}</style></head><body><p class="c1">Goods <span class="c1 c5">within 60 days</span> <span class="c1">within 14 days.</span></p></body></html>'],
  ])('in a page: %s', async (_, page) => {
    expect(await parts('html', page)).toEqual([NEW])
  })

  test('and not where a page has none', async () => {
    expect(await parts('html', '<style>.c1{text-decoration:underline}.c2:hover{text-decoration:line-through}</style><p class="c1 c2">Goods <span style="text-decoration:underline">within 60 days</span> <a class="line-through">now</a></p>')).toEqual(['Goods within 60 days now'])
  })

  test('in Markdown, and not in its code', async () => {
    expect(await parts('markdown', 'Goods ~~within 60 days~~ within 14 days.')).toEqual([NEW])
    expect(await parts('markdown', '| Goods | Days |\n|---|---|\n| Food | ~~60~~ 14 |')).toEqual(['| Goods | Days |\n|---|---|\n| Food | [struck out: 60] 14 |'])
    const code = 'Write `~~old~~` or ~~ not this ~~ or ~~~this~~~\n\n```\na ~~b~~ c\n```\n\n~5 days~'
    expect(await parts('markdown', code)).toEqual([code.replaceAll('\n\n', '\n')])
    expect(await parts('text', '~~as it is~~')).toEqual(['~~as it is~~'])
  })

  test('in a Word file: one line, two lines, and what Word writes beside the one that is there', async () => {
    for (const look of ['<w:strike/>', '<w:dstrike/>', '<w:strike/><w:dstrike w:val="0"/>', '<w:strike w:val="false"/><w:dstrike w:val="1"/>']) {
      expect([look, ...await parts('docx', docxFile(paragraph(run('Goods ') + run('within 60 days', look) + run(' within 14 days.'))))]).toEqual([look, NEW])
    }
    expect(await parts('docx', docxFile(paragraph(run('Goods', '<w:strike w:val="0"/><w:dstrike w:val="false"/>'))))).toEqual(['Goods'])
  })

  test('in the styles of a Word file, also in one that another one is made from, and the same for hidden words', async () => {
    const styles = style('Old', '<w:strike/>') + style('Older', '<w:i/>', 'Old') + style('Again', '<w:strike w:val="0"/>', 'Old') + style('Secret', '<w:vanish/>') + style('OldRule', '<w:strike/>', '', 'paragraph') + style('Note', '<w:vanish/>', '', 'paragraph')
      + '<w:style w:type="table" w:styleId="Grid"><w:tblStylePr w:type="firstRow"><w:rPr><w:strike/></w:rPr></w:tblStylePr></w:style>'
    const as = (id: string, more = '') => `<w:rStyle w:val="${id}"/>${more}`
    const file = styled([
      paragraph(run('Goods ') + run('within 60 days', as('Older')) + run(' within', as('Again')) + run(' 14 days', as('Old', '<w:strike w:val="0"/>')) + run('.', as('Grid')) + run(' Nobody sees this.', as('Secret'))),
      paragraph(run('All of it ') + run('is old, ', '<w:b/>') + run('and this holds', '<w:strike w:val="0"/>') + run(', and this too.', as('Old')), '<w:pStyle w:val="OldRule"/>'),
      paragraph('Nobody sees this.', '<w:pStyle w:val="Note"/>'),
    ].join(''), styles)
    expect(await parts('docx', file)).toEqual([`${NEW}\n[struck out: All of it is old,] and this holds, and this too.`])
  })

  test('a document that has our signs in it, as some fonts do for their pictures, says nothing else', async () => {
    const text = 'Phone \uE000 123 \uE001 now'
    for (const [form, file] of [['html', `<p>${text}</p><img alt="\uE000 a \uE001">`], ['markdown', text], ['table', `a,b\n${text},c`], ['docx', docxFile(paragraph(text))]] as Array<[Form, string | Uint8Array]>) expect((await parts(form, file)).join()).not.toContain('struck')
    expect(await parts('html', '<p>&#xE000;a&#xE001; <s>b\uE001c</s></p>')).toEqual(['a [struck out: bc]'])
    expect(await parts('pdf', pdfFile([{ lines: ['Goods within 14 days.'] }]))).toEqual(['Goods within 14 days.'])
  })
})

describe('each part says it for itself', () => {
  test('a struck rule that is longer than a part, and the place of a struck heading', async () => {
    const rule = 'Goods can be sent back within 60 days. Whoever sends them back pays nothing. '.repeat(50)
    for (const file of [['html', `<h2><s>Returns</s></h2><p><s>${rule}</s></p><p>Within 14 days.</p>`], ['docx', docxFile(heading('Returns') + paragraph(run(rule, '<w:strike/>')) + paragraph('Within 14 days.'))]] as Array<[Form, string | Uint8Array]>) {
      const all = await parts(...file)
      expect(all.length).toBeGreaterThan(2)
      expect(all.map(withoutStruck).join('').trim()).toBe('Within 14 days.')
      expect(all.every((text) => text.length <= 1_700)).toBe(true)
    }
  })

  test('random texts: what was struck stands inside of a mark, everything else outside, and no word is lost', async () => {
    const random = randomFrom(1634)
    let cut = 0
    for (let round = 0; round < 150; round++) {
      // each word is another one, so that it can be found again
      const words = Array.from({ length: 1 + random.below(random.pick([5, 60, 900])) }, (_, i) => ({ text: `w${i}${random.pick(['', '', '', '.', ',', '!', ' [1]', ' ]', ' (', '。'])}`, isStruck: false }))
      for (let at = 0; at < words.length; ) {
        const [length, isStruck] = [1 + random.below(random.pick([2, 10, 400])), random.below(2) === 0]
        for (const word of words.slice(at, at + length)) word.isStruck = isStruck
        at += length
      }
      const breaks = words.map(() => random.below(12) === 0)
      const html = `<p>${words.map(({ text, isStruck }, i) => `${isStruck ? `<s>${text}</s>` : text}${breaks[i] ? '<br>' : ' '}`).join('')}</p>`
      const docx = docxFile(paragraph(words.map(({ text, isStruck }, i) => run(`${text} `, isStruck ? '<w:strike/>' : '') + (breaks[i] ? '<w:r><w:br/></w:r>' : '')).join('')))
      for (const all of [await parts('html', html), await parts('docx', docx)]) {
        if (all.length > 1) cut++
        const found = (texts: string[]) => texts.flatMap((text) => text.match(/w\d+/g) ?? [])
        expect(found(all)).toEqual(words.map(({ text }) => /w\d+/.exec(text)![0]))
        expect(found(all.map(withoutStruck))).toEqual(words.filter(({ isStruck }) => !isStruck).map(({ text }) => /w\d+/.exec(text)![0]))
        expect(all.join('')).not.toMatch(/[\uE000\uE001]/)
      }
    }
    expect(cut).toBeGreaterThan(20)
  })

  test('a text that changes with each letter is cut into parts that can still be read', async () => {
    const all = await parts('html', `<p>${'<s>a</s>b'.repeat(20_000)}</p>`)
    expect(Math.max(...all.map(({ length }) => length))).toBeLessThan(5_000)
  })
})
