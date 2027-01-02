/** Word files as programs write them: boxes and lists of a form, fields that show data beside the document (`docx-forms.ts`), and whole files in the text (`docx-chunks.ts`). */
import { describe, expect, test } from 'bun:test'
import { convertDocx } from '../docx.ts'
import { heading, p, run, section, table, wordFile, type WordParts } from '../testing/word-file.ts'

const convert = (parts: WordParts | string) => convertDocx(wordFile(typeof parts === 'string' ? { body: parts } : parts))
const markdownOf = async (parts: WordParts | string) => (await convert(parts)).markdown
const begin = (inside: string) => `<w:r><w:fldChar w:fldCharType="begin"><w:ffData><w:name w:val="f"/><w:enabled/>${inside}</w:ffData></w:fldChar></w:r>`
const end = (code: string) => `<w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`

describe('a form', () => {
  const box = (isOn: boolean, sign: string) =>
    `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${isOn ? 1 : 0}"/></w14:checkbox></w:sdtPr><w:sdtContent>${run(sign)}</w:sdtContent></w:sdt>`

  test('a box is ticked or not, in the text and in a table', async () => {
    const body = p(box(true, '☒') + run(' Yes ') + box(false, '☐') + run(' No')) + table([['Insured', p(box(true, '☒'))], ['Owner', p(box(false, '☐'))]])
    expect(await markdownOf(body)).toBe('☒ Yes ☐ No\n\n| Insured | ☒ |\n| --- | --- |\n| Owner | ☐ |')
  })

  test('an old form: a box by what somebody set, or by what it began with, and the chosen entry of a list', async () => {
    const old = (inside: string) => begin(`<w:checkBox><w:sizeAuto/>${inside}</w:checkBox>`) + end('FORMCHECKBOX')
    expect(await markdownOf(p(old('<w:default w:val="0"/><w:checked/>') + run(' Yes ') + old('<w:default w:val="1"/><w:checked w:val="0"/>') + run(' No ') + old('<w:default w:val="1"/>') + run(' Maybe')))).toBe('☒ Yes ☐ No ☒ Maybe')
    const list = (inside: string) => begin(`<w:ddList>${inside}<w:listEntry w:val="red"/><w:listEntry w:val="green"/></w:ddList>`) + end('FORMDROPDOWN')
    expect(await markdownOf(p(run('Colour: ') + list('<w:result w:val="1"/>')) + p(run('Other: ') + list('')) + p(run('Third: ') + list('<w:result w:val="7"/>')))).toBe('Colour: green\n\nOther: red\n\nThird:')
  })
})

describe('a template that a program has filled', () => {
  const ID = '{1A2B3C4D-1111-2222-3333-444455556666}'
  const control = (path: string, inside: string, kind = '<w:text/>', id = ID) =>
    `<w:sdt><w:sdtPr>${kind}<w:dataBinding w:prefixMappings="xmlns:o='urn:offer' xmlns:cp=&quot;http://schemas.openxmlformats.org/package/2006/metadata/core-properties&quot; xmlns:dc=&quot;http://purl.org/dc/elements/1.1/&quot;" w:xpath="${path}" w:storeItemID="${id}"/></w:sdtPr><w:sdtContent>${inside}</w:sdtContent></w:sdt>`
  const DATA = `<offer xmlns="urn:offer" no="A-7"><name>Hill &amp; Lake</name><item>Steel</item><item>Wood</item><day>2027-01-14T00:00:00</day><colour>2</colour><agreed>true</agreed><empty/><lines>one\ntwo</lines></offer>`
  const files = {
    'customXml/item1.xml': DATA,
    'customXml/_rels/item1.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXmlProps" Target="itemProps1.xml"/></Relationships>',
    'customXml/itemProps1.xml': `<ds:datastoreItem ds:itemID="${ID.toLowerCase()}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"/>`,
  }
  const filled = (body: string, more: Partial<WordParts> = {}) => markdownOf({ body, files, leadsTo: { 'data customXml': '../customXml/item1.xml' }, ...more })

  test('shows the data, as Word does, and not what the template had there', async () => {
    expect(await filled(p(run('For ') + control('/o:offer[1]/o:name[1]', run('Click ', '<w:b/>') + run('here', '<w:b/>')) + run('.')))).toBe('For **Hill & Lake**.')
    expect(await filled(control('/o:offer[1]/o:item[2]', p('Old item') + p('of two')))).toBe('Wood')
    expect(await filled(p(control('/o:offer/@no', run('number'))))).toBe('A-7')
    expect(await filled(p(control('/o:offer[1]/o:lines[1]', run('lines'), '<w:text w:multiLine="1"/>')))).toBe('one  \ntwo')
    expect(await filled(p(run('None: ') + control('/o:offer[1]/o:empty[1]', run('Click here'))))).toBe('None:')
    expect(await filled(p(control('/o:offer[1]/o:agreed[1]', run('☐'), '<w14:checkbox><w14:checked w14:val="0"/></w14:checkbox>') + run(' Agreed')))).toBe('☒ Agreed')
  })

  test('a list shows its words, and a day stays as it is written when it is the same', async () => {
    const list = '<w:dropDownList><w:listItem w:displayText="red" w:value="1"/><w:listItem w:displayText="green" w:value="2"/></w:dropDownList>'
    expect(await filled(p(control('/o:offer[1]/o:colour[1]', run('Choose'), list)))).toBe('green')
    const day = (of: string) => filled(p(control('/o:offer[1]/o:day[1]', run('14 January 2027'), `<w:date w:fullDate="${of}T00:00:00Z"/>`)))
    expect(await day('2027-01-14')).toBe('14 January 2027')
    expect(await day('2026-12-01')).toBe('2027-01-14')
  })

  test('the title of the file itself, also at the top of each page', async () => {
    const core = '{6C3C8BC8-F283-45AE-878A-BAB7291924A1}'
    const title = p(control('/cp:coreProperties[1]/dc:title[1]', run('Title'), '<w:text/>', core))
    const own = {
      '_rels/.rels':
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
      'docProps/core.xml': '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>The offer</dc:title></cp:coreProperties>',
    }
    const body = p('Words.') + section('<w:headerReference w:type="default" r:id="header1"/>')
    expect(await markdownOf({ body: title, files: own })).toBe('The offer')
    expect(await markdownOf({ body, parts: { header1: title }, files: own })).toBe('Page header: The offer\n\nWords.')
  })

  test('what cannot be found leaves the text as it is', async () => {
    const kept = async (path: string, kind?: string, id?: string, more?: Partial<WordParts>) => expect([path, await filled(p(control(path, run('kept'), kind, id)), more)]).toEqual([path, 'kept'])
    for (const path of ['/o:offer[1]/o:item[3]', '/x:offer[1]/o:name[1]', '/offer/name', '//o:name', '/o:offer[1]', '/o:offer[1]/o:name[last()]', '/o:offer/@none', '', 'name']) await kept(path)
    await kept('/o:offer[1]/o:name[1]', '<w:picture/>')
    await kept('/o:offer[1]/o:name[1]', undefined, '{00000000-0000-0000-0000-000000000000}')
    await kept('/o:offer[1]/o:name[1]', undefined, undefined, { files: { ...files, 'customXml/item1.xml': '<offer' } })
    await kept('/o:offer[1]/o:name[1]', undefined, undefined, { files: {} })
  })
})

describe('a whole file in the text', () => {
  const CHUNK = '<w:altChunk r:id="chunk"/>'
  const around = (path: string, content: string | Uint8Array) => convert({ body: p('Before') + CHUNK + p('After'), files: { [`word/${path}`]: content }, leadsTo: { 'chunk aFChunk': path } })
  const PAGE = '<html><body><h1>Prices</h1><table><tr><th>Item</th><th>Price</th></tr><tr><td>Größe</td><td>400</td></tr></table></body></html>'
  const READ = 'Before\n\n# Prices\n\n| Item | Price |\n| --- | --- |\n| Größe | 400 |\n\nAfter'

  test('a web page, alone or in an archive', async () => {
    expect((await around('chunk.html', PAGE)).markdown).toBe(READ)
    const archive = `MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=x\r\n\r\n--x\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${PAGE}\r\n--x--\r\n`
    expect((await around('chunk.mht', archive)).markdown).toBe(READ)
    // the whole document of some programs
    const alone = await convert({ body: CHUNK, files: { 'word/afchunk.mht': archive }, leadsTo: { 'chunk aFChunk': 'afchunk.mht' } })
    expect(alone.markdown).toBe('# Prices\n\n| Item | Price |\n| --- | --- |\n| Größe | 400 |')
    expect(alone.notes).toEqual([])
    expect((await around('chunk.htm', '<p>Only <b>one</b> line')).markdown).toBe('Before\n\nOnly **one** line\n\nAfter')
  })

  test('words, and another document with what there is to say of it', async () => {
    expect((await around('chunk.txt', 'One | two\nthree')).markdown).toBe('Before\n\nOne | two\nthree\n\nAfter')
    const inner = wordFile({ body: heading('Inside') + p(run('gone', '<w:strike/>')) })
    const { markdown, notes } = await convert({ body: p(run('away', '<w:strike/>')) + CHUNK, files: { 'word/part.docx': inner }, leadsTo: { 'chunk aFChunk': 'part.docx' } })
    expect(markdown).toBe('~~away~~ (removed)\n\n# Inside\n\n~~gone~~ (removed)')
    expect(notes).toEqual([{ code: 'struck_text', count: 2, places: [] }])
  })

  test('one that nothing reads is named, and so is a third document in the second', async () => {
    const named = (name: string) => [{ code: 'attachments_left_out', count: 1, places: [name] }]
    for (const [name, content] of [['chunk.rtf', '{\\rtf1 Rich}'], ['chunk.bin', new Uint8Array([1, 2, 0, 3])], ['chunk.docx', 'PK no archive']] as const) {
      const { markdown, notes } = await around(name, content)
      expect([markdown, notes]).toEqual(['Before\n\nAfter', named(name) as typeof notes])
    }
    const third = wordFile({ body: p('Third') })
    const second = wordFile({ body: p('Second') + CHUNK, files: { 'word/third.docx': third }, leadsTo: { 'chunk aFChunk': 'third.docx' } })
    const { markdown, notes } = await around('second.docx', second)
    expect([markdown, notes]).toEqual(['Before\n\nSecond\n\nAfter', named('third.docx') as typeof notes])
    expect((await convert(p('Before') + '<w:altChunk r:id="none"/>')).notes).toEqual([{ code: 'attachments_left_out', count: 1, places: [] }])
  })
})
