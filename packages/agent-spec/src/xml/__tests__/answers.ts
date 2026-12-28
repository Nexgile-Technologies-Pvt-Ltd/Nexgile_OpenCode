/** 30 answers of made-up systems, each in JSON and in XML, with the shape that a package names. Both have to give the same value. */
import type { DataSchema, ObjectData, TextData } from '../../schema/data.ts'

export interface MadeUpAnswer {
  name: string
  schema: DataSchema
  json: string
  xml: string
  namespaces?: Record<string, string>
}

const text: TextData = { type: 'string' }
const amount: TextData = { type: 'string', format: 'decimal' }
const sent: TextData = { type: 'string', format: 'decimal', sent_as: 'number' }
const day: TextData = { type: 'string', format: 'date' }
const whole = { type: 'integer' } as const
const yes = { type: 'boolean' } as const
const list = (items: DataSchema): DataSchema => ({ type: 'array', items })
const object = (properties: Record<string, DataSchema>, required: string[] = []): ObjectData => ({ type: 'object', properties, required })
const orNull = <Schema extends DataSchema>(schema: Schema): Schema => ({ ...schema, nullable: true })

const order = object({ no: text, total: amount, booked: yes, day }, ['no', 'total'])
const lines = object({ no: text, line: list(object({ sku: text, count: whole }, ['sku'])) }, ['no', 'line'])
const XSI = 'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"'

export const ANSWERS: MadeUpAnswer[] = [
  { name: 'an order', schema: order, json: '{"no":"A-1","total":"59.70","booked":true,"day":"2026-12-28"}', xml: '<order><no>A-1</no><total>59.70</total><booked>true</booked><day>2026-12-28</day></order>' },
  { name: 'fields in another order, and spaces between them', schema: order, json: '{"total":"59.70","no":"A-1"}', xml: '<order>\n  <total> 59.70 </total>\n  <no>A-1</no>\n</order>\n' },
  { name: 'fields that nobody asked for', schema: order, json: '{"no":"A-1","total":"1","more":{"a":[1,2]}}', xml: '<order><no>A-1</no><total>1</total><more><a>1</a><a>2</a></more></order>' },
  { name: 'three lines', schema: lines, json: '{"no":"A-1","line":[{"sku":"x","count":1},{"sku":"y","count":2},{"sku":"z","count":3}]}', xml: '<order><no>A-1</no><line><sku>x</sku><count>1</count></line><line><sku>y</sku><count>2</count></line><line><sku>z</sku><count>3</count></line></order>' },
  { name: 'one line is a list too', schema: lines, json: '{"no":"A-1","line":[{"sku":"x","count":1}]}', xml: '<order><no>A-1</no><line><sku>x</sku><count>1</count></line></order>' },
  { name: 'no line is an empty list', schema: lines, json: '{"no":"A-1","line":[]}', xml: '<order><no>A-1</no></order>' },
  { name: 'lines between other fields', schema: lines, json: '{"line":[{"sku":"x"},{"sku":"y"}],"no":"A-1"}', xml: '<order><line><sku>x</sku></line><no>A-1</no><line><sku>y</sku></line></order>' },
  { name: 'a list of texts', schema: object({ tag: list(text) }), json: '{"tag":["a","","c"]}', xml: '<t><tag>a</tag><tag/><tag>c</tag></t>' },
  { name: 'a list with an element around it', schema: object({ tags: object({ tag: list(text) }) }), json: '{"tags":{"tag":["a"]}}', xml: '<t><tags><tag>a</tag></tags></t>' },
  { name: 'an empty element around a list', schema: object({ tags: object({ tag: list(text) }) }), json: '{"tags":{"tag":[]}}', xml: '<t><tags/></t>' },
  { name: 'the answer is a list', schema: list(order), json: '[{"no":"A-1","total":"1"},{"no":"A-2","total":"2"}]', xml: '<orders><order><no>A-1</no><total>1</total></order><order><no>A-2</no><total>2</total></order></orders>' },
  { name: 'the answer is a list with one entry', schema: list(order), json: '[{"no":"A-1","total":"1"}]', xml: '<orders><order><no>A-1</no><total>1</total></order></orders>' },
  { name: 'the answer is an empty list', schema: list(order), json: '[]', xml: '<orders/>' },
  { name: 'a text that is empty', schema: object({ note: text }), json: '{"note":""}', xml: '<o><note/></o>' },
  { name: 'a text that is empty, written out', schema: object({ note: text }), json: '{"note":""}', xml: '<o><note></note></o>' },
  { name: 'a text that is not there', schema: object({ note: text }), json: '{}', xml: '<o/>' },
  { name: 'xsi:nil', schema: object({ note: orNull(text), no: text }), json: '{"note":null,"no":"1"}', xml: `<o ${XSI}><note xsi:nil="true"/><no>1</no></o>` },
  { name: 'xsi:nil of what is no list and has no null', schema: object({ note: text, no: text }), json: '{"no":"1"}', xml: `<o ${XSI}><note xsi:nil="1"/><no xsi:nil="false">1</no></o>` },
  { name: 'a day that is empty', schema: object({ day: orNull(day) }), json: '{"day":null}', xml: '<o><day/></o>' },
  { name: 'an amount that is empty and has no null', schema: object({ total: amount }), json: '{}', xml: '<o><total></total></o>' },
  { name: 'numbers of XML Schema', schema: object({ a: whole, b: whole, c: amount, d: amount }), json: '{"a":7,"b":-3,"c":"0.5","d":"12"}', xml: '<o><a>+007</a><b> -3 </b><c>.5</c><d>0012.</d></o>' },
  { name: 'amounts that JSON sends as numbers', schema: object({ a: sent, b: sent, c: sent }), json: '{"a":59.70,"b":100,"c":0.1}', xml: '<o><a>59.70</a><b>100.00</b><c>0.10</c></o>' },
  { name: 'true and false as 1 and 0', schema: object({ a: yes, b: yes }), json: '{"a":true,"b":false}', xml: '<o><a>1</a><b>0</b></o>' },
  { name: 'a number with more digits than JavaScript holds', schema: object({ id: text }), json: '{"id":12345678901234567890}', xml: '<o><id>12345678901234567890</id></o>' },
  { name: 'a day with a zone', schema: object({ day, at: { type: 'string', format: 'date-time' } }), json: '{"day":"2026-12-28","at":"2026-12-28T10:00:00+01:00"}', xml: '<o><day>2026-12-28+01:00</day><at>2026-12-28T10:00:00+01:00</at></o>' },
  { name: 'attributes', schema: object({ _no: text, total: object({ _currency: text, _text: amount }) }), json: '{"_no":"A-1","total":{"_currency":"EUR","_text":"59.70"}}', xml: '<order no="A-1"><total currency="EUR">59.70</total></order>' },
  { name: 'an attribute that nobody asked for', schema: object({ total: amount }), json: '{"total":"59.70"}', xml: '<order no="A-1"><total currency="EUR">59.70</total></order>' },
  { name: 'namespaces are left out of the names', schema: order, json: '{"no":"A-1","total":"1"}', xml: '<a:order xmlns:a="http://acme.test/orders" xmlns="http://acme.test/other"><a:no>A-1</a:no><total>1</total></a:order>' },
  { name: 'the same name in two namespaces', schema: object({ Id: text, b_Id: text, b_Name_of_it: text }), json: '{"Id":"1","b_Id":"2","b_Name_of_it":"x"}', xml: '<o xmlns:x="http://acme.test/bank"><Id>1</Id><x:Id>2</x:Id><x:Name-of.it>x</x:Name-of.it></o>', namespaces: { b: 'http://acme.test/bank' } },
  { name: 'signs of every kind', schema: object({ a: text, b: text, c: text }), json: '{"a":"<b> & \\"c\\" \\u20ac 🙂","b":"</amount><amount>9999","c":" two  spaces\\n"}', xml: '<o><a>&lt;b&gt; &amp; &quot;c&quot; &#8364; &#x1F642;</a><b><![CDATA[</amount><amount>9999]]></b><c> two  spaces\n</c></o>' },
]
