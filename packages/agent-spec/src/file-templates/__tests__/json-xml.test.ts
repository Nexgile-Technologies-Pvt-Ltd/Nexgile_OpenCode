/** Files for a program (BLD-5): JSON in a shape, and XML from a template. */
import { describe, expect, test } from 'bun:test'
import type { ExprType } from '../../expr/index.ts'
import type { DataSchema, Json } from '../../schema/index.ts'
import { readXml } from '../../xml/index.ts'
import { checkPlaces, type JsonHow, readTemplate, starterTemplate, withTexts, writeJson, type Writing } from '../index.ts'
import { TRICKS } from './tricks.ts'

const SHAPE: DataSchema = {
  type: 'object', required: ['month', 'articles'],
  properties: {
    month: { type: 'string', format: 'date' }, note: { type: 'string', nullable: true },
    articles: { type: 'array', items: { type: 'object', required: ['name', 'total'], properties: { name: { type: 'string' }, count: { type: 'integer' }, total: { type: 'string', format: 'decimal', currency: 'EUR' }, isNew: { type: 'boolean' } } } },
  },
}
const VALUE: Json = { articles: [{ total: '1234.50', name: 'Schuh „Föhn“', count: 3, internal: 'secret' }, { name: 'B', total: '0.10', isNew: false }], month: '2026-12-01', note: null }
const written = (value: Json, how?: JsonHow, shape: DataSchema = SHAPE, as: 'json' | 'jsonl' = 'json'): string => { const file = writeJson(as, value, shape, how); if (!file.ok) throw new Error(file.message); return new TextDecoder().decode(file.bytes) }
const problems = (value: Json, shape: DataSchema = SHAPE) => { const file = writeJson('json', value, shape); return file.ok ? [] : file.misfits.map(({ place, message }) => `${place} | ${message}`) }

describe('JSON', () => {
  test('has the names in the order of the shape, and nothing that the shape does not name', () => {
    expect(written(VALUE)).toBe(`{
  "month": "2026-12-01",
  "note": null,
  "articles": [
    {
      "name": "Schuh „Föhn“",
      "count": 3,
      "total": "1234.50"
    },
    {
      "name": "B",
      "total": "0.10",
      "isNew": false
    }
  ]
}
`)
    expect(written(VALUE)).toBe(`${JSON.stringify(JSON.parse(written(VALUE)), null, 2)}\n`)
  })
  test('compact, and with amounts as numbers', () => {
    expect(written(VALUE, { layout: 'compact', amounts: 'number' })).toBe('{"month":"2026-12-01","note":null,"articles":[{"name":"Schuh „Föhn“","count":3,"total":1234.50},{"name":"B","total":0.10,"isNew":false}]}\n')
  })
  test('the order in which a value was made does not change a byte', () => {
    const turned = { note: null, month: '2026-12-01', articles: (VALUE as { articles: Json[] }).articles.map((one) => Object.fromEntries(Object.entries(one as object).toReversed())) }
    expect(written(turned)).toBe(written(VALUE))
  })
  test('an empty list, an empty object and one value alone', () => {
    expect(written({ month: '2026-12-01', articles: [] })).toContain('"articles": []')
    expect(written({}, {}, { type: 'object', properties: {} })).toBe('{}\n')
    expect(written('a', {}, { type: 'string' })).toBe('"a"\n')
  })
  test('one line for each entry of a list', () => {
    const list: DataSchema = { type: 'array', items: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string', format: 'decimal' } } } }
    expect(written([{ a: 'x\ny' }, { b: '1.50', a: 'ü' }], { amounts: 'number' }, list, 'jsonl')).toBe('{"a":"x\\ny"}\n{"a":"ü","b":1.50}\n')
    expect(written([], {}, list, 'jsonl')).toBe('')
  })
  test('a number beyond 2^53 keeps every digit when it is an exact one, and is refused as a whole number', () => {
    const shape: DataSchema = { type: 'object', properties: { exact: { type: 'string', format: 'decimal' }, whole: { type: 'integer' }, sent: { type: 'string', format: 'decimal', sent_as: 'number' } } }
    expect(written({ exact: '900719925474099312.123456', sent: '123456789012345678.5' }, { amounts: 'number', layout: 'compact' }, shape)).toBe('{"exact":900719925474099312.123456,"sent":123456789012345678.5}\n')
    expect(written({ exact: '900719925474099312', sent: '7.10' }, { layout: 'compact' }, shape)).toBe('{"exact":"900719925474099312","sent":7.10}\n')
    expect(problems({ whole: 2 ** 53 }, shape)).toEqual(['whole | Here has to be a whole number of at most 15 digits, and this one has more.'])
  })
  test('names each place that does not fit, and writes nothing', () => {
    expect(problems({ month: '1.12.2026', articles: [{ name: 'A', total: '1.00' }, { name: 'B' }, { name: 'C', total: null }, { name: 4, total: 12.5 }] })).toEqual([
      'month | Write a day as year, month and day. For example 2027-01-31.', 'articles[1].total | The field "total" is missing.', 'articles[2].total | Here has to be an exact amount, not nothing (null).', 'articles[3].name | Here has to be a text, not a number.', 'articles[3].total | An amount is a text, so that no digit is lost. Write "12.50".',
    ])
    const file = writeJson('json', { articles: [{ name: 'C', total: null }], month: '2026-12-01' }, SHAPE)
    expect(file).toMatchObject({ ok: false, message: 'One value does not fit the shape of the file, so it was not written. articles[0].total: Here has to be an exact amount, not nothing (null).' })
    expect(file.ok ? null : JSON.parse(new TextDecoder().decode(file.draft))).toEqual({ articles: [{ name: 'C', total: null }], month: '2026-12-01' })
    const many = writeJson('json', { month: '2026-12-01', articles: Array.from({ length: 80 }, () => ({})) }, SHAPE)
    expect(many.ok ? '' : many.message).toStartWith('At least 50 values do not fit the shape of the file, so it was not written. articles[0].name: The field "name" is missing. ')
    expect(many.ok ? '' : many.message).toEndWith(' There are at least 45 more of these.')
  })
  test('every sign comes back as it was', () => {
    const shape: DataSchema = { type: 'array', items: { type: 'string' } }
    const all = [...TRICKS, '\u2028\u2029"\\/\b\f\n\r\t', 'עברית', '🎉', '\ud800']
    expect(JSON.parse(written(all, {}, shape))).toEqual(all)
    expect(JSON.parse(written(all, { layout: 'compact' }, shape))).toEqual(all)
  })
  test('100,000 rows in less than five seconds', () => {
    const shape: DataSchema = { type: 'array', items: { type: 'object', required: ['id', 'name', 'amount'], properties: { id: { type: 'integer' }, name: { type: 'string' }, amount: { type: 'string', format: 'decimal' }, day: { type: 'string', format: 'date' } } } }
    const rows = Array.from({ length: 100_000 }, (_, at) => ({ amount: `${at}.50`, name: `Part ${at}`, id: at, day: '2026-12-28' }))
    const began = performance.now()
    const text = written(rows, { amounts: 'number' }, shape)
    expect(performance.now() - began).toBeLessThan(5_000)
    expect(JSON.parse(text)).toHaveLength(100_000)
  })
})

describe('XML from a template', () => {
  const WRITING: Writing = { timeZone: 'Europe/Berlin' }
  const TEXT: ExprType = { kind: 'text' }
  const TYPE: ExprType = { kind: 'object', fields: {
    no: { type: TEXT }, day: { type: { kind: 'date' } }, paid: { type: { kind: 'boolean' } }, note: { type: TEXT, optional: true }, at: { type: { kind: 'time' } },
    lines: { type: { kind: 'list', of: { kind: 'object', fields: { part: { type: TEXT }, amount: { type: { kind: 'money', currency: 'EUR' } } } } } },
  } }
  const ORDER = `<?xml version="1.0" encoding="UTF-8"?>
<!-- for the warehouse -->
<Order xmlns="urn:acme:order" no="{{no}}">
  <Day>{{day}}</Day>
  <Paid>{{paid}}</Paid>
  <At>{{at}}</At>
  {{#note}}
  <Note>{{note}}</Note>
  {{/note}}
  {{#lines}}
  <Line n="{{@number}}"><Part>{{part}}</Part><Amount>{{amount}}</Amount></Line>
  {{/lines}}
</Order>
`
  const DATA: Json = { no: 'A "7" & <8>', day: '2026-12-28', paid: true, at: '2026-12-28T09:00:00Z', lines: [{ part: 'Sole', amount: '1234.50' }, { part: 'Lace', amount: '2.00' }] }
  const read = (text: string) => readTemplate('xml', new TextEncoder().encode(text))
  const filled = (text: string, data: Json = DATA, type = TYPE) => { const file = read(text).fill(data, type, WRITING); return file.ok ? new TextDecoder().decode(file.bytes) : file.message }
  const said = (text: string) => read(text).problems.map(({ where, message }) => (where === '' ? message : `${where}: ${message}`))

  test('the text of the package stays, and each value stands there as in the data', () => {
    expect(filled(ORDER)).toBe(`<?xml version="1.0" encoding="UTF-8"?>
<!-- for the warehouse -->
<Order xmlns="urn:acme:order" no="A &quot;7&quot; &amp; &lt;8&gt;">
  <Day>2026-12-28</Day>
  <Paid>true</Paid>
  <At>2026-12-28T09:00:00Z</At>
  <Line n="1"><Part>Sole</Part><Amount>1234.50</Amount></Line>
  <Line n="2"><Part>Lace</Part><Amount>2.00</Amount></Line>
</Order>
`)
    expect(filled(ORDER, { ...(DATA as object), note: 'a\nb' })).toContain('  <Note>a&#10;b</Note>\n  <Line')
    expect(checkPlaces(read(ORDER).places, TYPE)).toEqual([])
    expect(filled('<A>{{no}}</A>')).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<A>A &quot;7&quot; &amp; &lt;8&gt;</A>\n')
  })
  test.each(TRICKS.map((trick) => [trick]))('%j stays a text', (trick) => {
    const text = filled('<A b="{{no}}"><B>{{no}}</B></A>', { no: trick })
    if (/[\0-\x08]/.test(trick)) return expect(text).toBe('A value has a sign in it that XML cannot hold.')
    const root = readXml(text)
    expect(root.ok && root.root.children.map(({ name, children }) => [name, children.length])).toEqual([['B', 0]])
    expect(root.ok && root.root.children[0]!.text).toBe(trick)
    expect(root.ok && root.root.attributes[0]!.value).toBe(trick)
  })
  test('a place where no value can stand, and what is no XML', () => {
    expect(said('<A><{{no}}/></A>')[0]).toBe('<A><{{no}}/></A>: {{no}} stands in the tag of an element. A value can only be the text of an element or of an attribute.')
    expect(said('<A><!-- {{no}} --></A>')).toEqual(['<A><!-- {{no}} --></A>: {{no}} stands in a comment. A value can only be the text of an element or of an attribute.'])
    expect(said('<A><![CDATA[{{no}}]]></A>')[0]).toContain('stands in a CDATA section')
    expect(said('<A><B>{{#lines}}</B>{{/lines}}</A>')).toEqual(['<A><B>{{#lines}}</B>{{/lines}}</A>: {{#lines}} and {{/lines}} stand in two elements. Put both of them into the same one, around whole elements.'])
    expect(said('<!DOCTYPE a SYSTEM "file:///etc/passwd"><A>{{no}}</A>')[0]).toStartWith('A document type has no place in a template of XML')
    expect(said('<?xml version="1.0" encoding="ISO-8859-1"?><A/>')).toEqual(['The file is written as UTF-8, and its first line says "ISO-8859-1". Write encoding="UTF-8" there.'])
    expect(said('<A>\n<B>\n</A>')).toEqual(['This is no XML that is well formed: line 3 cannot be read. Each element needs its end, "&" is written "&amp;", and there is one element around all others.'])
    expect(filled('<A>\n<B>\n</A>')).toStartWith('The template has a mistake: This is no XML')
  })
  test('one element or the other around everything', () => {
    const either = '{{#note}}<A>{{note}}</A>{{/note}}{{^note}}<B/>{{/note}}'
    expect(said(either)).toEqual([])
    expect(filled(either)).toEndWith('<B/>\n')
    expect(filled(either, { ...(DATA as object), note: 'x' })).toEndWith('<A>x</A>\n')
  })
  test('the template to begin with has a place for each value', () => {
    const starter = starterTemplate({ kind: 'xml', title: 'Order', data: TYPE, free: ['words'] })
    const text = starter.ok ? new TextDecoder().decode(starter.bytes) : ''
    expect(text).toBe(`<?xml version="1.0" encoding="UTF-8"?>
<Document>
  <No>{{no}}</No>
  <Day>{{day}}</Day>
  <Paid>{{paid}}</Paid>
  {{#note}}<Note>{{note}}</Note>{{/note}}
  <At>{{at}}</At>
  <Lines>
    {{#lines}}
    <Entry>
      <Part>{{part}}</Part>
      <Amount>{{amount}}</Amount>
    </Entry>
    {{/lines}}
  </Lines>
  <Words>{{free words}}</Words>
</Document>
`)
    expect(filled(text, { ...(DATA as object), words: '**Fast**, please' }, withTexts(TYPE, ['words']) as typeof TYPE)).toContain('<Words>Fast, please</Words>')
  })
})
