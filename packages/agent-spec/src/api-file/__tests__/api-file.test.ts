import { describe, expect, test } from 'bun:test'
import { openapi as published } from '@readme/openapi-schemas'
import { Validator } from '@cfworker/json-schema'
import { openApiProblem } from '../../openapi/index.ts'
import { randomFrom } from '../../testing/index.ts'
import { type ApiFile, ApiTexts, forOthers, type Group, inVersion } from '../index.ts'

type Schema = ConstructorParameters<typeof Validator>[0]
/** What the published schema of 2.0 takes from draft 4 of JSON Schema, which does not lie beside it. */
const DRAFT_4 = {
  id: 'http://json-schema.org/draft-04/schema',
  definitions: { positiveInteger: { type: 'integer', minimum: 0 }, positiveIntegerDefault0: { type: 'integer', minimum: 0 }, stringArray: { type: 'array', items: { type: 'string' }, minItems: 1, uniqueItems: true } },
  properties: {
    title: { type: 'string' }, description: { type: 'string' }, default: {}, multipleOf: { type: 'number' }, maximum: { type: 'number' }, exclusiveMaximum: { type: 'boolean' }, minimum: { type: 'number' }, exclusiveMinimum: { type: 'boolean' },
    pattern: { type: 'string' }, uniqueItems: { type: 'boolean' }, enum: { type: 'array', minItems: 1, uniqueItems: true },
    type: { anyOf: [{ enum: ['array', 'boolean', 'integer', 'number', 'object', 'string'] }] },
  },
}
const answer = (schema: Group): Group => ({ description: 'Done', content: { 'application/json': { schema } } })
const fileOf = (operations: Record<string, Group>, schemas: Record<string, Group> = {}): ApiFile => ({
  openapi: '3.1.0',
  info: { title: 'Lamps', version: '1' },
  servers: [{ url: 'https://tools.example.com/agents/' }],
  paths: Object.fromEntries(Object.entries(operations).map(([at, operation]) => {
    const [method, path] = at.split(' ') as [string, string]
    return [path, { [method]: { security: [{ session: [] }, { accessKey: ['runs:read'] }], responses: { 204: { description: 'Done' } }, ...operation } as Group }]
  })),
  components: { schemas, securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'lamps' }, accessKey: { type: 'http', scheme: 'bearer', description: 'A key.' } } },
})
const byFirstPart = (id: string): string => id.split('.')[0]!
/** What becomes of this schema in an answer, or in a body, in each version. */
function became(written: object, { side = 'answer', words = false, named = {} }: { side?: 'answer' | 'body'; words?: boolean; named?: Record<string, object> } = {}): { '3.1': Group; '3.0': Group; '2.0': Group } {
  const schema = written as Group
  const operation: Group = side === 'answer' ? { responses: { 200: answer(schema) } } : { requestBody: { required: true, content: { 'application/json': { schema } } } }
  const file = forOthers(fileOf({ 'post /lamps': { operationId: 'lamps.make', ...operation } }, named as Record<string, Group>), byFirstPart, words)
  const of = (made: Group): Group => {
    const { responses, requestBody, parameters } = (made.paths as any)['/lamps'].post
    if (made.swagger !== undefined) return side === 'answer' ? responses[200].schema : parameters[0].schema
    return (side === 'answer' ? responses[200] : requestBody).content['application/json'].schema
  }
  return { '3.1': of(inVersion(file, '3.1')), '3.0': of(inVersion(file, '3.0')), '2.0': of(inVersion(file, '2.0')) }
}
const all = (one: object) => {
  const schema = one as Group
  return { '3.1': schema, '3.0': schema, '2.0': schema }
}

describe('a schema for the programs of others', () => {
  test('something or nothing has one form in each version', () => {
    const text = { type: 'string', minLength: 1 }
    expect(became({ anyOf: [text, { type: 'null' }] })).toEqual({ '3.1': { type: ['string', 'null'], minLength: 1 }, '3.0': { type: 'string', minLength: 1, nullable: true }, '2.0': { type: 'string', minLength: 1, 'x-nullable': true } })
    const lamp = { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }
    expect(became({ anyOf: [lamp, { type: 'null' }] })['3.1']).toEqual({ ...lamp, type: ['object', 'null'] })
    expect(became({ anyOf: [{ $ref: '#/components/schemas/Lamp' }, { type: 'null' }] }, { named: { Lamp: lamp } })).toEqual({
      '3.1': { anyOf: [{ $ref: '#/components/schemas/Lamp' }, { type: 'null' }] },
      '3.0': { type: 'object', nullable: true, allOf: [{ $ref: '#/components/schemas/Lamp' }] },
      '2.0': { type: 'object', 'x-nullable': true, allOf: [{ $ref: '#/definitions/Lamp' }] },
    })
    // `nullable` counts only beside a type
    expect(became({ anyOf: [text, { type: 'integer', maximum: 5, minimum: 0 }, { type: 'null' }] })['3.0']).toEqual({ anyOf: [{ ...text, nullable: true }, { type: 'integer', maximum: 5, minimum: 0, nullable: true }] })
    expect(became({ type: 'object', properties: { id: { type: 'null' } }, required: ['id'] })['3.1']).toMatchObject({ properties: { id: { type: ['string', 'null'] } } })
  })

  test('fixed texts are one list, also with nothing among them', () => {
    expect(became({ anyOf: [{ type: 'string', const: 'on' }, { type: 'string', enum: ['off', 'on'] }] })).toEqual(all({ type: 'string', enum: ['on', 'off'] }))
    expect(became({ anyOf: [{ type: 'string', enum: ['on', 'off'] }, { type: 'null' }] })).toEqual({
      '3.1': { type: ['string', 'null'], enum: ['on', 'off', null] }, '3.0': { type: 'string', enum: ['on', 'off', null], nullable: true }, '2.0': { type: 'string', enum: ['on', 'off'], 'x-nullable': true },
    })
  })

  test('a fixed value says what it is where the version has no word for it, and some generators make no program of it', () => {
    expect(became({ type: 'string', const: 'lamp' })).toEqual({ '3.1': { type: 'string', const: 'lamp' }, '3.0': { type: 'string', enum: ['lamp'] }, '2.0': { type: 'string', enum: ['lamp'] } })
    expect(became({ type: 'boolean', const: true })['3.0']).toEqual({ type: 'boolean', description: 'Always true.' })
    const vault: Group = { type: 'object', properties: { vault: { type: 'string' } } }
    const choices: Group[] = [{ type: 'string', const: 'stored' }, vault]
    expect(became({ anyOf: choices, default: 'stored' }, { side: 'body' })).toEqual({
      '3.1': { anyOf: choices, description: 'Without it: "stored".' },
      '3.0': { anyOf: [{ type: 'string', description: 'Always "stored".' }, vault], description: 'Without it: "stored".' },
      '2.0': { description: 'Without it: "stored".' },
    })
    // the Go that is made begins with `null`, which is no word there
    expect(became({ type: ['object', 'null'], properties: {}, default: null }, { side: 'body' })['3.1']).toEqual({ type: ['object', 'null'], properties: {}, description: 'Without it: null.' })
    expect(became({ type: 'integer', maximum: 9, minimum: 0, default: 4 }, { side: 'body' })['3.1']).toEqual({ type: 'integer', maximum: 9, minimum: 0, default: 4 })
  })

  test('a pattern that only a browser reads, and one beside a form that says the same, are left out', () => {
    expect(became({ type: 'string', pattern: '^\\p{L}+$', maxLength: 9 }, { side: 'body' })).toEqual(all({ type: 'string', maxLength: 9 }))
    expect(became({ type: 'string', format: 'uuid', pattern: '^[0-9a-f-]{36}$' })).toEqual(all({ type: 'string', format: 'uuid' }))
    expect(became({ type: 'string', pattern: '^[a-z]+$' })).toEqual(all({ type: 'string', pattern: '^[a-z]+$' }))
  })

  test('a whole number says when it can be larger than 32 bits', () => {
    expect(became({ type: 'integer', minimum: -Number.MAX_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER })).toEqual(all({ type: 'integer', format: 'int64' }))
    expect(became({ type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER })).toEqual(all({ type: 'integer', minimum: 0, format: 'int64' }))
    expect(became({ type: 'integer', minimum: 1, maximum: 200 })).toEqual(all({ type: 'integer', minimum: 1, maximum: 200 }))
  })

  test('an answer may have more fields later, and a body may not', () => {
    const closed = { type: 'object', properties: { id: { type: 'string' } }, additionalProperties: false }
    expect(became(closed)).toEqual(all({ type: 'object', properties: { id: { type: 'string' } } }))
    expect(became(closed, { side: 'body' })).toEqual(all(closed))
    for (const additionalProperties of [{}, true]) expect(became({ type: 'object', additionalProperties })).toEqual(all({ type: 'object', additionalProperties: { description: 'Anything.' } }))
  })

  test('one of some numbers is a list too, and with open words it is a number that can be another one later', () => {
    const share = { anyOf: [...[50, 90].map((one) => ({ type: 'number', const: one })), { type: 'null' }] }
    expect(became(share)).toEqual({ '3.1': { type: ['integer', 'null'], enum: [50, 90, null] }, '3.0': { type: 'integer', nullable: true, enum: [50, 90, null] }, '2.0': { type: 'integer', 'x-nullable': true, enum: [50, 90] } })
    expect(became(share, { words: true })['3.1']).toEqual({ type: ['integer', 'null'], description: 'Today one of 50, 90.', 'x-extensible-enum': [50, 90] })
    const mixed: Group = { anyOf: [{ type: 'number', const: 50 }, { type: 'string', const: 'all' }] }
    expect(became(mixed)['3.1']).toEqual(mixed)
    // one of some or a list of them: the C# of a list with names of its own beside another form does not compile
    const some = { type: 'string', enum: ['a', 'b'] }
    expect(became({ anyOf: [some, { type: 'array', items: some }] }, { side: 'body' })['3.0']).toEqual({ anyOf: [{ type: 'string', description: 'One of "a", "b".' }, { type: 'array', items: { type: 'string', description: 'One of "a", "b".' } }] })
  })

  test('an id or a word is a text that says what it can be', () => {
    const says = 'One of these: a text of the format uuid; "me", "none"; nothing; a text that fits ^note:; another text (A name).'
    const choices = [{ type: 'string', format: 'uuid' }, { type: 'string', enum: ['me', 'none'] }, { type: 'string', const: '' }, { type: 'string', pattern: '^note:', maxLength: 9 }, { type: 'string', maxLength: 9, description: 'A name.' }]
    expect(became({ anyOf: choices, default: 'me', description: 'Whose.' }, { side: 'body' })).toEqual(all({ type: 'string', default: 'me', description: `Whose. ${says}` }))
    expect(became({ anyOf: [...choices, { type: 'null' }] })).toEqual({ '3.1': { type: ['string', 'null'], description: says }, '3.0': { type: 'string', nullable: true, description: says }, '2.0': { type: 'string', 'x-nullable': true, description: says } })
    const list: Group = { type: 'array', items: { type: 'string', maxLength: 9 } }
    const two: Group = { anyOf: [{ type: 'string', description: says }, list] }
    expect(became({ anyOf: [...choices, list] })).toEqual({ '3.1': two, '3.0': two, '2.0': {} })
    const file: Group = { anyOf: [{ type: 'string', contentEncoding: 'base64' }, { type: 'string', maxLength: 9 }] }
    expect(became(file)['3.1']).toEqual(file)
  })

  test('a sign of which nobody can make a name has one', () => {
    expect(became({ type: 'string', enum: [',', '\t'] }, { side: 'body' })['3.1']).toEqual({ type: 'string', enum: [',', '\t'], 'x-enum-varnames': ['comma', 'tab'] })
    expect(became({ type: 'string', enum: [',', ';'] }, { side: 'body' })['3.1']).toEqual({ type: 'string', enum: [',', ';'] })
  })

  test('with open words an answer can say something new, and a body cannot', () => {
    const state = { type: 'string', enum: ['queued', 'done'] }
    expect(became(state, { words: true })).toEqual(all({ type: 'string', description: 'Today one of "queued", "done".', 'x-extensible-enum': ['queued', 'done'] }))
    expect(became(state, { words: true, side: 'body' })).toEqual(all(state))
    expect(became({ type: 'string', const: 'done' }, { words: true })['3.1']).toEqual({ type: 'string', const: 'done' })
  })

  test('a list whose places have names', () => {
    const two = [{ type: 'number' }, { type: 'number' }]
    expect(became({ type: 'array', prefixItems: two, items: false })).toEqual({
      '3.1': { type: 'array', prefixItems: two, maxItems: 2, minItems: 2 }, '3.0': { type: 'array', items: { type: 'number' }, maxItems: 2, minItems: 2 }, '2.0': { type: 'array', items: { type: 'number' }, maxItems: 2, minItems: 2 },
    })
    expect(became({ type: 'array', prefixItems: [{ type: 'string' }, { type: 'number' }], items: false })['3.0']).toMatchObject({ items: { anyOf: [{ type: 'string' }, { type: 'number' }] } })
  })

  test('a limit that does not belong to it is beside a flag in the old versions, and words for the names of a list are not there', () => {
    expect(became({ type: 'number', exclusiveMinimum: 0 })).toEqual({ '3.1': { type: 'number', exclusiveMinimum: 0 }, '3.0': { type: 'number', minimum: 0, exclusiveMinimum: true }, '2.0': { type: 'number', minimum: 0, exclusiveMinimum: true } })
    const sheet = { type: 'object', propertyNames: { type: 'string', maxLength: 5 }, additionalProperties: { type: 'string' } }
    expect(became(sheet)).toEqual({ '3.1': sheet, '3.0': { type: 'object', additionalProperties: { type: 'string' } }, '2.0': { type: 'object', additionalProperties: { type: 'string' } } })
  })

  test('2.0 has one form with the fields of all, and asks only for those that each of them has', () => {
    const shapes = { oneOf: [
      { type: 'object', properties: { kind: { type: 'string', const: 'round' }, radius: { type: 'number' } }, required: ['kind', 'radius'] },
      { type: 'object', properties: { kind: { type: 'string', const: 'flat' }, width: { type: 'number' }, radius: { type: 'string' } }, required: ['kind'] },
    ] }
    expect(became(shapes)['2.0']).toEqual({ type: 'object', properties: { kind: { type: 'string', enum: ['round', 'flat'] }, radius: {}, width: { type: 'number' } }, required: ['kind'] })
  })

  test('a form that holds itself ends in 2.0', () => {
    const named = { Tree: { type: 'object', properties: { below: { anyOf: [{ $ref: '#/components/schemas/Tree' }, { type: 'object', properties: { leaf: { type: 'string' } } }] } } } }
    expect(became({ $ref: '#/components/schemas/Tree' }, { named })['2.0']).toEqual({ $ref: '#/definitions/Tree' })
  })

  test('the names of fields and the values of examples are no words of a schema', () => {
    const schema = { type: 'object', properties: { const: { type: 'string' }, type: { type: 'string', enum: ['null', 'a'] }, pattern: { type: 'string', example: { type: 'null', const: 1 } } }, required: ['const', 'type'] }
    expect(became(schema)).toEqual(all(schema))
  })
})

describe('what a version takes', () => {
  type Random = ReturnType<typeof randomFrom>
  const WORDS = ['on', 'off', 'a', '']
  /** A schema made up by chance, of the words that our files have, and values that fit to it. */
  function madeUp(random: Random, depth: number): { schema: Group; value: () => unknown } {
    const word = WORDS[random.below(4)]!
    switch (random.below(depth > 2 ? 6 : 10)) {
      case 0: return { schema: { type: 'string', pattern: '^\\p{L}*$' }, value: () => word }
      case 1: return { schema: { type: 'string', enum: WORDS }, value: () => word }
      case 2: return { schema: { type: 'string', const: word }, value: () => word }
      case 3: return { schema: { type: 'integer', exclusiveMinimum: 0, maximum: Number.MAX_SAFE_INTEGER }, value: () => 1 + random.below(2 ** 31) * 7 }
      case 4: return { schema: { type: 'boolean', const: true }, value: () => true }
      case 5: return { schema: { type: 'null' }, value: () => null }
      case 6: {
        const parts = [madeUp(random, depth + 1), madeUp(random, depth + 1)]
        return { schema: { type: 'array', prefixItems: parts.map(({ schema }) => schema), items: false }, value: () => parts.map(({ value }) => value()) }
      }
      case 7: {
        const parts = Array.from({ length: 2 + random.below(2) }, () => madeUp(random, depth + 1))
        return { schema: { anyOf: [...parts.map(({ schema }) => schema), { type: 'null' }] }, value: () => (random.below(3) === 0 ? null : parts[random.below(parts.length)]!.value()) }
      }
      case 8: {
        const part = madeUp(random, depth + 1)
        return { schema: { type: 'object', propertyNames: { type: 'string', maxLength: 3 }, additionalProperties: part.schema }, value: () => ({ one: part.value(), two: part.value() }) }
      }
      default: {
        const parts = ['first', 'second', 'third'].map((name) => [name, madeUp(random, depth + 1)] as const)
        return { schema: { type: 'object', properties: Object.fromEntries(parts.map(([name, { schema }]) => [name, schema])), required: ['first'], additionalProperties: false }, value: () => Object.fromEntries(parts.filter(([name]) => name === 'first' || random.below(2) === 0).map(([name, { value }]) => [name, value()])) }
      }
    }
  }
  /** 3.0 and 2.0 in words that the checker of JSON Schema knows. */
  function asJsonSchema(part: unknown): unknown {
    if (Array.isArray(part)) return part.map(asJsonSchema)
    if (typeof part !== 'object' || part === null) return part
    const { nullable, 'x-nullable': old, exclusiveMinimum, ...rest } = part as Group
    const made = Object.fromEntries(Object.entries(rest).map(([name, value]) => [name, asJsonSchema(value)])) as Group
    if (exclusiveMinimum === true) { made.exclusiveMinimum = made.minimum!; delete made.minimum }
    else if (exclusiveMinimum !== undefined) made.exclusiveMinimum = exclusiveMinimum
    return nullable === true || old === true ? { anyOf: [made, { type: 'null' }] } : made
  }

  test('what the service sends and takes is right in each version, in 2,000 schemas by chance', () => {
    const fits = (schema: Group, value: unknown): boolean => new Validator(schema as Schema, '2020-12').validate(value).valid
    const random = randomFrom(2215)
    for (let round = 0; round < 2_000; round++) {
      const { schema, value } = madeUp(random, 0)
      const given = value()
      expect({ round, isRight: fits(schema, given) }).toEqual({ round, isRight: true })
      for (const side of ['answer', 'body'] as const) {
        for (const [version, made] of Object.entries(became(schema, { side, words: round % 2 === 0 }))) {
          const isRight = fits(version === '3.1' ? made : (asJsonSchema(made) as Group), given)
          expect({ round, side, version, isRight, ...(!isRight && { schema, made, given }) }).toEqual({ round, side, version, isRight: true })
        }
      }
    }
  })
})

describe('a whole file', () => {
  const file = (): ApiFile => fileOf({
    'get /lamps/{lamp}': { operationId: 'lamps.get', parameters: [{ name: 'lamp', in: 'path', required: true, schema: { type: 'string' } }, { name: 'since', in: 'query', required: false, schema: { anyOf: [{ type: 'string', format: 'date' }, { type: 'null' }] } }], responses: { 200: { ...answer({ $ref: '#/components/schemas/Lamp' }) }, '4XX': answer({ $ref: '#/components/schemas/Error' }) } },
    'post /lamps': { operationId: 'lamps.bring', requestBody: { required: true, description: 'A list of them.', content: { 'text/csv': {} } } },
    'get /pictures/{picture}': { operationId: 'pictures.get', parameters: [{ name: 'picture', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'The picture', content: { 'image/png': {} } } } },
    'post /pictures': { operationId: 'pictures.form', requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', contentMediaType: 'image/png' }, title: { type: 'string', maxLength: 9 } }, required: ['file'] } } } } },
    'get /me': { operationId: 'me.get', security: [{ session: [] }] },
    'get /health': { operationId: 'health.get', security: [] },
  }, { Lamp: { type: 'object', properties: { made: { $ref: '#/components/schemas/Maker' } } }, Maker: { type: 'object', properties: { name: { type: 'string' } } }, Error: { type: 'object', properties: { code: { type: 'string' } } } })
  const texts = new ApiTexts((hasOpenWords) => forOthers(file(), byFirstPart, hasOpenWords))
  const read = (asked: Partial<Parameters<ApiTexts['text']>[0]>) => JSON.parse(texts.text({ version: '3.1', groups: [], ...asked }))

  test('is one that the standard knows, in every version', () => {
    const old = new Validator(published.v2 as Schema, '4')
    old.addSchema(DRAFT_4 as unknown as Exclude<Schema, boolean>)
    for (const more of [{}, { groups: ['lamps'] }]) expect(old.validate(read({ version: '2.0', ...more })).errors).toEqual([])
    for (const version of ['3.1', '3.0'] as const) {
      for (const more of [{}, { isForPrograms: true }, { hasOpenWords: true }, { groups: ['lamps'] }]) expect(openApiProblem(texts.text({ version, groups: [], ...more }))).toBeNull()
    }
    expect(read({}).openapi).toBe('3.1.0')
    expect(read({ version: '3.0' }).openapi).toBe('3.0.3')
  })

  test('has each operation in a group, and a schema for what the service describes only by its type', () => {
    const { tags, paths } = read({})
    expect(tags).toEqual([{ name: 'health' }, { name: 'lamps' }, { name: 'me' }, { name: 'pictures' }])
    expect(paths['/lamps/{lamp}'].get.tags).toEqual(['lamps'])
    expect(paths['/lamps'].post.requestBody).toEqual({ required: true, description: 'A list of them.', content: { 'text/csv': { schema: { type: 'string', format: 'binary' } } } })
    expect(paths['/pictures/{picture}'].get.responses[200].content).toEqual({ 'image/png': { schema: { type: 'string', format: 'binary' } } })
  })

  test('what comes as JSON or as a form has fields in both, and JSON alone can be anything', () => {
    const contentOf = (...types: string[]) => {
      const { paths } = forOthers(fileOf({ 'post /events': { operationId: 'events.take', requestBody: { content: Object.fromEntries(types.map((type) => [type, {}])) } } }, {}), byFirstPart)
      return (paths['/events']!.post as unknown as { requestBody: { content: unknown } }).requestBody.content
    }
    const fields = { schema: { type: 'object', additionalProperties: {} } }
    const form = 'application/x-www-form-urlencoded'
    expect(contentOf('application/json', form)).toEqual({ 'application/json': fields, [form]: fields })
    // whoever reads what the service takes, such as a gateway, hears of both
    const both = new ApiTexts(() => forOthers(fileOf({ 'post /events': { operationId: 'events.take', requestBody: { required: true, content: { 'application/json': {}, [form]: {} } } } }, {}), byFirstPart))
    const bodyFor = (isForPrograms: boolean) => JSON.parse(both.text({ version: '3.1', groups: [], isForPrograms })).paths['/events'].post.requestBody
    expect([bodyFor(false), bodyFor(true)]).toEqual([{ required: true, content: { 'application/json': fields, [form]: fields } }, { required: true, content: { 'application/json': fields } }])
    expect(contentOf('application/json', 'text/plain')).toEqual({ 'application/json': { schema: {} }, 'text/plain': { schema: { type: 'string', format: 'binary' } } })
  })

  test('with some groups it has their routes alone, and the schemas that they need, also the one behind another', () => {
    const some = read({ groups: ['lamps'] })
    expect(Object.keys(some.paths)).toEqual(['/lamps/{lamp}', '/lamps'])
    expect(Object.keys(some.components.schemas)).toEqual(['Lamp', 'Maker', 'Error'])
    expect(some.tags).toEqual([{ name: 'lamps' }])
    expect(Object.keys(read({ groups: ['pictures'] }).components.schemas)).toEqual([])
    expect(texts.groups({ version: '3.1', groups: [] })).toEqual(['health', 'lamps', 'me', 'pictures'])
  })

  test('for programs it says nothing of the session of a person', () => {
    const { paths, tags, components } = read({ isForPrograms: true })
    expect(Object.keys(paths)).toEqual(['/lamps/{lamp}', '/lamps', '/pictures/{picture}', '/pictures', '/health'])
    expect(paths['/lamps'].post.security).toEqual([{ accessKey: ['runs:read'] }])
    expect(paths['/health'].get.security).toEqual([])
    expect(tags.map(({ name }: { name: string }) => name)).toEqual(['health', 'lamps', 'pictures'])
    expect(Object.keys(components.securitySchemes)).toEqual(['accessKey'])
    expect(texts.groups({ version: '3.1', isForPrograms: true, groups: [] })).not.toContain('me')
    // the next one who asks for everything gets it
    expect(Object.keys(read({}).components.securitySchemes)).toEqual(['session', 'accessKey'])
  })

  test('2.0 has the address, the key as a field of the head, bodies and forms as parameters, and files', () => {
    const { swagger, host, schemes, basePath, paths, definitions, securityDefinitions } = read({ version: '2.0' })
    expect({ swagger, host, schemes, basePath }).toEqual({ swagger: '2.0', host: 'tools.example.com', schemes: ['https'], basePath: '/agents' })
    expect(securityDefinitions).toEqual({ accessKey: { type: 'apiKey', in: 'header', name: 'Authorization', description: 'A key. Write "Bearer", a space and the key.' } })
    expect(Object.keys(definitions)).toEqual(['Lamp', 'Maker', 'Error'])
    expect(paths['/me']).toBeUndefined()
    expect(paths['/lamps/{lamp}'].get).toEqual({
      tags: ['lamps'], operationId: 'lamps.get', produces: ['application/json'], security: [{ accessKey: [] }],
      parameters: [{ name: 'lamp', in: 'path', required: true, type: 'string' }, { name: 'since', in: 'query', required: false, type: 'string', format: 'date' }],
      responses: { 200: { description: 'Done', schema: { $ref: '#/definitions/Lamp' } }, default: { description: 'Done', schema: { $ref: '#/definitions/Error' } } },
    })
    expect(paths['/lamps'].post).toMatchObject({ consumes: ['text/csv'], parameters: [{ name: 'body', in: 'body', required: true, description: 'A list of them.', schema: { type: 'string', format: 'binary' } }] })
    expect(paths['/pictures'].post.parameters).toEqual([{ name: 'file', in: 'formData', required: true, type: 'file' }, { name: 'title', in: 'formData', required: false, type: 'string', maxLength: 9 }])
    expect(paths['/pictures/{picture}'].get).toMatchObject({ produces: ['image/png'], responses: { 200: { schema: { type: 'file' } } } })
    expect(read({ version: '2.0', groups: ['pictures'] }).definitions).toEqual({})
  })

  test('an address without a host is only a path in 2.0', () => {
    const own = new ApiTexts(() => forOthers({ ...file(), servers: [{ url: '/' }] }, byFirstPart))
    const made = JSON.parse(own.text({ version: '2.0', groups: [] }))
    expect([made.host, made.schemes, made.basePath]).toEqual([undefined, undefined, '/'])
  })

  test('a version is made once, however many ask for it', () => {
    let times = 0
    const counted = new ApiTexts((words) => (times++, forOthers(file(), byFirstPart, words)))
    const first = counted.text({ version: '3.0', groups: [] })
    expect(counted.text({ version: '3.0', groups: [] })).toBe(first)
    counted.text({ version: '3.0', isForPrograms: true, groups: ['lamps'] })
    expect(times).toBe(1)
  })
})
