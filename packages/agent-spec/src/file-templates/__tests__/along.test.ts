/** What goes out with each file although nobody thinks of it. It is said, and the file is written all the same. */
import { describe, expect, test } from 'bun:test'
import { excelFile, textCell, wordFile } from '../blank.ts'
import { readTemplate, type TemplateKind } from '../index.ts'
import type { OfficeFile } from '../office-file.ts'
import { blankPowerPoint } from '../slides.ts'

const p = (inside: string) => `<w:p>${inside}</w:p>`
const r = (words: string, letters = '') => `<w:r>${letters && `<w:rPr>${letters}</w:rPr>`}<w:t>${words}</w:t></w:r>`
function along(kind: TemplateKind, file: OfficeFile): string[] {
  const template = readTemplate(kind, file.bytes())
  expect(template.problems).toEqual([])
  const found = template.along()
  for (const { fix } of found) expect(fix).toMatch(/\.$/)
  return found.map(({ message }) => message)
}

describe('Word', () => {
  const BY = 'w:id="1" w:author="Ada" w:date="2026-12-01T10:00:00Z"'
  test.each([
    ['one change', p(`<w:ins ${BY}>${r('new words')}</w:ins>`), 'It has a change that nobody has accepted or rejected, such as at “new words”.'],
    ['two of them, with what was deleted', p(`<w:del ${BY}><w:r><w:delText>old words</w:delText></w:r></w:del><w:ins ${BY}>${r('new')}</w:ins>`), 'It has 2 changes that nobody has accepted or rejected, such as at “new”.'],
    ['a paragraph that was deleted', `<w:p><w:pPr><w:rPr><w:del ${BY}/></w:rPr></w:pPr>${r('x')}</w:p>`, 'It has a change that nobody has accepted or rejected.'],
    ['hidden words', p(r('shown ') + r('our margin is 40 %', '<w:b/><w:vanish/>')), 'Words in it are hidden: “our margin is 40 %”.'],
    ['a field', p(`<w:fldSimple w:instr=" MERGEFIELD Name "> ${r('«Name»')}</w:fldSimple>`), '“Name” is a field of a mail merge. Nobody fills it, and the files have what stands there now.'],
    ['fields in several runs', p('<w:r><w:instrText> MERGE</w:instrText></w:r><w:r><w:instrText>FIELD "First name" \\* MERGEFORMAT </w:instrText></w:r>') + p('<w:r><w:instrText> GREETINGLINE \\f x </w:instrText></w:r>'), '“First name”, “GREETINGLINE” are fields of a mail merge. Nobody fills them, and the files have what stands there now.'],
  ])('%s', (_, body, message) => {
    const found = along('docx', wordFile(body))
    expect(found).toHaveLength(1)
    expect(found[0]).toStartWith(message)
  })

  test('says what to write in the stead of a field', () => {
    const fixOf = (code: string) => readTemplate('docx', wordFile(p(`<w:fldSimple w:instr=" ${code} "/>`)).bytes()).along()[0]?.fix
    expect(fixOf('MERGEFIELD &quot;First name&quot;')).toBe('Write a place with two braces in its stead, such as {{first_name}}.')
    expect(fixOf('ADDRESSBLOCK \\f x')).toBe('Write a place with two braces in its stead, such as {{address}}.')
  })

  test('nothing where nothing goes along', () => {
    expect(along('docx', wordFile(p(r('shown', '<w:vanish w:val="0"/>') + r('', '<w:vanish/>')) + p('<w:fldSimple w:instr=" PAGE "/>') + p(r('MERGEFIELD is a word here')) + '<w:p><w:pPr><w:rPr><w:vanish/></w:rPr></w:pPr></w:p>'))).toEqual([])
  })
})

describe('Excel', () => {
  const row = (words: string) => `<row r="1">${textCell('A1', words)}</row>`
  const book = (rule = '', names = '', hidden = row('margin')): OfficeFile => {
    const file = excelFile([{ name: 'Offer', rows: row('{{x}}'), tail: rule }, { name: "Ada's sums", rows: hidden }, { name: 'Empty', rows: '' }], names)
    file.write('xl/workbook.xml', file.text('xl/workbook.xml').replace('sheetId="2"', 'sheetId="2" state="hidden"').replace('sheetId="3"', 'sheetId="3" state="veryHidden"'))
    return file
  }
  const listFrom = (formula: string) => `<dataValidations count="1"><dataValidation type="list" sqref="B1"><formula1>${formula}</formula1></dataValidation></dataValidations>`

  test('a hidden sheet, unless it is empty or holds what a cell offers to choose from', () => {
    expect(along('xlsx', book())).toEqual(['The sheet “Ada\'s sums” is hidden. It is in each file that is made of it, and whoever gets one can show it.'])
    expect(along('xlsx', book(listFrom("'Ada''s sums'!$A$1:$A$9")))).toEqual([])
    expect(along('xlsx', book(listFrom('Kinds'), "<definedName name=\"Kinds\">'Ada''s sums'!$A$1:$A$9</definedName>"))).toEqual([])
    // a name alone does not show it to anybody
    expect(along('xlsx', book('', "<definedName name=\"Kinds\">'Ada''s sums'!$A$1:$A$9</definedName>"))).toHaveLength(1)
  })

  test('what stands beside the choices is no choice, such as a price', () => {
    const beside = `<row r="1">${textCell('A1', 'Oslo')}${textCell('B1', '12.50')}</row>`
    const [one, both] = [listFrom("'Ada''s sums'!$A$1:$A$9"), listFrom("'Ada''s sums'!$A$1:$A$9").replace('</dataValidations>', "<dataValidation type=\"list\" sqref=\"C1\"><formula1>'Ada''s sums'!$B:$B</formula1></dataValidation></dataValidations>")]
    expect([along('xlsx', book(one, '', beside)).length, along('xlsx', book(both, '', beside)).length]).toEqual([1, 0])
    // the choices of the second list hang on the first one
    const names = "<definedName name=\"Oslo\">'Ada''s sums'!$B$1:$B$4</definedName>"
    expect(along('xlsx', book(one.replace('</dataValidations>', '<dataValidation type="list" sqref="C1"><formula1>INDIRECT($B1)</formula1></dataValidation></dataValidations>'), names, beside))).toEqual([])
  })

  test('comments with answers, which name who wrote them, and no notes', () => {
    const file = excelFile([{ name: 'Offer', rows: row('x') }])
    file.add('xl/comments1.xml', '<comments><commentList/></comments>', { type: 'spreadsheetml.comments+xml', kind: 'comments', of: 'xl/worksheets/sheet1.xml' })
    expect(along('xlsx', file)).toEqual([])
    file.add('xl/threadedComments/threadedComment1.xml', '<ThreadedComments/>', { type: 'threadedcomments+xml', kind: 'threadedComment', of: 'xl/worksheets/sheet1.xml' })
    expect(along('xlsx', file)).toEqual(['The sheet “Offer” has comments with answers. They are in each file that is made of it, with the names of whoever wrote them.'])
  })
})

test('PowerPoint: slides that are hidden, and the notes of the speaker', () => {
  const file = blankPowerPoint()
  const slide = (number: number, show: string) => file.add(`ppt/slides/slide${number}.xml`, `<p:sld xmlns:a="a" xmlns:p="p"${show}><p:cSld><p:spTree/></p:cSld></p:sld>`, { type: 'presentationml.slide+xml', kind: 'slide', of: 'ppt/presentation.xml' })
  slide(1, ' show="1"')
  expect(along('pptx', file)).toEqual([])
  slide(2, ' show="0"')
  expect(along('pptx', file)).toEqual(['A slide of it is hidden. It is in each file that is made of it, and whoever gets one can show it.'])
  // what the speaker wants to say goes along as well, and the number of the slide does not
  const notes = (number: number, type: string, words: string) => file.add(`ppt/notesSlides/notesSlide${number}.xml`, `<p:notes xmlns:a="a" xmlns:p="p"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${words}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`, { type: 'presentationml.notesSlide+xml', kind: 'notesSlide', of: `ppt/slides/slide${number}.xml` })
  notes(1, 'sldNum', '7')
  expect(along('pptx', file)).toHaveLength(1)
  notes(2, 'body', 'They take it for 12 % less')
  expect(along('pptx', file)[1]).toBe('Below a slide of it stands what only the speaker should see: “They take it for 12 % less”. It is in each file that is made of it, and whoever gets one can read it.')
  slide(3, ' showMasterSp="1" show="false"')
  notes(4, 'body', 'Offer of {{day}}')
  expect(along('pptx', file)).toHaveLength(2)
  notes(3, 'body', 'Not now')
  expect(along('pptx', file)).toEqual(['2 slides of it are hidden. They are in each file that is made of it, and whoever gets one can show them.', expect.stringMatching(/^Below 2 slides of it stands what only the speaker should see/)])
})
