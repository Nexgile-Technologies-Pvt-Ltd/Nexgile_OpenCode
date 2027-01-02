/** Addresses of links, which stand apart from the words: each entry of a list has its own, and a value can only lead where a person would let it. */
import { describe, expect, test } from 'bun:test'
import { excelFile, textCell, wordFile } from '../blank.ts'
import { readTemplate } from '../index.ts'
import { addressOf } from '../links.ts'
import type { OfficeFile } from '../office-file.ts'
import type { Json } from '../../schema/values.ts'
import { fields, fill, list, partsOf, problemsOf, text, WRITING } from './office.ts'

const TYPE = fields({ site: text, order: text, mail: text, 'phone?': text, lines: list(fields({ name: text, 'page?': text })) })
const DATA = { site: 'https://nordwind.example/start', order: 'A 7/1', mail: 'ada@nordwind.example', lines: [{ name: 'One', page: 'p1' }, { name: 'Two', page: 'p2' }, { name: 'Again', page: 'p1' }] }

const linked = (id: string, words: string) => `<w:p><w:hyperlink r:id="${id}" w:history="1"><w:r><w:t>${words}</w:t></w:r></w:hyperlink></w:p>`
const plain = (words: string) => `<w:p><w:r><w:t>${words}</w:t></w:r></w:p>`
function letter(body: string, addresses: Record<string, string>): OfficeFile {
  const file = wordFile(body)
  file.link('word/document.xml', new Map(Object.entries(addresses)))
  return file
}
/** The words of each link and where it leads. Words without a link lead to `null`. */
function linksOf(bytes: Uint8Array): Array<[string, string | null]> {
  const parts = partsOf(bytes)
  const to = new Map([...parts['word/_rels/document.xml.rels']!.matchAll(/ Id="([^"]*)"[^>]* Target="([^"]*)"/g)].map(([, id, target]) => [id!, target!]))
  return [...parts['word/document.xml']!.matchAll(/<w:hyperlink([^>]*)>(.*?)<\/w:hyperlink>/g)].map(([, tag, inside]) => {
    const id = /r:id="([^"]*)"/.exec(tag!)?.[1]
    return [inside!.replace(/<[^>]*>/g, ''), id === undefined ? null : to.get(id) ?? 'nowhere']
  })
}

describe('a link in Word', () => {
  test('leads to the address with its values, whether the braces are written as they are or as Word writes them', () => {
    const file = letter(linked('a', 'Order {{order}}') + linked('b', 'Site') + linked('c', 'Mail'), { a: 'https://shop.test/orders/%7B%7Border%7D%7D?from=letter&x=1', b: '{{site}}', c: 'mailto:{{mail}}?subject={{order}}' })
    expect(linksOf(fill('docx', file, DATA, TYPE))).toEqual([
      ['Order A 7/1', 'https://shop.test/orders/A%207/1?from=letter&amp;x=1'], ['Site', 'https://nordwind.example/start'], ['Mail', 'mailto:ada@nordwind.example?subject=A%207/1'],
    ])
  })

  test('has an address of its own in each entry of a list, and equal ones are written once', () => {
    const file = letter(plain('{{#lines}}') + linked('a', '{{name}}') + plain('{{/lines}}'), { a: 'https://shop.test/{{page}}' })
    const written = fill('docx', file, DATA, TYPE)
    expect(linksOf(written)).toEqual([['One', 'https://shop.test/p1'], ['Two', 'https://shop.test/p2'], ['Again', 'https://shop.test/p1']])
    expect(partsOf(written)['word/_rels/document.xml.rels']!.match(/relationships\/hyperlink/g)).toHaveLength(2)
    expect(partsOf(written)['word/_rels/document.xml.rels']).not.toContain('{{')
  })

  test('without an address keeps its words and leads nowhere, and links without places stay as they are', () => {
    const file = letter(linked('a', 'Call us') + linked('b', 'Site'), { a: '{{#phone}}tel:{{phone}}{{/phone}}', b: 'https://fixed.test/' })
    expect(linksOf(fill('docx', file, DATA, TYPE))).toEqual([['Call us', null], ['Site', 'https://fixed.test/']])
    expect(linksOf(fill('docx', file, { ...DATA, phone: '+49 (40) 123-4' }, TYPE))[0]).toEqual(['Call us', 'tel:+49401234'])
  })

  test('takes a number that no other relation of the part has', () => {
    const file = letter(linked('a', 'x') + linked('link1', 'y'), { a: 'https://a.test/{{order}}', link1: 'https://fixed.test/' })
    expect(linksOf(fill('docx', file, DATA, TYPE))).toEqual([['x', 'https://a.test/A%207/1'], ['y', 'https://fixed.test/']])
  })

  test('says a mistake in its address as one in the text, and a value that leads to a program is refused', () => {
    expect(problemsOf('docx', letter(linked('a', 'x'), { a: 'https://a.test/{{or der}}' }))).toEqual(['the address of a link: https://a.test/{{or der}} | {{or der}} is no place. A name has no spaces, only letters a to z, digits and underscores.'])
    const template = readTemplate('docx', letter(linked('a', 'x'), { a: '{{site}}' }).bytes())
    for (const site of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'ms-word:ofe|u|https://x.test', '\\\\server\\share']) {
      expect(template.fill({ ...DATA, site }, TYPE, WRITING)).toMatchObject({ ok: false, message: expect.stringContaining('A link leads to an address that begins with https:, http:, mailto: or tel:.') })
    }
  })

  test('is known to the check of a package by its places', () => {
    const { places } = readTemplate('docx', letter(linked('a', 'x'), { a: 'https://a.test/{{order}}' }).bytes())
    expect(JSON.stringify(places)).toContain('order')
  })
})

describe('an address', () => {
  const [from, to] = ['\ue000', '\ue001']
  const v = (value: string) => from + value + to
  test.each([
    ['a whole address', v('https://a.test/x?y=1#z'), 'https://a.test/x?y=1#z'],
    ['one without a beginning', v('www.a.test/x'), 'https://www.a.test/x'],
    ['one of a mailbox', v('ada@a.test'), 'mailto:ada@a.test'],
    ['what Word wrote before it', `http://${v('https://a.test')}`, 'https://a.test'],
    ['a mailbox behind what Word wrote', `mailto:${v('ada@a.test')}`, 'mailto:ada@a.test'],
    ['the folder of the file before it', `file:///C:\\Users\\x\\${v('a.test/b')}`, 'https://a.test/b'],
    ['a beginning and a host', `https://${v('a.test')}/x`, 'https://a.test/x'],
    ['nothing behind a beginning', `https://${v('')}`, ''],
    ['nothing at all', v('  '), ''],
    ['no telephone', `tel:${v('')}`, ''],
    ['signs of an address in a value', `https://a.test/?q=${v('a&b=c#d?e')}`, 'https://a.test/?q=a%26b%3Dc%23d%3Fe'],
    ['signs that end an attribute', v('https://a.test/"><x y="'), 'https://a.test/%22%3E%3Cx%20y=%22'],
    ['letters of other languages', `https://a.test/${v('Größe 日本')}`, 'https://a.test/Gr%C3%B6%C3%9Fe%20%E6%97%A5%E6%9C%AC'],
  ])('%s', (_, written, address) => {
    expect(addressOf(written)).toBe(address)
  })
})

test('a link in Excel stands at each row of a list, and one without a value is left out', () => {
  const row = (number: number, ...words: string[]) => `<row r="${number}">${words.map((one, column) => textCell(`${'AB'[column]}${number}`, one)).join('')}</row>`
  const file = excelFile([{ name: 'Lines', rows: row(1, '{{site}}') + row(2, '{{#lines}}{{name}}', '{{/lines}}'), tail: '<hyperlinks><hyperlink ref="A1" r:id="a" display="{{site}}"/><hyperlink ref="A2" r:id="b" tooltip="Open it"/></hyperlinks>' }])
  file.link('xl/worksheets/sheet1.xml', new Map([['a', '{{site}}'], ['b', 'https://shop.test/%7b%7bpage%7d%7d']]))
  const addresses = (data: Json): Record<string, string> => {
    const parts = partsOf(fill('xlsx', file, data, TYPE))
    const ids = new Map([...(parts['xl/worksheets/_rels/sheet1.xml.rels'] ?? '').matchAll(/ Id="([^"]*)"[^>]* Target="([^"]*)"/g)].map(([, id, target]) => [id!, target!]))
    return Object.fromEntries([...parts['xl/worksheets/sheet1.xml']!.matchAll(/<hyperlink ref="([^"]*)" r:id="([^"]*)"/g)].map(([, at, id]) => [at!, ids.get(id!)!]))
  }
  expect(addresses(DATA)).toEqual({ A1: 'https://nordwind.example/start', A2: 'https://shop.test/p1', A3: 'https://shop.test/p2', A4: 'https://shop.test/p1' })
  expect(addresses({ ...DATA, lines: [{ name: 'One' }, { name: 'Two', page: 'p2' }] })).toEqual({ A1: 'https://nordwind.example/start', A3: 'https://shop.test/p2' })
  const none = partsOf(fill('xlsx', file, { ...DATA, lines: [] }, TYPE))['xl/worksheets/sheet1.xml']!
  expect(none).toContain('<hyperlinks><hyperlink ref="A1"')
  expect(none).not.toContain('display=')
  expect(none).not.toContain('{{')
})
