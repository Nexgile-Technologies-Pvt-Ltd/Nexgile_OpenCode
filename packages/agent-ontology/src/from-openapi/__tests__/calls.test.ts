/** How an operation of the file is called: its address, what it takes, headers, forms, names that are there twice. */
import { describe, expect, test } from 'bun:test'
import { action, answers, at, draftsOf, fileOf, group, json, pointsOf, problemsOf, read, ref, takes } from './api.ts'

const text = { type: 'string' }
const param = (name: string, place: string, more: object = {}) => ({ name, in: place, schema: text, ...more })
const id = answers(group({ id: text }))

describe('names of operations', () => {
  test('two with the same operationId get two ids, and the person sees why', async () => {
    const drafts = await draftsOf(fileOf({ '/a': { get: { operationId: 'list', ...id } }, '/b': { get: { operationId: 'list', ...id } }, '/c': { get: { operationId: 'other', ...id } } }))
    expect(['/a', '/b', '/c'].map((path) => at(drafts, `GET ${path}`).id)).toEqual(['list', 'list-2', 'other'])
    for (const one of ['list', 'list-2']) expect(pointsOf(drafts, one, 'same_name')).toMatchObject([{ kind: 'warning', text: 'Several operations of the file are called "list". They are told apart by their paths.' }])
    expect(pointsOf(drafts, 'other', 'same_name')).toEqual([])
    expect(problemsOf(drafts.finds)).toEqual([])
  })

  test('without an operationId the path gives the name', async () => {
    const drafts = await draftsOf(fileOf({
      '/api/v2/orders': { get: id, post: id },
      '/api/v2/orders/{orderId}': { get: id, put: id, patch: id, delete: id },
      '/api/v2/orders/{orderId}/cancel': { post: id },
      '/api/v2/people/{id}': { get: id },
      '/': { get: id },
      '/größe/{ä}': { get: id },
    }))
    expect(drafts.finds.filter(({ kind }) => kind !== 'object').map(({ content }) => `${(content['source'] as { place: string }).place}: ${content['id']}, ${content['title']}`)).toEqual([
      'GET /api/v2/orders: list-orders, List orders',
      'GET /api/v2/orders/{orderId}: get-order, Get order',
      'GET /api/v2/people/{id}: get-person, Get person',
      'GET /: list-service, List service',
      'GET /größe/{ä}: get-groesse, Get größe',
      'POST /api/v2/orders: create-order, Create order',
      'PUT /api/v2/orders/{orderId}: change-order, Change order',
      'PATCH /api/v2/orders/{orderId}: change-order-2, Change order',
      'DELETE /api/v2/orders/{orderId}: delete-order, Delete order',
      'POST /api/v2/orders/{orderId}/cancel: cancel-order, Cancel order',
    ])
    expect(read(drafts, 'GET /größe/{ä}').call).toMatchObject({ path: '/gr%C3%B6%C3%9Fe/{field}' })
    expect(problemsOf(drafts.finds)).toEqual([])
  })
})

describe('the address', () => {
  test('a parameter of the path always has a value, also when the file does not describe it', async () => {
    const drafts = await draftsOf(fileOf({ '/a/{x}/b/{y}': { parameters: [param('x', 'path')], get: { parameters: [param('x', 'path', { schema: { type: 'integer' } })], ...id } } }))
    const { input, call } = read(drafts, 'GET /a/{x}/b/{y}')
    // What the operation says counts more than what the path says.
    expect(input).toEqual({ type: 'object', properties: { x: { type: 'integer' }, y: { type: 'string', minLength: 1 } }, required: ['x', 'y'] })
    expect(call).toEqual({ method: 'GET', path: '/a/{x}/b/{y}' })
  })

  test('names that an input cannot have are changed, and the service still gets the right one', async () => {
    const drafts = await draftsOf(fileOf({ '/a/{order-id}': { get: { parameters: [param('page[size]', 'query'), param('order-id', 'path')], ...id } } }))
    const { call, input } = read(drafts, 'GET /a/{order-id}')
    expect(call).toEqual({ method: 'GET', path: '/a/{order_id}', query: { 'page[size]': '${input.page_size}' } })
    expect(Object.keys(input.properties)).toEqual(['order_id', 'page_size'])
    expect(pointsOf(drafts, 'get-a', 'renamed')[0]!.text).toStartWith('`order-id` and `page[size]`')
    expect(problemsOf(drafts.finds)).toEqual([])
  })

  test('the same name in the address and in the body are two inputs', async () => {
    const drafts = await draftsOf(fileOf({ '/a/{id}': { put: { parameters: [param('id', 'path')], ...takes(group({ id: text, name: text })), ...id } } }))
    const { call, input } = action(drafts, 'PUT /a/{id}')
    expect(input.required).toEqual(['id', 'id_2', 'name'])
    expect(call).toEqual({ method: 'PUT', path: '/a/{id}', body: { id: '${input.id_2}', name: '${input.name}' } })
  })

  test('an action with a part behind the question mark says what goes where', async () => {
    const drafts = await draftsOf(fileOf({ '/a': { post: { parameters: [param('notify', 'query', { schema: { type: 'boolean', description: 'Send a mail.' } }), param('tags', 'query', { schema: { type: 'array', items: text } }), param('level', 'query', { schema: { type: 'integer' } })], ...takes(group({ name: text })), ...id } } }))
    const { call, input } = action(drafts, 'POST /a')
    expect(call).toEqual({ method: 'POST', path: '/a', query: { notify: '${input.notify}', tags: '${input.tags}', level: '${input.level}' }, body: { name: '${input.name}' } })
    // yes or no and a list go there as they are (#1536)
    expect(input.properties['notify']).toEqual({ type: 'boolean', description: 'Send a mail.' })
    expect(input.properties['tags'] as unknown).toEqual({ type: 'array', items: text })
    expect(pointsOf(drafts, 'create-a', 'not_in_address')).toEqual([])
    expect(problemsOf(drafts.finds)).toEqual([])
  })

  test('a body that is one list is always sent, because a call cannot leave it out (#1536)', async () => {
    const drafts = await draftsOf(fileOf({ '/a': { post: { requestBody: { content: { 'application/json': { schema: { type: 'array', items: text, nullable: true } } } }, ...id } } }))
    const { call, input } = action(drafts, 'POST /a')
    expect(call).toEqual({ method: 'POST', path: '/a', body: '${input.body}' })
    expect(input as unknown).toEqual({ type: 'object', properties: { body: { type: 'array', items: text } }, required: ['body'] })
    expect(problemsOf(drafts.finds)).toEqual([])
  })

  test('a read and an action whose names are only different at an end that is cut off are two tools (#1536)', async () => {
    const long = `Managed${'RestorableBackup'.repeat(4)}`
    const drafts = await draftsOf(fileOf({ '/a': { get: { ...id, operationId: `${long}_Get` }, put: { ...id, operationId: `${long}_Update` } } }))
    const ids = drafts.finds.filter(({ kind }) => kind === 'read' || kind === 'action').map(({ content }) => String(content['id']))
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
    expect(ids.every((one) => one.length <= 64)).toBe(true)
  })

  test('a number that may be null is no part of the key, or the key could not be made (#1536)', async () => {
    const drafts = await draftsOf(fileOf({ '/a': { post: { ...takes({ ...group({ parentId: { type: 'string', nullable: true }, orderId: text }), required: ['parentId', 'orderId'] }), ...id } } }))
    expect(action(drafts, 'POST /a').key).toEqual(['${run.caseId}', '${input.orderId}'])
  })

  test('a list of a read stays when another name has to be written differently (#1536)', async () => {
    const drafts = await draftsOf(fileOf({ '/a': { get: { parameters: [param('page[size]', 'query', { schema: { type: 'integer' } }), param('ids', 'query', { required: true, schema: { type: 'array', items: text } }), param('open', 'query', { schema: { type: 'boolean' } }), param('near', 'query', { style: 'pipeDelimited', schema: { type: 'array', items: text } })], ...id } } }))
    const { call, input } = read(drafts, 'GET /a')
    expect(call).toEqual({ method: 'GET', path: '/a', query: { 'page[size]': '${input.page_size}', ids: '${input.ids}', open: '${input.open}' } })
    expect(input as unknown).toEqual({ type: 'object', properties: { page_size: { type: 'integer' }, ids: { type: 'array', items: text }, open: { type: 'boolean' } }, required: ['ids'] })
    // values in one text with another sign between them are something else
    expect(pointsOf(drafts, 'list-a', 'not_in_address')[0]!.text).toContain('`near`')
    expect(problemsOf(drafts.finds)).toEqual([])
  })

  test('groups in the address are left out, and that is said', async () => {
    const drafts = await draftsOf(fileOf({ '/a': { get: { parameters: [param('filter', 'query', { required: true, style: 'deepObject', schema: group({ name: text }) }), param('ids', 'query', { explode: false, schema: { type: 'array', items: text } })], ...id } } }))
    expect(read(drafts, 'GET /a').input.properties).toEqual({ ids: { type: 'string', description: 'One value, or several with a comma between them.' } })
    expect(pointsOf(drafts, 'list-a', 'not_in_address')).toMatchObject([{ risk: 'middle', text: '`filter` is a list or a group in the address of the call, which the draft cannot write. The service needs it.' }])
  })

  test('a path that a call cannot have is left out with its reason', async () => {
    const drafts = await draftsOf(fileOf({ '/a?x={x}': { get: id }, '/b#part': { get: id }, '/c/../../d': { get: id }, 'no-slash': { get: id }, 'x-more': { get: id }, '/ok': { get: id } }))
    expect(drafts.counts.reads).toBe(1)
    expect(drafts.leftOut.map(({ place, code }) => [place, code])).toEqual([['GET /a?x={x}', 'bad_path'], ['GET /b#part', 'bad_path'], ['GET /c/../../d', 'bad_path']])
  })
})

describe('headers, cookies and the sign-in', () => {
  test('the sign-in belongs to the connection, so no draft asks for it', async () => {
    const drafts = await draftsOf(fileOf({
      '/a': { get: { parameters: [param('X-Api-Key', 'header', { required: true }), param('Authorization', 'header', { required: true }), param('api_key', 'query')], ...id } },
      '/login': { post: { requestBody: { content: { 'application/x-www-form-urlencoded': { schema: group({ grant_type: text }) } } }, ...id } },
      '/v1/token': { post: { ...takes(group({ user: text })), ...id } },
    }, { components: { securitySchemes: { k: { type: 'apiKey', in: 'header', name: 'x-api-key' }, q: { type: 'apiKey', in: 'query', name: 'api_key' }, o: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: 'https://made-up.test/v1/token', scopes: {} } } } } } }))
    expect(read(drafts, 'GET /a').input).toEqual({ type: 'object', properties: {} })
    expect(pointsOf(drafts, 'list-a').map(({ code }) => code)).not.toContain('header')
    expect(drafts.leftOut.map(({ place, code }) => [place, code])).toEqual([['POST /login', 'sign_in'], ['POST /v1/token', 'sign_in']])
  })

  test('a header with one possible value is filled in, and the others are said', async () => {
    const drafts = await draftsOf(fileOf({ '/a': { get: { parameters: [param('X-Version', 'header', { required: true, schema: { type: 'string', enum: ['7'] } }), param('X-Region', 'header', { required: true, schema: { type: 'string', default: 'eu' } }), param('X-Tenant', 'header', { required: true }), param('X-Trace', 'header'), param('session', 'cookie', { required: true })], ...id } } }))
    expect(read(drafts, 'GET /a').call).toMatchObject({ headers: { 'X-Version': '7', 'X-Region': 'eu' } })
    expect(pointsOf(drafts, 'list-a', 'header')).toMatchObject([{ risk: 'middle', text: 'The service needs the header `X-Tenant`. A header has a fixed value here: write it into `call.headers`.' }])
    expect(pointsOf(drafts, 'list-a', 'cookie')[0]!.text).toContain('`session`')
  })

  test('a value for a header from the file cannot bring an expression along', async () => {
    const drafts = await draftsOf(fileOf({ '/a': { post: { parameters: [param('X-A', 'header', { required: true, schema: { type: 'string', enum: ['${secrets.key}'] } }), param('X-B', 'header', { required: true, schema: { type: 'string', enum: ['a\r\nX-Evil: 1'] } })], ...id } } }))
    expect(action(drafts, 'POST /a').call).toEqual({ method: 'POST', path: '/a' })
    expect(pointsOf(drafts, 'create-a', 'header')[0]!.text).toContain('`X-A` and `X-B`')
  })

  test('the key against repeated calls: in a header or in the body, and the program writes it, not the agent', async () => {
    const drafts = await draftsOf(fileOf({
      '/a': { post: { parameters: [param('Idempotency-Key', 'header')], ...takes(group({ name: text })), ...id } },
      '/b': { post: { ...takes(group({ name: text, idempotency_key: text })), ...id } },
      '/c': { post: { parameters: [param('X-Request-Id', 'header', { description: 'Makes the call idempotent.' })], ...id } },
      '/d': { post: id },
    }))
    expect(['/a', '/b', '/c', '/d'].map((path) => action(drafts, `POST ${path}`).key_sent_as)).toEqual([{ header: 'Idempotency-Key' }, { field: 'idempotency_key' }, { header: 'X-Request-Id' }, 'none'])
    expect(at(drafts, 'POST /b')['input']).toEqual({ type: 'object', properties: { name: text }, required: ['name'] })
    expect(drafts.open.filter(({ code }) => code === 'repeat').map(({ entry }) => entry!.id)).toEqual(['create-d'])
    expect(problemsOf(drafts.finds)).toEqual([])
  })
})

describe('what is sent and what comes back', () => {
  test('a body that is not JSON, and a file, are left out with the reason', async () => {
    const content = (...types: string[]) => ({ requestBody: { content: Object.fromEntries(types.map((type) => [type, { schema: group({ file: { type: 'string', format: 'binary' } }) }])) }, ...id })
    const drafts = await draftsOf(fileOf({ '/form': { post: content('application/x-www-form-urlencoded') }, '/file': { post: content('multipart/form-data') }, '/raw': { put: content('application/octet-stream') }, '/xml': { post: content('application/xml') }, '/both': { post: content('multipart/form-data', 'application/json') } }))
    expect(drafts.leftOut.map(({ place, code, text: says }) => [place, code, says])).toEqual([
      ['POST /form', 'body_not_json', 'It takes a form (application/x-www-form-urlencoded). A draft can only send JSON.'],
      ['POST /file', 'body_not_json', 'It takes a file or a form with parts (multipart/form-data). A draft can only send JSON.'],
      ['PUT /raw', 'body_not_json', 'It takes a file or a form with parts (application/octet-stream). A draft can only send JSON.'],
      ['POST /xml', 'body_not_json', 'It takes something else than JSON (application/xml). A draft can only send JSON.'],
    ])
    // Where JSON is one of several ways, it is taken. The file inside it is named.
    expect(pointsOf(drafts, 'create-both', 'file')).toMatchObject([{ risk: 'middle' }])
  })

  test('an answer that is no JSON cannot be read, but an action may answer with anything', async () => {
    const pdf = { responses: { 200: { content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } } } } }
    const drafts = await draftsOf(fileOf({ '/a': { get: pdf, post: pdf } }))
    expect(drafts.leftOut).toMatchObject([{ place: 'GET /a', code: 'answer_not_json', text: 'It answers with application/pdf. A draft can only read JSON.' }])
    expect(action(drafts, 'POST /a')).not.toHaveProperty('output')
  })

  test('JSON with a type of its own is asked for by that name', async () => {
    const own = { 'application/vnd.made-up+json; charset=utf-8': { schema: group({ id: text }) } }
    const drafts = await draftsOf(fileOf({ '/a': { post: { requestBody: { content: own }, responses: { 201: { content: own } } } } }))
    expect(action(drafts, 'POST /a').call).toMatchObject({ headers: { 'Content-Type': 'application/vnd.made-up+json', Accept: 'application/vnd.made-up+json' } })
  })

  test('a list as the whole body, and a list as the answer of an action', async () => {
    const drafts = await draftsOf(fileOf({ '/a': { post: { ...takes({ type: 'array', items: text }), ...answers({ type: 'array', items: text }) } } }))
    expect(action(drafts, 'POST /a')).toMatchObject({ call: { body: '${input.body}' }, input: { properties: { body: { type: 'array', items: text } }, required: ['body'] } })
    expect(action(drafts, 'POST /a')).not.toHaveProperty('output')
    expect(pointsOf(drafts, 'create-a', 'answer_is_no_group')).toHaveLength(1)
    expect(problemsOf(drafts.finds)).toEqual([])
  })

  test('"accepted" is not "done": the draft asks after what time it is', async () => {
    const drafts = await draftsOf(fileOf({ '/a': { post: { responses: { 202: json(group({ id: text })) } } } }))
    expect(pointsOf(drafts, 'create-a', 'later')).toMatchObject([{ kind: 'question', field: 'check.late' }])
  })

  test('more than 200 inputs: those that are needed stay', async () => {
    const drafts = await draftsOf(fileOf({ '/a': { post: { parameters: Array.from({ length: 150 }, (_, index) => param(`q${index}`, 'query')), ...takes(group(Object.fromEntries(Array.from({ length: 150 }, (_, index) => [`b${index}`, text])), ['b149'])), ...id } } }))
    const { input } = action(drafts, 'POST /a')
    expect(Object.keys(input.properties)).toHaveLength(200)
    expect(input.required).toEqual(['b149'])
    expect(pointsOf(drafts, 'create-a', 'too_many_inputs')).toHaveLength(1)
    expect(problemsOf(drafts.finds)).toEqual([])
  })

  test('a read that wants a body, and an operation with an address of its own', async () => {
    const drafts = await draftsOf(fileOf({ '/a': { get: { ...takes(ref('X')), ...id }, delete: { servers: [{ url: 'https://other.test' }], ...id } } }, { components: { schemas: { X: group({ q: text }) } }, servers: [{ url: 'https://made-up.test' }] }))
    expect(pointsOf(drafts, 'list-a', 'body_ignored')).toHaveLength(1)
    expect(pointsOf(drafts, 'delete-a', 'other_address')[0]!.text).toContain('`https://other.test`')
    expect(drafts.service).toEqual({ title: 'Made up', version: '1', openapi: '3.1.0', addresses: ['https://made-up.test'] })
  })
})
