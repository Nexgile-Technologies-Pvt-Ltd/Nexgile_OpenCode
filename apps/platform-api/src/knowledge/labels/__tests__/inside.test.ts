/** SRC-15: the sensitivity label that a file carries inside. */
import { describe, expect, test } from 'bun:test'
import { emlFile, msgFile } from '@nexgile/file-readers/testing/message-file'
import { pdfFile } from '@nexgile/file-readers/testing/pdf-file'
import { p, wordFile } from '@nexgile/file-readers/testing/word-file'
import { labelsInside } from '../inside.ts'
import { customXml, labelId, labelInfoXml, properties, withParts } from './labelled-files.ts'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const plain = wordFile({ body: p('Prices of 2027') })
const word = (parts: Record<string, string>) => labelsInside(withParts(plain, parts), DOCX)
const [ONE, TWO] = [labelId(1), labelId(2)]
const bytes = (text: string, encoding: 'latin1' | 'utf16le' = 'latin1') => new Uint8Array(Buffer.from(text, encoding))

describe('Word, Excel and PowerPoint', () => {
  test('a file without a label has none', () => {
    expect(labelsInside(plain, DOCX)).toEqual([])
    expect(word({ 'docProps/custom.xml': customXml([], [['Project', 'MSIP_Label']]) })).toEqual([])
  })

  test('the older form: the properties of the document', () => {
    expect(word({ 'docProps/custom.xml': customXml([{ id: ONE, name: 'Confidential & internal' }], [['Client', 'Fabrikam']]) })).toEqual([{ id: ONE, name: 'Confidential & internal' }])
  })

  test('the newer form gives the id, and the older one beside it the name', () => {
    expect(word({ 'docMetadata/LabelInfo.xml': labelInfoXml([{ id: ONE.toUpperCase() }]) })).toEqual([{ id: ONE, name: null }])
    expect(word({ 'docMetadata/LabelInfo.xml': labelInfoXml([{ id: ONE }]), 'docProps/custom.xml': customXml([{ id: ONE, name: 'Secret' }]) })).toEqual([{ id: ONE, name: 'Secret' }])
  })

  test('the older form does not count when the newer one is there', () => {
    expect(word({ 'docMetadata/LabelInfo.xml': labelInfoXml([{ id: ONE }]), 'docProps/custom.xml': customXml([{ id: TWO, name: 'Old' }]) })).toEqual([{ id: ONE, name: null }])
    expect(word({ 'docMetadata/LabelInfo.xml': labelInfoXml([]), 'docProps/custom.xml': customXml([{ id: TWO, name: 'Old' }]) })).toEqual([])
  })

  test('a label that was taken away does not count', () => {
    expect(word({ 'docProps/custom.xml': customXml([{ id: ONE, name: 'Gone', enabled: 'false' }]) })).toEqual([])
    expect(word({ 'docMetadata/LabelInfo.xml': labelInfoXml([{ id: ONE, removed: '1' }, { id: TWO, enabled: '0' }]) })).toEqual([])
  })

  test('of the labels of two companies each counts', () => {
    expect(word({ 'docProps/custom.xml': customXml([{ id: ONE, name: 'Ours' }, { id: TWO, name: 'Theirs' }]) }).map((l) => l.id)).toEqual([ONE, TWO])
  })

  test('at most ten, and a name of at most 200 characters on one line', () => {
    expect(word({ 'docProps/custom.xml': customXml(Array.from({ length: 40 }, (_, i) => ({ id: labelId(i) }))) })).toHaveLength(10)
    expect(word({ 'docProps/custom.xml': customXml([{ id: ONE, name: ` Geheim\n${'x'.repeat(500)}` }]) })[0]!.name).toBe(`Geheim ${'x'.repeat(193)}`)
  })

  test('a broken part, or a broken file, says nothing', () => {
    expect(word({ 'docProps/custom.xml': `<Properties>MSIP_Label_${ONE}` })).toEqual([])
    expect(labelsInside(bytes('PK and then nothing'), DOCX)).toEqual([])
  })

  test('a broken part of a megabyte is given up in a moment: the file is looked at where everybody else is answered too', () => {
    const before = performance.now()
    expect(word({ 'docProps/custom.xml': `<Properties>MSIP_Label_${ONE}${'<a>'.repeat(300_000)}` })).toEqual([])
    expect(performance.now() - before).toBeLessThan(3_000)
  })
})

describe('emails, PDFs and files of older formats', () => {
  test('the header of an email, folded as mail programs fold it', () => {
    const header = `msip_labels: ${properties([{ id: ONE, name: 'Confidential' }]).map(([k, v]) => `${k}=${v}`).join(';\r\n ')}\r\n`
    const mail = Buffer.from(emlFile({ subject: 'Prices', from: ['Ada', 'ada@acme.test'], text: 'Hello' })).toString('latin1')
    expect(labelsInside(bytes(header + mail), 'message/rfc822')).toEqual([{ id: ONE, name: 'Confidential' }])
    // in the text of the email it is what somebody wrote
    expect(labelsInside(bytes(`${mail}\r\n${header}`), 'message/rfc822')).toEqual([])
    expect(labelsInside(bytes(mail), 'message/rfc822')).toEqual([])
  })

  test('a PDF: its properties, as a dictionary or as XML', () => {
    const pdf = Buffer.from(pdfFile([{ lines: ['Prices'] }] as never)).toString('latin1')
    expect(labelsInside(bytes(pdf), 'application/pdf')).toEqual([])
    const dictionary = properties([{ id: ONE, name: 'Confidential' }]).map(([k, v]) => `/${k} (${v})`).join('\n')
    expect(labelsInside(bytes(`${pdf}\n<< ${dictionary} >>`), 'application/pdf')).toEqual([{ id: ONE, name: 'Confidential' }])
    const xmp = properties([{ id: ONE, name: 'Confidential' }]).map(([k, v]) => `<pdfx:${k}>${v}</pdfx:${k}>`).join('')
    expect(labelsInside(bytes(`${pdf}\n${xmp}`), 'application/pdf')).toEqual([{ id: ONE, name: 'Confidential' }])
    // of a name in another alphabet the id is enough
    expect(labelsInside(bytes(`${pdf}\n<< /MSIP_Label_${ONE}_Enabled (true) /MSIP_Label_${ONE}_Name (\xfe\xff\x04\x21) >>`), 'application/pdf')).toEqual([{ id: ONE, name: null }])
    expect(labelsInside(bytes(`${pdf}\n<< /MSIP_Label_${ONE}_Enabled (false) >>`), 'application/pdf')).toEqual([])
  })

  test('an old Word file: the names among its properties, one byte or two a character', () => {
    expect(labelsInside(bytes(`....MSIP_Label_${ONE}_Enabled\0....true`), 'application/msword')).toEqual([{ id: ONE, name: null }])
    expect(labelsInside(bytes(`MSIP_Label_${ONE}_Enabled\0true`, 'utf16le'), 'application/msword')).toEqual([{ id: ONE, name: null }])
    expect(labelsInside(msgFile({ subject: 'Prices', from: ['Ada', 'ada@acme.test'], text: 'Hello' }), 'application/vnd.ms-outlook')).toEqual([])
  })

  test('a text file that only talks about labels has none', () => {
    expect(labelsInside(bytes(`MSIP_Label_${ONE}_Enabled=true`), 'text/plain')).toEqual([])
    expect(labelsInside(bytes(`# MSIP_Label_${ONE}_Enabled=true`), 'text/markdown')).toEqual([])
  })
})
