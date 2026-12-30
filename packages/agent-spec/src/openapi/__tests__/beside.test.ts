/**
 * What the standard says with a MUST and no schema can say: each sentence once broken, in every version that has it. The list was made from the text of 3.0.4,
 * 3.1.2 and 3.2.0 (https://spec.openapis.org/oas/), and the check was held against 311 documents of others and 11,600 changes of them.
 */
import { expect, test } from 'bun:test'
import { openApiProblem } from '../index.ts'

type Document = any
const made = (version: string, change: (document: Document) => void): string => {
  const document = {
    openapi: version, info: { title: 'Orders', version: '1' }, servers: [{ url: 'https://api.acme.test' }], tags: [{ name: 'orders' }],
    paths: {
      '/orders/{id}': {
        get: {
          operationId: 'order', tags: ['orders'], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'The order', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } } },
        },
      },
    },
    components: {
      schemas: { Order: { type: 'object', properties: { count: { type: 'integer' } } } }, parameters: { Page: { name: 'page', in: 'query', schema: { type: 'string' } } },
      securitySchemes: { key: { type: 'apiKey', name: 'X-Key', in: 'header' } },
    },
  }
  change(document)
  return JSON.stringify(document)
}
const get = (d: Document): Document => d.paths['/orders/{id}'].get
const order = (d: Document): Document => d.components.schemas.Order
const count = (d: Document, more: object): void => void Object.assign(order(d).properties.count, more)
const answer = { responses: { '200': { description: 'Fine' } } }
const EVERY = ['3.0.4', '3.1.2', '3.2.0']
const SINCE_31 = ['3.1.2', '3.2.0']

test.each<[string, string[], (document: Document) => void, string]>([
  ['two tags of one name', EVERY, (d) => d.tags.push({ name: 'orders' }), 'tags > 1 > name: Another tag has the same name.'],
  ['a tag below one that is not there', ['3.2.0'], (d) => (d.tags[0].parent = 'shop'), 'tags > 0 > parent: There is no tag with this name.'],
  ['tags in a circle', ['3.2.0'], (d) => (d.tags = [{ name: 'a', parent: 'b' }, { name: 'b', parent: 'a' }]), 'tags > 0 > parent: A tag cannot stand below itself.'],
  ['a variable of a server without its values', EVERY, (d) => (d.servers[0].url = 'https://{region}.acme.test'), 'servers > 0 > url: {region} has no entry under "variables".'],
  ['a variable of a server twice', ['3.2.0'], (d) => (d.servers[0] = { url: 'https://{r}.acme.test/{r}', variables: { r: { default: 'eu' } } }), 'servers > 0 > url: The variable {r} stands here twice.'],
  ['a query in the address of a server', ['3.2.0'], (d) => (d.servers[0].url += '?a=1'), 'servers > 0 > url: The address of a server has no "?" and no "#".'],
  ['an open brace in the address of a server', EVERY, (d) => (d.servers[0].url = 'https://{region.acme.test'), 'servers > 0 > url: A brace is open here, or empty.'],
  ['a parameter where a schema belongs', EVERY, (d) => (order(d).properties.count = { $ref: '#/components/parameters/Page' }), 'components > schemas > Order > properties > count > $ref: It leads to a parameter, and here has to be a schema.'],
  ['a schema where a parameter belongs', EVERY, (d) => get(d).parameters.push({ $ref: '#/components/schemas/Order' }), 'paths > "/orders/{id}" > get > parameters > 1 > $ref: It leads to a schema, and here has to be a parameter.'],
  ['a schema where an answer belongs', EVERY, (d) => (get(d).responses['404'] = { $ref: '#/components/schemas/Order' }), 'paths > "/orders/{id}" > get > responses > 404 > $ref: It leads to a schema, and here has to be a response.'],
  ['a reference to a text', EVERY, (d) => (order(d).properties.count = { $ref: '#/info/title' }), 'components > schemas > Order > properties > count > $ref: It leads to a text, and here has to be a schema.'],
  ['a reference to a place that nobody else looks at, which is wrong', EVERY, (d) => { d['x-more'] = { Count: { type: 'digits' } }; order(d).properties.count = { $ref: '#/x-more/Count' } }, 'x-more > Count > type: Here has to be one of '],
  ['a parameter that is only itself', EVERY, (d) => (d.components.parameters.Page = { $ref: '#/components/parameters/Page' }), 'components > parameters > Page > $ref: It leads back to itself, and nothing says what it is.'],
  ['a schema that is only itself', EVERY, (d) => (d.components.schemas.A = { $ref: '#/components/schemas/A' }), 'components > schemas > A > $ref: It leads back to itself, and nothing says what it is.'],
  ['a link to an operation that is not there', EVERY, (d) => (get(d).responses['200'].links = { next: { operationRef: '#/paths/~1customers/get' } }), 'paths > "/orders/{id}" > get > responses > 200 > links > next > operationRef: It leads nowhere'],
  ['a link to a path', EVERY, (d) => (get(d).responses['200'].links = { next: { operationRef: '#/paths/~1orders~1%7Bid%7D' } }), 'paths > "/orders/{id}" > get > responses > 200 > links > next > operationRef: It leads to a path, and here has to be an operation.'],
  ['a kind that leads nowhere', EVERY, (d) => (order(d).discriminator = { propertyName: 'count', mapping: { one: '#/components/schemas/One' } }), 'components > schemas > Order > discriminator > mapping > one: It leads nowhere'],
  ['the definitions of another program, which lead to the document', SINCE_31, (d) => { order(d).definitions = { Count: { type: 'integer' } }; order(d).properties.count = { $ref: '#/definitions/Count' } }, 'components > schemas > Order > properties > count > $ref: It leads nowhere'],
  ['a header written like a query', EVERY, (d) => (get(d).responses['200'].headers = { 'X-Left': { style: 'form', schema: { type: 'integer' } } }), 'paths > "/orders/{id}" > get > responses > 200 > headers > X-Left > style: In "header" it is always simple.'],
  ['a part of a form written like a path', EVERY, (d) => (get(d).requestBody = { content: { 'multipart/form-data': { schema: { type: 'object' }, encoding: { file: { style: 'matrix' } } } } }), 'paths > "/orders/{id}" > get > requestBody > content > "multipart/form-data" > encoding > file > style: Here has to be one of form, '],
  ['a known method among the additional ones', ['3.2.0'], (d) => (d.paths['/orders/{id}'].additionalOperations = { POST: { ...answer, parameters: get(d).parameters } }), 'paths > "/orders/{id}" > additionalOperations > POST: This one has a field of its own beside "additionalOperations": post.'],
  ['an additional method without the parameter of the path', ['3.2.0'], (d) => (d.paths['/orders/{id}'].additionalOperations = { COPY: answer }), 'paths > "/orders/{id}" > additionalOperations > COPY: The part {id} of the path has no parameter with "in: path".'],
  ['the whole query as a schema', ['3.2.0'], (d) => get(d).parameters.push({ name: 'q', in: 'querystring', schema: { type: 'string' } }), 'paths > "/orders/{id}" > get > parameters > 1: With "in: querystring" write "content" and not "schema"'],
  ['the whole query beside a part of it', ['3.2.0'], (d) => get(d).parameters.push({ name: 'q', in: 'querystring', content: { 'text/plain': {} } }, { $ref: '#/components/parameters/Page' }), 'paths > "/orders/{id}" > get: Beside a parameter with "in: querystring" there can be none with "in: query".'],
  ['two values of one example', ['3.2.0'], (d) => (get(d).responses['200'].content['application/json'].examples = { one: { value: 1, dataValue: 1 } }), 'paths > "/orders/{id}" > get > responses > 200 > content > "application/json" > examples > one: Write "value" or "dataValue", not both.'],
  ['scopes for a key', ['3.0.4'], (d) => (get(d).security = [{ key: ['read'] }]), 'paths > "/orders/{id}" > get > security > 0 > key: In 3.0 this list is empty'],
  ['a field that nobody may read and nobody may write', ['3.0.4'], (d) => count(d, { readOnly: true, writeOnly: true }), 'components > schemas > Order > properties > count: Write "readOnly" or "writeOnly", not both.'],
  ['a default of another type', ['3.0.4'], (d) => count(d, { default: 'five' }), 'components > schemas > Order > properties > count > default: This is a text, and the type is integer.'],
  ['a number as the default of a text', ['3.0.4'], (d) => count(d, { type: 'string', default: 5 }), 'components > schemas > Order > properties > count > default: This is a number, and the type is string. Put it in quotes.'],
  ['words in place of an email address', EVERY, (d) => (d.info.contact = { email: 'the help desk' }), 'info > contact > email: This is no email address.'],
  ['an expression with an open bracket', EVERY, (d) => count(d, { type: 'string', pattern: '^[a-z' }), 'components > schemas > Order > properties > count > pattern: This is no regular expression'],
  ['a query in a path', EVERY, (d) => (d.paths['/orders?state={state}'] = { get: answer }), 'paths > "/orders?state={state}": A path ends before "?".'],
  ['an open brace in a path', EVERY, (d) => (d.paths['/orders/{id/items'] = { get: answer }), 'paths > "/orders/{id/items": A brace is open here, or empty.'],
  ['an empty brace in a path', EVERY, (d) => (d.paths['/customers/{}'] = { get: answer }), 'paths > "/customers/{}": A brace is open here, or empty.'],
  ['a space in a path', ['3.2.0'], (d) => (d.paths['/open orders'] = { get: answer }), 'paths > "/open orders": A path has only letters without accents'],
])('%s, in %p', (_, versions, change, problem) => {
  expect(versions.map((version) => openApiProblem(made(version, change))?.slice(0, problem.length))).toEqual(versions.map(() => problem))
})

test.each<[string, string[], (document: Document) => void]>([
  ['the document before a change', EVERY, () => {}],
  ['a schema with an address of its own, and its own definitions', SINCE_31, (d) => { Object.assign(order(d), { $id: 'https://acme.test/order', $defs: { Count: { type: 'integer' } } }); order(d).properties.count = { $ref: '#/$defs/Count' } }],
  ['schemas of another kind, for the whole document', SINCE_31, (d) => { d.jsonSchemaDialect = 'http://json-schema.org/draft-04/schema#'; count(d, { minimum: 1, exclusiveMinimum: true }) }],
  ['schemas of another kind, for one of them', SINCE_31, (d) => { order(d).$schema = 'http://json-schema.org/draft-07/schema#'; order(d).properties.count = { type: 'array', items: [{ type: 'string' }] } }],
  ['the answer of an operation, used by another one', EVERY, (d) => (get(d).responses['404'] = { $ref: '#/paths/~1orders~1%7Bid%7D/get/responses/200' })],
  ['a schema that holds itself', EVERY, (d) => (order(d).properties.before = { $ref: '#/components/schemas/Order' })],
  ['a schema inside of another one', EVERY, (d) => (d.components.schemas.Count = { $ref: '#/components/schemas/Order/properties/count' })],
  ['a schema in a field of a program', EVERY, (d) => { d['x-more'] = { Count: { type: 'integer' } }; order(d).properties.count = { $ref: '#/x-more/Count' } }],
  ['a reference with more beside it, which leads to itself', SINCE_31, (d) => (d.components.schemas.A = { type: 'object', allOf: [{ $ref: '#/components/schemas/A' }] })],
  ['expressions of other languages', EVERY, (d) => (order(d).properties = Object.fromEntries(['(?i)^[a-z]+$', '^(?P<year>\\d{4})$', '^(?>a+)b$', '^a++$', '^{a}\\:\\-$'].map((pattern, at) => [`p${at}`, { type: 'string', pattern }])))],
  ['nothing as the default', EVERY, (d) => count(d, { default: null })],
  ['a whole number as the default of a number', EVERY, (d) => count(d, { type: 'number', default: 5 })],
  ['servers with a variable, and one that is only a path', EVERY, (d) => (d.servers = [{ url: 'https://{region}.acme.test', variables: { region: { default: 'eu' } } }, { url: '/' }])],
  ['the whole query as a form', ['3.2.0'], (d) => get(d).parameters.push({ name: 'q', in: 'querystring', content: { 'application/x-www-form-urlencoded': { schema: { type: 'object' } } } })],
  ['tags below others', ['3.2.0'], (d) => (d.tags = [{ name: 'shop' }, { name: 'orders', parent: 'shop' }, { name: 'returns', parent: 'orders' }])],
])('%s is right, in %p', (_, versions, change) => {
  expect(versions.map((version) => openApiProblem(made(version, change)))).toEqual(versions.map(() => null))
})

test('a name that stands twice in one group of a JSON text is told, because only the last one counts', () => {
  const text = made('3.0.4', () => {})
  expect(openApiProblem(text.replace('"get":', '"get":{"responses":{}},"get":'))).toBe('paths > "/orders/{id}": The name "get" stands here twice, and only the last one counts.')
  expect(openApiProblem(text.replace('"paths":', '"paths":{},"paths":'))).toBe('At the top: The name "paths" stands here twice, and only the last one counts.')
  expect(openApiProblem(text.replace('"tags":[{', '"tags":[{"name":"a"},{"name":"b","na\\u006de":"c"},{'))).toBe('tags > 1: The name "name" stands here twice, and only the last one counts.')
  // the same name in two groups, and signs of JSON inside of a text
  expect(openApiProblem(made('3.0.4', (d) => (d.info.description = 'A text with {"a": 1, "a": 2}, "quotes" and a \\')))).toBeNull()
})

test('an invisible sign before the first one, as some programs write it, is passed over', () => {
  expect(openApiProblem(`\ufeff${made('3.0.4', () => {})}`)).toBeNull()
  expect(openApiProblem('\ufeffopenapi: 3.0.4\ninfo: { title: Orders, version: "1" }\npaths: {}')).toBeNull()
})
