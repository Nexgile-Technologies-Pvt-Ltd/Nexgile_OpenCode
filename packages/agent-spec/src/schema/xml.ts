/**
 * What a call over HTTP sends as XML, and answers that are no JSON, for systems of other days (docs/agents/xml.md). A call without one of these
 * fields sends and reads JSON.
 */
import { z } from 'zod'
import { isElement, readTemplate, type TemplateElement } from '../xml/template.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { FieldNameSchema, text } from './text.ts'
import { TemplateSchema } from './values.ts'

const line = (max: number) => text({ max, lines: 'one' })
const localName = (tag: string): string => tag.slice(tag.indexOf(':') + 1)
/** What the program writes around the body of a SOAP call. */
const ENVELOPE = new Set(['Envelope', 'Header', 'Body'])

/** A form knows by it that a text is XML. */
export const XML_PATTERN = String.raw`^\s*<`

/** A text in XML with references in it. `isWhole`: all of what is sent, so it is one element. */
function xmlText(isWhole: boolean) {
  return text({ max: PACKAGE_LIMITS.xmlText }).meta({ pattern: XML_PATTERN }).superRefine((value, ctx) => {
    const read = readTemplate(value)
    const say = (message: string, from: number) => ctx.addIssue({ code: 'custom', message: `Line ${value.slice(0, from).split('\n').length}: ${message}` })
    if (!read.ok) {
      say(read.problem.message, read.problem.from)
      return
    }
    const [first, second] = read.elements as [TemplateElement, TemplateElement?]
    for (const { name, from } of read.unknown) say(`Nothing says what "${name}:" is. Write xmlns:${name}="…" into this element, or into one around it.`, from)
    if (isWhole && second) say('What is sent is one element, with all the others inside of it.', second.from)
    if (!isWhole && ENVELOPE.has(localName(first.tag)) && first.content.some(isElement)) say(`Write only what stands inside of it: the program writes "${first.tag}".`, first.from)
  })
}

export const XmlSchema = xmlText(true)
  .describe('What is sent as XML, in place of "body": one element. A field of the input stands where its value belongs: "<No>${input.no}</No>". Without a value, the element is left out. The answer is XML too, unless "answer" says something else.')
  .meta({ id: 'Xml' })

export const SOAP_VERSIONS = ['1.1', '1.2'] as const
export const SoapSchema = z
  .strictObject({
    version: z.enum(SOAP_VERSIONS, { error: 'Write the version of SOAP in quotes: "1.1" or "1.2".' }).describe('The version of SOAP, in quotes. The WSDL file says it: "1.1" for schemas.xmlsoap.org/wsdl/soap/, "1.2" for wsdl/soap12/.'),
    action: line(PACKAGE_LIMITS.value)
      .regex(/^[!#-[\]-~]+$/, { error: 'This is the address or the name that the WSDL file calls "soapAction". It has no spaces and no quotes, and nothing is filled in.' })
      .refine((value) => !value.includes('${'), { error: 'This has a fixed value. What comes from an input cannot stand here.' })
      .describe('What the WSDL file calls "soapAction". Left out when it is empty there.')
      .optional(),
    header: xmlText(false).describe('What stands inside of "Header", without the sign-in: the connection has that.').optional(),
    body: xmlText(false).describe('What stands inside of "Body". A field of the input stands where its value belongs: "<No>${input.no}</No>". The program writes the envelope.'),
  })
  .describe('What is sent with SOAP, in place of "body". The answer is what stands inside of "Body" there, and an error of SOAP is an error of the call.')
  .meta({ id: 'Soap' })
export type Soap = z.infer<typeof SoapSchema>

const PREFIX = /^[A-Za-z][A-Za-z0-9]{0,19}$/
const namespaces = z
  .record(z.string().regex(PREFIX, { error: 'A short name has only letters and digits, and begins with a letter: "bank".' }), line(PACKAGE_LIMITS.value))
  .refine((value) => Object.keys(value).length <= PACKAGE_LIMITS.conditions, { error: `At most ${PACKAGE_LIMITS.conditions} of them are possible.` })
  .refine((value) => new Set(Object.values(value)).size === Object.keys(value).length, { error: 'Two short names stand for the same namespace.' })
  .describe('Only for elements of the same name in two namespaces: a short name for a namespace. { bank: "http://bank.example/2024" } makes the field "bank_Id" of an "Id" there. Without it, the namespace of an element says nothing.')
  .optional()

const JsonAnswerSchema = z.strictObject({ kind: z.literal('json').describe('JSON. This is so without "answer" too, unless the call sends XML.') })
const XmlAnswerSchema = z.strictObject({ kind: z.literal('xml').describe('XML. The names of the elements are the fields of the output, an attribute has "_" in front of its name.'), namespaces })
const TextAnswerSchema = z.strictObject({
  kind: z.literal('text').describe('A text as it is, such as a log or a letter. The output is a text.'),
  limit: z.int().min(1).max(PACKAGE_LIMITS.textAnswer).describe('The most characters. What comes after them is left out, and the answer says so.'),
})
const CsvAnswerSchema = z.strictObject({
  kind: z.literal('csv').describe('A table as a text: a row in each line. The output is a list with an object for each row.'),
  separator: z.enum([',', ';', '|', 'tab']).describe('What stands between two values. A comma when nothing is written.').optional(),
  columns: z
    .union(
      [
        z.record(FieldNameSchema, line(200)).refine((value) => Object.keys(value).length > 0, { error: 'Name at least one column.' }),
        z.array(FieldNameSchema).min(1).max(PACKAGE_LIMITS.fields).refine((value) => new Set(value).size === value.length, { error: 'A field stands here twice.' }),
      ],
      { error: 'Name the column for each field: { amount: "Amount (EUR)" }. Or, when the first line is a row already, the fields in the order of the columns: [orderId, amount].' },
    )
    .describe('For each field of the output, the title of its column: { amount: "Amount (EUR)" }. When the first line has no titles but is a row already, a list of the fields in the order of the columns. Without "columns", the titles in the first line are the names of the fields.')
    .optional(),
  decimal_sign: z.enum(['.', ',']).describe('What stands in front of the cents. With ",", 1.234,50 is read as 1234.50. A point when nothing is written.').optional(),
  limit: z.int().min(1).max(PACKAGE_LIMITS.readRows).describe('The most rows. What comes after them is left out, and the answer says so.'),
})

const FileAnswerSchema = z.strictObject({
  kind: z.literal('file').describe('A file, such as a PDF. The output is this file: a text with "format: file", or an object with it in the field "file". That can have the fields "name", "type", "size" and "sha256" too.'),
  name: TemplateSchema.describe('What the file is called when the system does not say it: "contract-${input.contractId}.pdf". Without it, the end of the address.').optional(),
})

/** An answer of an action says what was done: a text or a table says nothing that the program could compare. A file is what was made, such as a label. */
export const ActionAnswerSchema = z
  .discriminatedUnion('kind', [JsonAnswerSchema, XmlAnswerSchema, FileAnswerSchema], { error: 'Say how the system answers: { kind: json }, { kind: xml } or { kind: file }.' })
  .describe('How the system answers. Without it: XML when the call sends XML, and JSON in all other cases.')
export const ReadAnswerSchema = z
  .discriminatedUnion('kind', [JsonAnswerSchema, XmlAnswerSchema, TextAnswerSchema, CsvAnswerSchema, FileAnswerSchema], { error: 'Say how the system answers: { kind: json }, { kind: xml }, { kind: text, limit: 20000 }, { kind: csv, limit: 200 } or { kind: file }.' })
  .describe('How the system answers. Without it: XML when the call sends XML, and JSON in all other cases.')
export type HttpAnswer = z.infer<typeof ReadAnswerSchema>
export type XmlAnswer = z.infer<typeof XmlAnswerSchema>
export type CsvAnswer = z.infer<typeof CsvAnswerSchema>
export type TextAnswer = z.infer<typeof TextAnswerSchema>
export type FileAnswer = z.infer<typeof FileAnswerSchema>

interface Call {
  method: string
  headers?: Readonly<Record<string, string>>
  body?: unknown
  xml?: string
  soap?: Soap
  answer?: HttpAnswer
}

/** How the answer of a call is read. */
export const answerOf = ({ xml, soap, answer }: Pick<Call, 'xml' | 'soap' | 'answer'>): HttpAnswer => answer ?? { kind: xml === undefined && soap === undefined ? 'json' : 'xml' }

const XML_TYPE = /^(?:application|text)\/(?:[\w.+-]+\+)?xml\s*(?:;\s*charset\s*=\s*"?utf-8"?\s*)?$/i

/** What the parts of a call have to do with each other. */
export function checkForms(value: Call, ctx: z.core.$RefinementCtx): void {
  const add = (message: string, ...path: string[]) => ctx.addIssue({ code: 'custom', message, path })
  const { method, headers = {}, xml, soap, answer } = value
  const sends = (['body', 'xml', 'soap'] as const).filter((name) => value[name] !== undefined)
  const isWithoutBody = method === 'GET' || method === 'HEAD'
  for (const name of sends) if (isWithoutBody) add(`A "${method}" sends no body. Use "query".`, name)
  if (sends.length > 1) add(`${sends.map((name) => `"${name}"`).join(' and ')} are each the whole of what is sent. Write only one of them.`, sends.at(-1)!)
  if (soap && !isWithoutBody && method !== 'POST') add('SOAP is always sent with "method: POST".', 'method')
  if (soap && answer && answer.kind !== 'xml') add('SOAP always answers in XML. Take "answer" out.', 'answer', 'kind')
  if (method === 'HEAD' && answer) add('A "HEAD" has no answer that could be read. Use "GET", or take "answer" out.', 'answer')
  for (const [name, type] of Object.entries(headers)) {
    if (soap && /^soapaction$/i.test(name)) add('Write this into "action" of "soap".', 'headers', name)
    if (!/^content-type$/i.test(name)) continue
    if (soap) add('The version of SOAP says this, so the program writes it.', 'headers', name)
    else if (xml !== undefined && !XML_TYPE.test(type)) add('What is sent is XML in UTF-8. Write "application/xml", "text/xml" or a type that ends in "+xml".', 'headers', name)
  }
}
