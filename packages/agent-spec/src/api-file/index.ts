/**
 * The description of our APIs in a form that the programs of others can read (docs/agents/programs-from-the-api.md).
 *
 * A customer gives such a file to a generator for their language, to the gateway of their company or to an automation tool. Each of them reads OpenAPI in
 * another way, and some of them only an older version of it. `forOthers` leaves out what one of them stumbles over and nobody needs, and says what they ask
 * for: groups, and how large a number can be. `old-versions.ts` writes the same in OpenAPI 3.0 and 2.0. `texts.ts` is what a server answers with.
 *
 * Pure: the Runtime and the cloud service make their own file, and both hand it on through here.
 */
import { asOpenApi20, asOpenApi30 } from './old-versions.ts'
import { type ApiFile, eachSchema, everySchema, type Group, isGroup, type Json, type Side } from './shapes.ts'

export { type AskedFile, ApiTexts, groupsOf } from './texts.ts'
export type { ApiFile, Group } from './shapes.ts'

/** The versions in which the file is there. The first one is what comes without a wish. */
export const API_FILE_VERSIONS = ['3.1', '3.0', '2.0'] as const
export type ApiFileVersion = (typeof API_FILE_VERSIONS)[number]

/** Which group an operation is in, by its `operationId`. `runs.list` is in `runs`. */
type GroupOf = (operationId: string) => string

const MOST_EXACT = Number.MAX_SAFE_INTEGER
const MOST_IN_32_BITS = 2_147_483_647
/** What says itself which texts it means. The pattern beside it is long, and not each program can read it. */
const SAID_BY_FORMAT = new Set(['date-time', 'date', 'time', 'uuid', 'email', 'uri', 'ipv4', 'ipv6'])

/** What a sign is called that no generator can make a name of. */
const SIGNS: Readonly<Record<string, string>> = { ' ': 'space', '\t': 'tab', '\n': 'newline', ',': 'comma', ';': 'semicolon', '|': 'pipe' }

const typeOf = (word: Json): string => (Number.isInteger(word) ? 'integer' : typeof word)

/** A list of fixed texts or numbers reads better as one than as so many choices, and a generator makes one type of it and not ten. */
function asOneList(schema: Group): Group {
  const { anyOf, ...rest } = schema
  if (!Array.isArray(anyOf) || anyOf.length < 2) return schema
  const words: Json[] = []
  for (const one of anyOf) {
    if (!isGroup(one)) return schema
    const { type, const: fixed, enum: some, ...more } = one
    if (Object.keys(more).length > 0) return schema
    if (type === 'null') words.push(null)
    else if (fixed !== undefined) words.push(fixed)
    else if (Array.isArray(some)) words.push(...some)
    else return schema
  }
  const isNullable = words.includes(null)
  const [type, ...others] = new Set(words.filter((word) => word !== null).map(typeOf))
  if ((type !== 'string' && type !== 'integer') || others.length > 0) return schema
  return { ...rest, type: isNullable ? [type, 'null'] : type, enum: [...new Set([...words.filter((word) => word !== null), ...(isNullable ? [null] : [])])] }
}

const quoted = (words: readonly Json[]): string => words.map((word) => JSON.stringify(word)).join(', ')
/** What one of several texts is, for a person. */
function textInWords({ const: fixed, enum: some, format, pattern, description }: Group): string {
  const words = fixed === '' ? 'nothing' : fixed !== undefined ? quoted([fixed]) : Array.isArray(some) ? quoted(some) : typeof format === 'string' ? `a text of the format ${format}` : typeof pattern === 'string' ? `a text that fits ${pattern}` : 'another text'
  return typeof description === 'string' ? `${words} (${description.replace(/\.$/, '')})` : words
}
/** Several kinds of texts, such as an id or the word "all". No language has a type for that, and generators make a class of it that nobody can read. Its words say it. */
function asOneText(schema: Group): Group {
  const { anyOf, ...rest } = schema
  if (!Array.isArray(anyOf)) return schema
  const isText = (one: Json): one is Group => isGroup(one) && one.type === 'string' && one.contentEncoding === undefined && one.contentMediaType === undefined
  const texts = anyOf.filter(isText)
  if (texts.length < 2) return schema
  const says = `One of these: ${texts.map(textInWords).join('; ')}.`
  const others = anyOf.filter((one) => !isText(one))
  if (others.some((one) => !isGroup(one) || one.type !== 'null')) return { ...rest, anyOf: [{ type: 'string', description: says }, ...others] }
  return { ...rest, type: others.length > 0 ? ['string', 'null'] : 'string', description: typeof rest.description === 'string' ? `${rest.description} ${says}` : says }
}

/**
 * Something or nothing, as one schema with two types. A generator can take a choice of two for the same thing as another schema that reads the same, and then a
 * number that is always there can be missing in the program that it makes.
 */
function asOneWithNull(schema: Group): Group {
  const { anyOf, ...rest } = schema
  if (!Array.isArray(anyOf) || anyOf.length !== 2) return schema
  const something = anyOf.find((one) => !isGroup(one) || one.type !== 'null')
  if (!anyOf.some((one) => isGroup(one) && one.type === 'null') || !isGroup(something) || typeof something.type !== 'string' || something.const !== undefined) return schema
  return { ...something, ...rest, type: [something.type, 'null'], ...(Array.isArray(something.enum) && { enum: [...something.enum, null] }) }
}

/**
 * A text or a number that is one of some today. A later version can know one more, and most programs that were made from a fixed list break off when it comes. `const`, which
 * says which form something has, stays: a program has to know the form.
 */
function withOpenWords(schema: Group): Group {
  const { enum: values, ...made } = schema
  const words = Array.isArray(values) ? values.filter((value) => value !== null) : []
  if (words.length < 2 || !words.every((value) => typeof value === 'string' || typeof value === 'number')) return schema
  return { ...made, description: [made.description, `Today one of ${words.map((word) => JSON.stringify(word)).join(', ')}.`].filter((part) => part !== undefined).join(' '), 'x-extensible-enum': words }
}

function forTools(schema: Group, side: Side, hasOpenWords: boolean): Group {
  const made = asOneWithNull(asOneText(asOneList(schema)))
  // `\p{L}` is a letter only for a program that reads patterns as a browser does. For the others the whole file is wrong, or the pattern means the letter p
  if (typeof made.pattern === 'string' && (/\\[pP]\{/.test(made.pattern) || SAID_BY_FORMAT.has(made.format as string))) delete made.pattern
  if (isGroup(made.propertyNames)) {
    const { type: _, ...says } = made.propertyNames
    if (Object.keys(says).length === 0) delete made.propertyNames
  }
  // `false` is a schema too, and few programs know that. The length of a list whose places are all named says the same
  if (Array.isArray(made.prefixItems)) {
    if (made.items === false) {
      delete made.items
      made.maxItems = made.prefixItems.length
    }
    made.minItems ??= made.prefixItems.length
  }
  if (made.type === 'integer' || (Array.isArray(made.type) && made.type.includes('integer'))) {
    const [least, most] = [made.minimum, made.maximum]
    // that a number is exact in JavaScript is nothing that somebody has to know
    if (least === -MOST_EXACT) delete made.minimum
    if (most === MOST_EXACT) delete made.maximum
    if (made.format === undefined && made.enum === undefined && (typeof most !== 'number' || most > MOST_IN_32_BITS || typeof least !== 'number' || least < -MOST_IN_32_BITS)) made.format = 'int64'
  }
  if (Array.isArray(made.enum) && made.enum.some((one) => typeof one === 'string' && /^\s+$/.test(one))) made['x-enum-varnames'] = made.enum.map((one) => SIGNS[String(one)] ?? String(one))
  // a later version answers with more fields, and a program that was made today has to go on then
  if (side === 'answer' && made.additionalProperties === false) delete made.additionalProperties
  // of `{}` and of `true` the Go that is made has a map of pointers, which nobody can fill from JSON, and TypeScript one in which each value can be missing
  if (made.additionalProperties === true || (isGroup(made.additionalProperties) && Object.keys(made.additionalProperties).length === 0)) made.additionalProperties = { description: 'Anything.' }
  // what stands there when nobody says it: a program can begin with a text or a number, and not with null, a whole form or one of several
  if (made.default === null || isGroup(made.default) || Array.isArray(made.default) || (made.default !== undefined && (Array.isArray(made.anyOf) || Array.isArray(made.oneOf)))) {
    made.description = [made.description, `Without it: ${JSON.stringify(made.default)}.`].filter((part) => part !== undefined).join(' ')
    delete made.default
  }
  // nothing but null: most generators know null only as another value of something
  if (isGroup(made.properties)) made.properties = Object.fromEntries(Object.entries(made.properties).map(([name, one]) => [name, isGroup(one) && one.type === 'null' ? { ...one, type: ['string', 'null'], description: 'Always null.' } : one]))
  return hasOpenWords && side === 'answer' ? withOpenWords(made) : made
}

/** A form whose fields somebody names beside it. */
const ANY_FIELDS: Group = { type: 'object', additionalProperties: {} }
const FORMS = ['multipart/form-data', 'application/x-www-form-urlencoded']
/** What stands for a body of which the file says only its type: bytes, a form, or any JSON. What can come as a form and as JSON has fields in both. */
const anyOfType = (type: string, types: readonly string[]): Group =>
  FORMS.includes(type) ? ANY_FIELDS : !/[/+]json$/.test(type) ? { type: 'string', format: 'binary' } : types.some((one) => FORMS.includes(one)) ? ANY_FIELDS : {}

/** The same body or answer, in which each type has a schema. Most generators look for one, and some of them break off without it. */
function withEachSchema(part: Json | undefined): Json | undefined {
  if (!isGroup(part) || !isGroup(part.content)) return part
  const types = Object.keys(part.content)
  return { ...part, content: Object.fromEntries(Object.entries(part.content).map(([type, media]) => [type, { schema: anyOfType(type, types), ...(media as Group) }])) }
}

/** The file with groups, and without what the programs of others stumble over. What it allows and what it says stays the same. `hasOpenWords`: see `withOpenWords`. */
export function forOthers(file: ApiFile, groupOf: GroupOf, hasOpenWords = false): ApiFile {
  const groups = new Set<string>()
  const clean = everySchema(file, (schema, side) => eachSchema(schema, (one) => forTools(one, side, hasOpenWords)))
  const paths = Object.fromEntries(Object.entries(clean.paths).map(([path, methods]) => [path, Object.fromEntries(Object.entries(methods).map(([method, operation]) => {
    const group = groupOf(operation.operationId as string)
    groups.add(group)
    const { requestBody, responses } = operation
    return [method, {
      tags: [group],
      ...operation,
      ...(requestBody !== undefined && { requestBody: withEachSchema(requestBody)! }),
      responses: Object.fromEntries(Object.entries(responses as Group).map(([status, answer]) => [status, withEachSchema(answer)!])),
    }]
  }))]))
  const { paths: _, components, ...head } = clean
  return { ...head, tags: [...groups].sort().map((name) => ({ name })), paths, components } as ApiFile
}

/** The same file in another version. */
export const inVersion = (file: ApiFile, version: ApiFileVersion): Group => (version === '3.1' ? file : version === '3.0' ? asOpenApi30(file) : asOpenApi20(file))
