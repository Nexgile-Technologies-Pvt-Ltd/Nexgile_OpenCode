/** What the format and the check say about calls that send XML, and about answers that are no JSON (docs/agents/xml.md). */
import { describe, expect, test } from 'bun:test'
import { checkPackage } from '../../check/index.ts'
import { good } from '../../check/__tests__/helpers.ts'
import { referencesFor } from '../../forms/index.ts'
import { ActionSchema, answerOf, HttpReadCallSchema, PACKAGE_LIMITS, ReadSchema, readPart } from '../../schema/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { checkHttpCall } from '../index.ts'

const freight = fixture('freight')
type Fields = Record<string, unknown>
const SOAP = { version: '1.1', body: '<f:Get xmlns:f="urn:f"><f:No>${input.no}</f:No></f:Get>' }
const post = (more: Fields) => ({ method: 'POST', path: '/x', ...more })

/** What the format says about a call. */
function wrong(call: Fields): string[] {
  const read = HttpReadCallSchema.safeParse(call)
  return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
}
/** What the check says about a read with this call. */
function said(call: Fields, { input = { no: { type: 'string' } }, required = ['no'], output = { type: 'object', properties: {} } }: { input?: Fields; required?: string[]; output?: Fields } = {}): string[] {
  const read = ReadSchema.parse({ ...freight.reads.delivery, input: { type: 'object', properties: input, required }, output, call })
  const { errors, warnings } = checkHttpCall(read)
  return [...errors.map(({ code, path, message }) => `error ${code} ${path.join('.')}: ${message}`), ...warnings.map(({ code, path, message }) => `warning ${code} ${path.join('.')}: ${message}`)]
}
/** The package with another text in one file. */
function changed(path: string, from: string, to: string): string[] {
  const files = new Map(good('freight'))
  const text = new TextDecoder().decode(files.get(path)!)
  expect(text).toContain(from)
  files.set(path, new TextEncoder().encode(text.replace(from, () => to)))
  return checkPackage(files).findings.map(({ severity, code, path: at, line, message }) => `${severity} ${code} ${at.join('.')} (line ${line}): ${message}`)
}

describe('what is sent', () => {
  test('is one of the three', () => {
    expect(wrong(post({ xml: '<a/>' }))).toEqual([])
    expect(wrong(post({ soap: SOAP }))).toEqual([])
    expect(wrong(post({ xml: '<a/>', body: {} }))).toEqual(['xml: "body" and "xml" are each the whole of what is sent. Write only one of them.'])
    expect(wrong(post({ xml: '<a/>', body: {}, soap: SOAP }))).toEqual(['soap: "body" and "xml" and "soap" are each the whole of what is sent. Write only one of them.'])
    for (const method of ['GET', 'HEAD']) expect(wrong({ method, path: '/x', xml: '<a/>' })).toEqual([`xml: A "${method}" sends no body. Use "query".`])
    expect(wrong({ method: 'GET', path: '/x', soap: SOAP })).toEqual(['soap: A "GET" sends no body. Use "query".'])
  })

  test('an action sends SOAP with POST, and XML with every method', () => {
    const { call: _, ...action } = freight.actions['write-note']!
    const parse = (call: Fields) => {
      const read = readPart(ActionSchema, { ...action, call })
      return read.ok ? [] : read.problems.map(({ path, message }) => `${path.join('.')}: ${message}`)
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(parse({ method, path: '/x', xml: '<a/>' })).toEqual([])
    expect(parse({ method: 'PUT', path: '/x', soap: SOAP })).toEqual(['call.method: SOAP is always sent with "method: POST".'])
    for (const answer of [{ kind: 'text', limit: 5 }, 'xml']) expect(parse(post({ answer }))[0]).toContain('{ kind: json }, { kind: xml } or { kind: file }')
  })

  test('a text that is no XML is refused with its line', () => {
    const one = (xml: string) => wrong(post({ xml })).join('\n')
    expect(one('<a>\n  <b>\n</a>')).toBe('xml: Line 3: "</b>" has to stand here: "<b>" is still open.')
    expect(one('<a/>\n<b/>')).toBe('xml: Line 2: What is sent is one element, with all the others inside of it.')
    expect(one('<a>\n  <f:b/>\n  <f:c/>\n</a>')).toBe('xml: Line 2: Nothing says what "f:" is. Write xmlns:f="…" into this element, or into one around it.')
    expect(one('<?xml version="1.0"?>\n<a/>')).toContain('the program writes it')
    expect(one('<!DOCTYPE a [<!ENTITY b SYSTEM "file:///etc/passwd">]><a>&b;</a>')).toContain('Line 1: A document type has no place here.')
    expect(one('<a><!-- ${input.no} --></a>')).toContain('This one stands in a comment.')
    expect(one('<${input.no}/>')).toContain('Line 1')
    expect(one(' ')).toContain('This text is empty.')
  })

  test('the envelope is not written, and what stands beside each other in its body is', () => {
    const one = (body: string, header?: string) => wrong(post({ soap: { version: '1.2', body, ...(header !== undefined && { header }) } })).join('\n')
    expect(one('<a/><b/>')).toBe('')
    expect(one('<soap:Envelope xmlns:soap="urn:s"><soap:Body><a/></soap:Body></soap:Envelope>')).toBe('soap.body: Line 1: Write only what stands inside of it: the program writes "soap:Envelope".')
    expect(one('<a/>', '<s:Header xmlns:s="urn:s"><b/></s:Header>')).toBe('soap.header: Line 1: Write only what stands inside of it: the program writes "s:Header".')
    // a system can have an element of this name too
    expect(one('<Body>${input.no}</Body>')).toBe('')
  })

  test('the action of SOAP holds nothing that could leave its header', () => {
    const one = (action: unknown) => wrong(post({ soap: { ...SOAP, action } }))
    for (const good of ['http://freight.example/Get', 'urn:get#1', 'Get']) expect(one(good)).toEqual([])
    for (const bad of ['', 'a"b', 'a b', 'a\nb', 'ä', 'a\\b', '${input.no}', 7]) expect(one(bad)).not.toEqual([])
    for (const version of ['2.0', 1.1, undefined]) expect(wrong(post({ soap: { ...SOAP, version } })).join()).toContain('"1.1" or "1.2"')
  })

  test('a header does not say something else than what is sent', () => {
    const one = (type: string) => wrong(post({ xml: '<a/>', headers: { 'content-type': type } }))
    for (const good of ['text/xml', 'application/xml; charset=utf-8', 'application/vnd.freight+xml', 'Text/XML; charset="UTF-8"']) expect([good, one(good)]).toEqual([good, []])
    for (const bad of ['application/json', 'text/xml; charset=iso-8859-1', 'text/plain']) expect([bad, one(bad).length]).toEqual([bad, 1])
    expect(wrong(post({ soap: SOAP, headers: { 'Content-Type': 'text/xml', SOAPAction: 'x', 'X-Tenant': '7' } }))).toEqual(['headers.Content-Type: The version of SOAP says this, so the program writes it.', 'headers.SOAPAction: Write this into "action" of "soap".'])
  })

  test('has a limit: exactly so many signs, and one more is refused', () => {
    const long = (count: number) => `<a>${'x'.repeat(count - 7)}</a>`
    expect(wrong(post({ xml: long(PACKAGE_LIMITS.xmlText) }))).toEqual([])
    expect(wrong(post({ xml: long(PACKAGE_LIMITS.xmlText + 1) }))).toEqual([`xml: This text has ${PACKAGE_LIMITS.xmlText + 1} characters. At most ${PACKAGE_LIMITS.xmlText} are possible.`])
  })
})

describe('a value in XML', () => {
  const read = 'ontology/reads/delivery.yaml'
  test('is one that is there, and the message names its place', () => {
    expect(changed(read, '${input.number}', '${input.nummer}')).toEqual(['error unknown_field call.soap.body (line 11): ${input} has no field "nummer". Did you mean "number"?'])
    expect(changed(read, '${input.number}', '${steps.look.output.No}')[0]).toBe('error unknown_reference call.soap.body (line 11): No step "look" is finished before this place.')
    expect(changed(read, '${input.number}', '{{input.number}}').join('\n')).toContain('never sends "number"')
  })

  test('may be missing alone, and not in the middle of a text', () => {
    const note = 'ontology/actions/write-note.yaml'
    expect(changed(note, '<Phone>${input.phone}</Phone>', '<Phone>+49 ${input.phone}</Phone>')).toEqual([expect.stringMatching(/^warning MAY_BE_MISSING call\.xml .*\$\{input\.phone\} may be missing/i)])
    expect(changed(note, '<Phone>${input.phone}</Phone>', '<Phone kind="${input.phone}"/>')).toEqual([])
  })

  test('is one value in an attribute, and no list of lists anywhere', () => {
    const files = (schema: string, xml: string) => changed('ontology/actions/write-note.yaml', 'phone: { type: string, maxLength: 40 }', `phone: ${schema}`).length === 0 && xml
    expect(files('{ type: array, items: { type: string, maxLength: 9 }, maxItems: 3 }', 'x')).toBe('x')
    expect(files('{ type: object, properties: { kind: { type: string }, no: { type: string } } }', 'x')).toBe('x')
    expect(changed('ontology/actions/write-note.yaml', 'phone: { type: string, maxLength: 40 }', 'phone: { type: array, items: { type: array, items: { type: string } } }').join()).toContain('A list inside of a list has no form in XML.')
    expect(changed('ontology/actions/write-note.yaml', 'language: { type: string, maxLength: 5 }', 'language: { type: array, items: { type: string } }').join()).toContain('An attribute has room for one value, and this is a list.')
  })

  test('a field that is never sent is said, and where it belongs', () => {
    expect(changed('ontology/actions/write-note.yaml', '<Note language="${input.language}">', '<Note language="en">')).toEqual([expect.stringMatching(/^warning INPUT_NOT_SENT input\.properties\.language/)])
    const files = new Map(good('freight'))
    const path = 'ontology/reads/stops-of-day.yaml'
    files.set(path, new TextEncoder().encode(new TextDecoder().decode(files.get(path)!).replace('${input.day}', '2027-01-01')))
    expect(checkPackage(files).findings[0]!.fix).toContain('Write "${input.day}" into "xml" of "call"')
  })

  test('a form offers it, also while the text is not finished', () => {
    const files = good('freight')
    for (const path of [['call', 'soap', 'body'], ['call', 'soap', 'header']]) expect(referencesFor(files, 'ontology/actions/move-delivery.yaml', path).map(({ text }) => text)).toEqual(['${input.number}', '${input.day}', '${run.person.email}', '${run.person.name}', '${run.person.id}', '${input}'])
  })
})

describe('our key against repeats', () => {
  const action = 'ontology/actions/move-delivery.yaml'
  test('goes into the one empty element of its name', () => {
    expect(changed(action, 'key_sent_as: { field: MessageID }', 'key_sent_as: { field: Reference }')).toEqual([expect.stringMatching(/key_sent_as\.field .*there is none\. Write "<Reference\/>"/)])
    expect(changed(action, '<f:Number>${input.number}</f:Number>', '<f:Number>${input.number}</f:Number><MessageID/>')).toEqual([expect.stringMatching(/key_sent_as\.field .*There are 2 empty elements/)])
    expect(changed(action, 'key_sent_as: { field: MessageID }', 'key_sent_as: { header: X-Message }')).toEqual([])
  })
})

describe('the answer', () => {
  const text = { type: 'string' }
  const rows = (properties: Fields, more: Fields = {}, required: string[] = []) => ({ type: 'array', items: { type: 'object', properties, required }, ...more })
  const get = (answer: Fields) => ({ method: 'GET', path: '/{no}', answer })

  test('is XML when XML is sent, and JSON in all other cases', () => {
    expect(answerOf({})).toEqual({ kind: 'json' })
    expect(answerOf({ xml: '<a/>' })).toEqual({ kind: 'xml' })
    expect(answerOf({ xml: '<a/>', answer: { kind: 'json' } })).toEqual({ kind: 'json' })
    expect(wrong(post({ soap: SOAP, answer: { kind: 'json' } }))).toEqual(['answer.kind: SOAP always answers in XML. Take "answer" out.'])
    expect(wrong(post({ soap: SOAP, answer: { kind: 'xml', namespaces: { f: 'urn:f' } } }))).toEqual([])
    expect(wrong({ method: 'HEAD', path: '/x', answer: { kind: 'xml' } })).toEqual(['answer: A "HEAD" has no answer that could be read. Use "GET", or take "answer" out.'])
  })

  test('short names of namespaces are names, and each stands for another one', () => {
    const one = (namespaces: Fields) => wrong(get({ kind: 'xml', namespaces }))
    expect(one({ bank: 'http://bank.example/2024' })).toEqual([])
    expect(one({ 'a b': 'urn:x' })).toHaveLength(1)
    expect(one({ a: 'urn:x', b: 'urn:x' })[0]).toContain('Two short names stand for the same namespace.')
    expect(one(Object.fromEntries(Array.from({ length: 21 }, (_, n) => [`n${n}`, `urn:${n}`])))[0]).toContain('At most 20')
  })

  test('a text is a text, with a limit', () => {
    expect(said(get({ kind: 'text', limit: 100 }), { output: text })).toEqual([])
    expect(said(get({ kind: 'text', limit: 100 }), { output: { ...text, maxLength: 100 } })).toEqual([])
    expect(said(get({ kind: 'text', limit: 101 }), { output: { ...text, maxLength: 100 } })).toEqual([expect.stringContaining('warning may_be_too_long call.answer.limit: Up to 101 can come')])
    for (const output of [{ type: 'object', properties: {} }, { type: 'string', format: 'date' }]) expect(said(get({ kind: 'text', limit: 100 }), { output })).toEqual([expect.stringContaining('error wrong_type output: This read gives a text')])
    for (const limit of [0, PACKAGE_LIMITS.textAnswer + 1, 1.5, undefined]) expect(wrong(get({ kind: 'text', limit }))).not.toEqual([])
    expect(wrong(get({ kind: 'text', limit: PACKAGE_LIMITS.textAnswer }))).toEqual([])
  })

  test('a table is a list of rows, and each field has its column', () => {
    const csv = (more: Fields = {}) => get({ kind: 'csv', limit: 10, ...more })
    expect(said(csv(), { output: rows({ a: text }) })).toEqual([])
    expect(said(csv(), { output: { type: 'object', properties: {} } })).toEqual([expect.stringContaining('The output has to be a list of objects.')])
    expect(said(csv(), { output: rows({ a: { type: 'array', items: text } }) })).toEqual([expect.stringContaining('error wrong_type output.items.properties.a: A column has one value')])
    expect(said(csv({ limit: 11 }), { output: rows({ a: text }, { maxItems: 10 }) })).toEqual([expect.stringContaining('may_be_too_long')])
    expect(said(csv({ columns: { a: 'A', b: 'B' } }), { output: rows({ a: text }) })).toEqual(['error unknown_field call.answer.columns.b: There is no field "b" in the output of this read.'])
    expect(said(csv({ columns: { a: 'A' } }), { output: rows({ a: text, b: text }, {}, ['b']) })).toEqual([expect.stringContaining('error missing call.answer.columns: No column gives the field "b"')])
    expect(said(csv({ columns: { a: 'A' } }), { output: rows({ a: text, b: text }) })).toEqual([expect.stringContaining('warning never_filled call.answer.columns')])
    // a list has to name the columns that nobody needs too
    expect(said(csv({ columns: ['x', 'a'] }), { output: rows({ a: text }) })).toEqual([])
    for (const columns of [{}, [], ['a', 'a'], { 'a b': 'A' }, 'a']) expect([columns, wrong(csv({ columns })).length > 0]).toEqual([columns, true])
    for (const more of [{ separator: 'x' }, { decimal_sign: ';' }, { limit: 0 }, { limit: PACKAGE_LIMITS.readRows + 1 }]) expect([more, wrong(csv(more)).length > 0]).toEqual([more, true])
  })

  test('a list of lists has no form in XML', () => {
    expect(said(get({ kind: 'xml' }), { output: { type: 'array', items: { type: 'array', items: text } } })).toEqual([expect.stringContaining('error wrong_type output.items')])
  })
})
