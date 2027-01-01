import { describe, expect, test } from 'bun:test'
import { fitData } from '../../schema/data-check.ts'
import type { DataSchema } from '../../schema/data.ts'
import type { Json } from '../../schema/values.ts'
import { pick, randomFrom } from '../../files/__tests__/random.ts'
import { elementOf, emptyElements, fillTemplate, piecesWithReferences, qualifiedName, readingXml, readTemplate, readXml, valueOfXml, XmlValueError, type XmlElement, type XmlValueOptions } from '../index.ts'
import { ANSWERS } from './answers.ts'

const rootOf = (text: string): XmlElement => {
  const read = readXml(text)
  if (!read.ok) throw new Error(`${read.why} in line ${read.line}: ${text.slice(0, 200)}`)
  return read.root
}
const valueOf = (text: string, schema: DataSchema | null = null, options?: XmlValueOptions) => valueOfXml(rootOf(text), schema, options)
const templateOf = (text: string) => {
  const read = readTemplate(text)
  if (!read.ok) throw new Error(read.problem.message)
  return read.elements
}
const filled = (text: string, input: Json, key?: { name: string; value: string }) => fillTemplate(templateOf(text), input, key && { key })

describe('an answer in XML', () => {
  test('there are 30 made-up answers', () => expect(ANSWERS).toHaveLength(30))
  test.each(ANSWERS.map((one) => [one.name, one] as const))('gives the same as in JSON: %s', (_, { schema, json, xml, namespaces }) => {
    const inJson = fitData(schema, JSON.parse(json, (_name, value: unknown, context?: { source: string }) => (typeof value === 'number' && !Number.isSafeInteger(value) && Number.isInteger(value) ? context!.source : value)))
    const inXml = fitData(schema, valueOf(xml, schema, namespaces && { namespaces }))
    expect(inJson.ok ? [] : inJson.problems).toEqual([])
    expect(inXml).toEqual(inJson)
  })

  test('without a shape, what stands there twice is a list, and an attribute has "_" in front', () => {
    expect(valueOf('<o a="1"><b>x</b><b>y</b><c d="2">z</c><e/></o>')).toEqual({ _a: '1', b: ['x', 'y'], c: { _d: '2', _text: 'z' }, e: '' })
  })
  test('several where one was expected is a list, so whoever compares it says so', () => {
    const schema: DataSchema = { type: 'object', properties: { no: { type: 'string' } } }
    expect(fitData(schema, valueOf('<o><no>1</no><no>2</no></o>', schema)).ok).toBe(false)
  })
  test('a value that does not fit stays what it is, and is never guessed', () => {
    const schema: DataSchema = { type: 'object', properties: { a: { type: 'integer' }, b: { type: 'boolean' }, c: { type: 'string', format: 'decimal' }, d: { type: 'integer' }, e: { type: 'string', format: 'decimal' } } }
    expect(valueOf('<o><a>1.5</a><b>yes</b><c>1.234,56</c><d>12345678901234567890</d><e>1.23456789</e></o>', schema)).toEqual({ a: '1.5', b: 'yes', c: '1.234,56', d: '12345678901234567890', e: '1.23456789' })
  })
  test.each([
    ['1.5E3', '1500'], ['1.5e-3', '0.0015'], ['-12.5E+1', '-125'], ['0E0', '0'], ['.5e1', '5'], ['12e-1', '1.2'], ['1e2', '100'], ['+1.25E1', '12.5'], ['-0E-7', '0.000000'],
    // no number that an amount can hold, or none at all: the check of the answer says so
    ['1E-7', '0.0000001'], ['1E400', '1E400'], ['INF', 'INF'], ['NaN', 'NaN'], ['E5', 'E5'], ['1E', '1E'], ['1.5E3.5', '1.5E3.5'],
  ] as const)('a number with an exponent, as the kind xs:double writes it: %s', (text, value) => {
    expect(valueOf(`<a>${text}</a>`, { type: 'string', format: 'decimal' })).toBe(value)
    // a text is not looked at: it can be the number of an article
    expect(valueOf(`<a>${text}</a>`, { type: 'string' })).toBe(text)
  })
  test('names that an object has by itself are fields like others', () => {
    const value = valueOf('<o><__proto__><x>1</x></__proto__><constructor>2</constructor></o>') as Record<string, Json>
    expect(Object.keys(value)).toEqual(['__proto__', 'constructor'])
    expect(({} as { x?: unknown }).x).toBeUndefined()
  })
})

describe('names inside of a value, as a WSDL file has them', () => {
  const FILE = '<a xmlns="urn:one" xmlns:p="urn:two"><b type="p:Order"/><c xmlns="" xmlns:p="urn:three"><d/></c><e/></a>'
  test('the prefix counts at the place where the value stands', () => {
    const read = readXml(FILE, { keepSpaces: true })
    if (!read.ok) throw new Error(read.why)
    const [b, c, e] = read.root.children
    expect(qualifiedName(b!, 'p:Order')).toEqual({ name: 'Order', space: 'urn:two' })
    expect(qualifiedName(b!, ' Order ')).toEqual({ name: 'Order', space: 'urn:one' })
    expect(qualifiedName(c!.children[0]!, 'p:Order')).toEqual({ name: 'Order', space: 'urn:three' })
    expect(qualifiedName(c!, 'Order')).toEqual({ name: 'Order', space: '' })
    expect(qualifiedName(e!, 'p:Order')).toEqual({ name: 'Order', space: 'urn:two' })
    expect(qualifiedName(e!, 'xml:lang')).toEqual({ name: 'lang', space: 'http://www.w3.org/XML/1998/namespace' })
    expect(qualifiedName(e!, 'q:Order')).toBeNull()
  })
  test('nothing is kept when nobody asks for it', () => expect(rootOf(FILE)).not.toHaveProperty('spaces'))
})

describe('what is refused', () => {
  const million = `<!DOCTYPE lolz [<!ENTITY a "aaaaaaaaaa">${Array.from({ length: 12 }, (_, at) => `<!ENTITY a${at} "${`&a${at - 1 < 0 ? '' : at - 1};`.repeat(10)}">`).join('')}]><lolz>&a11;</lolz>`
  test.each([
    ['an entity from outside', '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>', 'doctype'],
    ['an entity of an entity, a million times', million, 'doctype'],
    ['a document type behind a comment', '<?xml version="1.0"?><!-- x --><!DOCTYPE a><a/>', 'doctype'],
    ['an entity that nobody has named', '<a>&x;</a>', 'not_xml'],
    ['a page', '<html><body><br></body></html>', 'not_xml'],
    ['more levels than anybody can read', `${'<a>'.repeat(101)}${'</a>'.repeat(101)}`, 'too_large'],
    ['more elements than anybody can hold', `<a>${'<b/>'.repeat(300_001)}</a>`, 'too_large'],
  ])('%s', (_, text, why) => {
    const before = performance.now()
    expect(readXml(text)).toMatchObject({ ok: false, why })
    expect(performance.now() - before).toBeLessThan(1_000)
  })
  test('thousands of prefixes on every level cost no time', () => {
    const names = Array.from({ length: 5_000 }, (_, at) => `xmlns:p${at}="urn:${at}"`).join(' ')
    const before = performance.now()
    expect(readXml(`<a ${names}>${'<b xmlns:q="urn:q"><q:c/></b>'.repeat(50_000)}</a>`).ok).toBe(true)
    expect(performance.now() - before).toBeLessThan(2_000)
  })
})

describe('what is sent as XML', () => {
  const ORDER = `
    <o:Order xmlns:o="http://acme.test/orders" kind="\${input.kind}">
      <!-- the number that the shop gave -->
      <o:No>\${input.no}</o:No>
      <o:Note>For \${input.name} &amp; others</o:Note>
      <o:Line>\${input.lines}</o:Line>
      <o:RequestId/>
    </o:Order>`

  test('each value stands in its place, and what has no value is left out', () => {
    expect(filled(ORDER, { no: 'A-1', name: 'Ann', kind: 'late', lines: [{ Sku: 'x', Count: 1 }, { Sku: 'y', Count: 2 }] })).toBe(
      '<o:Order xmlns:o="http://acme.test/orders" kind="late"><o:No>A-1</o:No><o:Note>For Ann &amp; others</o:Note><o:Line><o:Sku>x</o:Sku><o:Count>1</o:Count></o:Line><o:Line><o:Sku>y</o:Sku><o:Count>2</o:Count></o:Line><o:RequestId/></o:Order>',
    )
    expect(filled(ORDER, { name: 'Ann' })).toBe('<o:Order xmlns:o="http://acme.test/orders"><o:Note>For Ann &amp; others</o:Note><o:RequestId/></o:Order>')
    expect(filled(ORDER, { name: 'Ann', no: '', lines: [] })).toContain('<o:No/>')
  })
  test('our key stands in the empty element of its name', () => {
    expect(filled(ORDER, { name: 'Ann' }, { name: 'RequestId', value: 'k-1&2' })).toContain('<o:RequestId>k-1&amp;2</o:RequestId>')
    expect(emptyElements(templateOf(ORDER), 'RequestId')).toHaveLength(1)
    expect(emptyElements(templateOf(ORDER), 'No')).toHaveLength(0)
  })
  test.each([
    ['another element', '</o:No><o:No>9999'], ['the end of a CDATA section', ']]>'], ['the end of an attribute', '" admin="true'], ['a comment', '<!-- x -->'], ['an entity', '&lt;&#60;&x;'],
    ['a reference', '${input.name}'], ['signs of every kind', 'ä € 🙂 שלום \u202e \t \n \r\n x'], ['spaces at the ends', '  x  '],
  ])('a value stays a value: %s', (_, value) => {
    const { root } = { root: rootOf(filled('<a b="${input.v}"><c>${input.v}</c><d>- ${input.v}</d></a>', { v: value })) }
    expect(root.attributes).toEqual([{ name: 'b', space: '', value }])
    expect(root.children.map(({ name, text, children }) => [name, text, children.length])).toEqual([['c', value, 0], ['d', `- ${value}`, 0]])
  })
  test.each<[string, string, Json, string, XmlValueError['code']]>([
    ['a sign that XML has not', '<a>${input.v}</a>', { v: 'x\u0000y' }, 'The value for "a" has a sign in it that XML cannot hold.', 'wrong_value'],
    ['half of a sign', '<a b="${input.v}"/>', { v: '\ud800' }, 'The value for the attribute "b" has a sign in it that XML cannot hold.', 'wrong_value'],
    ['an object in an attribute', '<a b="${input.v}"/>', { v: { x: 1 } }, 'In the attribute "b" stands an object, and it has room for one value.', 'wrong_value'],
    ['a list in a text', '<a>x ${input.v}</a>', { v: [1] }, '"a": ${input.v} is a list or an object, and cannot be written into a text.', 'wrong_value'],
    ['a list in a list', '<a>${input.v}</a>', { v: [[1]] }, '"a": a list inside of a list has no form in XML.', 'wrong_value'],
    ['a field that is no name', '<a>${input.v}</a>', { v: { '1 x': 1 } }, 'The field "1 x" cannot be the name of an element.', 'wrong_value'],
    ['a missing value beside others', '<a>x ${input.v}</a>', {}, '"a": ${input.v} is missing.', 'missing'],
  ])('is not sent: %s', (_, template, input, message, code) => {
    let error: unknown
    try { filled(template, input) } catch (thrown) { error = thrown }
    expect(error).toBeInstanceOf(XmlValueError)
    expect([(error as XmlValueError).message, (error as XmlValueError).code]).toEqual([message, code])
  })
  test('what an object says goes there and comes back the same', () => {
    const random = randomFrom(39)
    const words = ['', 'x', ' a b ', '<&>"\'', ']]>', 'ä€🙂', '0', 'line\nline', '\r']
    const made = (level: number): Json => {
      const names = ['a', 'b', 'c_d', '_id', '_x'].filter(() => random(3) > 0)
      return Object.fromEntries(names.map((name) => [name, name.startsWith('_') || level > 3 || random(3) === 0 ? pick(random, words) : random(2) === 0 ? { ...(made(level + 1) as object), end: 'x' } : [pick(random, words), pick(random, words)]]))
    }
    for (let round = 0; round < 500; round++) {
      const value = { ...(made(0) as object), end: 'x' }
      expect(valueOf(elementOf('p:root', value, ' xmlns:p="urn:p"'))).toEqual(value)
    }
  })
})

describe('a template that is wrong is refused with its place', () => {
  test.each([
    ['nothing', ' ', 'There is no element here.', 0],
    ['a text alone', '<a/> x', 'This text stands outside of every element.', 5],
    ['a reference as a name', '<${input.x}/>', 'A value can only be the text of an element or of an attribute. This one stands in the name of an element.', 0],
    ['a reference in a comment', '<a><!-- ${input.x} --></a>', 'A value can only be the text of an element or of an attribute. This one stands in a comment.', 8],
    ['a reference in a CDATA section', '<a><![CDATA[${input.x}]]></a>', 'A value can only be the text of an element or of an attribute. This one stands in a CDATA section.', 12],
    ['a reference as a namespace', '<a xmlns="${input.x}"/>', 'A value can only be the text of an element or of an attribute. This one stands in the name of a namespace.', 10],
    ['a sign that is not escaped', '<a>x & y</a>', 'Write "&amp;" for a "&" in XML.', 5],
    ['an entity', '<a>&nbsp;</a>', 'XML does not know "&nbsp;". Write the sign itself.', 3],
    ['an end that is missing', '<a><b></b>', '"<a>" has no end.', 0],
    ['ends that cross', '<a><b></a></b>', '"</b>" has to stand here: "<b>" is still open.', 6],
    ['an end without a beginning', '<a/></b>', 'This ends an element that never began.', 4],
    ['an attribute twice', '<a b="1" b="2"/>', 'The attribute "b" stands here twice.', 9],
    ['an attribute without quotes', '<a b=1/>', 'This is no element of XML. Write "&lt;" for a "<" in a text, and each attribute as name="value".', 0],
    ['a head', '<?xml version="1.0"?><a/>', 'Leave out "<?xml … ?>": the program writes it.', 0],
    ['a document type', '<!DOCTYPE a><a/>', 'A document type has no place here.', 0],
  ])('%s', (_, text, message, from) => expect(readTemplate(text)).toEqual({ ok: false, problem: { message, from } }))

  test('the prefixes that nobody has named are told', () => {
    expect(readTemplate('<a:b xmlns:a="urn:a" c:d="1"><e:f/><xml:g/></a:b>')).toMatchObject({ ok: true, unknown: [{ name: 'c', from: 0 }, { name: 'e', from: 29 }] })
  })
  test('the places of the references', () => {
    const text = '<a b="${input.x}" c="- ${input.y}"><d> ${input.z} </d><e>x ${input.z}</e></a>'
    const pieces = piecesWithReferences(templateOf(text))
    expect(pieces.map(({ text, isAlone, isAttribute }) => [text, isAlone, isAttribute])).toEqual([['${input.x}', true, true], ['- ${input.y}', false, true], ['${input.z}', true, false], ['x ${input.z}', false, false]])
    for (const piece of pieces) expect(text.slice(piece.from).startsWith(piece.text)).toBe(true)
  })
})

test('two long texts that are read in turns do not disturb each other', () => {
  const long = (name: string, count: number): string => `<${name}>${Array.from({ length: count }, (_, index) => `<one><${name}-name>${name} ${index}</${name}-name></one>`).join('\n')}</${name}>`
  const all = [['a', 7_000], ['some-longer-name', 5_100]] as const
  const reading = all.map(([name, count]) => ({ name, count, work: readingXml(long(name, count)), steps: 0, read: null as ReturnType<typeof readXml> | null }))
  while (reading.some(({ read }) => read === null)) {
    for (const one of reading) {
      if (one.read !== null) continue
      const step = one.work.next()
      if (step.done) one.read = step.value
      else one.steps++
    }
  }
  for (const { name, count, steps, read } of reading) expect([name, steps > 4, read?.ok && read.root.children.length, read?.ok && read.root.children.at(-1)!.children[0]!.text]).toEqual([name, true, count, `${name} ${count - 1}`])
})
