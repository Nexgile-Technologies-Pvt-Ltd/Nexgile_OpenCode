/** Agents of other platforms ask ours (OPN-4), without a database: how a request is read, what a message means for a workflow, and what its card says. */
import { createPublicKey, verify } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { readCard } from '@nexgile/agent-spec/a2a'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { PublicFace } from '@nexgile/agent-runtime/public-agents'
import type { AskedTaskRow } from '@nexgile/agent-runtime/store'
import type { AgentPackage, ObjectData } from '@nexgile/agent-spec/schema'
import { type RealPeople, realPeopleWords } from '@nexgile/agent-spec/tests-reach'
import { cardOf, CardSigner, fieldForText, FORM_EXTENSION, sampleInput } from '../asked/card.ts'
import { meantBy, saidIn } from '../asked/input.ts'
import type { Asking } from '../asked/operations.ts'
import { AskedError, assertVersion, type Part, readRequest } from '../asked/protocol.ts'
import { streamOf } from '../asked/stream.ts'
import { approvalToAsk, forReal } from '../asked/tasks.ts'
import { visitorsCardOf } from '../asked/without-key.ts'
import { askerOf } from '../asked/who.ts'
import type { Runtime } from '../runtime.ts'

/** What is refused, as the caller reads it: each field with its words. */
function refused(work: () => unknown): { code: string; fields: Record<string, string> } {
  try {
    work()
  } catch (error) {
    if (error instanceof AskedError) return { code: error.code, fields: Object.fromEntries((error.more.violations ?? []).map(({ field, description }) => [field, description])) }
    throw error
  }
  throw new Error('It was taken.')
}

describe('a request', () => {
  const message = { messageId: 'm-1', role: 'ROLE_USER', parts: [{ text: 'Hello' }] }

  test('is read with the names of the document and with those of its file', () => {
    expect(readRequest('SendMessage', { message: { message_id: 'm-1', context_id: 'c-1', role: 'ROLE_USER', parts: [{ text: 'Hello', media_type: 'text/plain' }] }, configuration: { return_immediately: true, history_length: 0 } }))
      .toEqual({ message: { messageId: 'm-1', contextId: 'c-1', role: 'ROLE_USER', parts: [{ text: 'Hello', mediaType: 'text/plain' }] }, configuration: { returnImmediately: true, historyLength: 0 } })
  })
  test('can hold more than this Runtime knows, and an empty text is no value', () => {
    expect(readRequest('SendMessage', { message: { ...message, taskId: '', contextId: null, extensions: ['x'] }, tenant: 'x' })).toEqual({ message } as never)
    expect(readRequest('ListTasks', { pageSize: '20', includeArtifacts: 'true', status: '' })).toEqual({ pageSize: 20, includeArtifacts: true })
  })
  test('that names no state as the kits do wants every state', () => {
    expect(readRequest('ListTasks', { status: 'TASK_STATE_UNSPECIFIED', pageSize: 2 })).toEqual({ pageSize: 2 })
    expect(() => readRequest('ListTasks', { status: 'UNRECOGNIZED' })).toThrow('status is not one of TASK_STATE_SUBMITTED')
  })
  test('that is refused says so by a name, in both ways, or the kits lose the words on the way', async () => {
    const error = new AskedError('INVALID_PARAMS', 'No.', { violations: [{ field: 'message.parts', description: 'is empty' }] })
    const details = [
      { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'INVALID_PARAMS', domain: 'nexgile.agent-runtime' },
      { '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.parts', description: 'is empty' }] },
    ]
    expect(await error.toHttp().json()).toEqual({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'No.', details } })
    expect(await error.toRpc(7).json()).toEqual({ jsonrpc: '2.0', id: 7, error: { code: -32602, message: 'No.', data: details } })
    expect(await new AskedError('TASK_NOT_FOUND', 'No.').toHttp().json()).toMatchObject({ error: { details: [{ reason: 'TASK_NOT_FOUND', domain: 'a2a-protocol.org' }] } })
  })
  test('that does not fit names each field', () => {
    expect(refused(() => readRequest('SendMessage', {}))).toEqual({ code: 'INVALID_PARAMS', fields: { message: 'is missing' } })
    expect(refused(() => readRequest('SendMessage', [])).fields).toEqual({ params: 'is not an object' })
    expect(refused(() => readRequest('SendMessage', { message: { messageId: 7, role: 'user', parts: [] }, configuration: 'x' })).fields).toEqual({
      'message.messageId': 'is not a text', 'message.role': 'is not ROLE_USER', 'message.parts': 'is empty', configuration: 'is not an object',
    })
    expect(refused(() => readRequest('ListTasks', { pageSize: 1.5, status: 'DONE', statusTimestampAfter: 'yesterday', includeArtifacts: 'x' })).fields).toMatchObject({
      pageSize: 'is not a whole number', statusTimestampAfter: 'is not a time such as 2027-01-15T10:00:00.000Z', includeArtifacts: 'is not true or false',
    })
  })
  test.each<[string, unknown, string]>([
    ['nothing', {}, 'holds none of text, raw, url and data'],
    ['two things', { text: 'a', url: 'https://a.test' }, 'holds text and url, and only one of them is possible'],
  ])('with a part that holds %s is refused', (_, part, words) => {
    expect(refused(() => readRequest('SendMessage', { message: { ...message, parts: [part] } })).fields).toEqual({ 'message.parts[0]': words })
  })
  test('can hold nothing as data, and an empty text', () => {
    expect(readRequest('SendMessage', { message: { ...message, parts: [{ data: null }, { text: '' }] } }).message.parts).toEqual([{ data: null }, { text: '' }])
  })
  test('with bytes that are no base64 is refused', () => {
    expect(refused(() => readRequest('SendMessage', { message: { ...message, parts: [{ raw: 'ä b' }] } })).fields).toEqual({ 'message.parts[0].raw': 'is not base64' })
  })

  test('names its version in a header or in its address, and is 0.3 without one', () => {
    const asked = (header: string | null, search = '') => () => assertVersion(new Request(`http://a.test/a2a/finance/x${search}`, { headers: header === null ? {} : { 'a2a-version': header } }))
    for (const one of [asked('1.0'), asked('1.0.3'), asked(null, '?A2A-Version=1.0')]) expect(one).not.toThrow()
    for (const one of [asked(null), asked(''), asked('0.3'), asked('1.1'), asked('2.0'), asked('1'), asked('1.0; x')]) expect(refused(one).code).toBe('VERSION_NOT_SUPPORTED')
  })
})

const FORM: ObjectData = {
  type: 'object',
  properties: {
    order: { type: 'string', description: 'As on the bill' }, pieces: { type: 'integer', minimum: 1 }, photo: { type: 'string', format: 'file', types: ['image/png'] }, bills: { type: 'array', items: { type: 'string', format: 'file' } },
  },
  required: ['order'],
}
const NOTE: ObjectData = { type: 'object', properties: { note: { type: 'string' } } }

describe('a message to a workflow', () => {
  const meant = (parts: Part[], form = FORM, takesFiles = true) => meantBy({ parts }, form, { takesFiles })
  const raw = Buffer.from('ÿþ?').toString('base64')

  test('is its data, also from several parts and from a text in JSON', () => {
    expect(meant([{ data: { order: 'A-1' } }, { data: { pieces: 2 } }]).input).toEqual({ order: 'A-1', pieces: 2 })
    expect(meant([{ text: ' {"order": "A-1"}' }]).input).toEqual({ order: 'A-1' })
    expect(meant([{ data: { order: 'A-1' }, mediaType: 'application/vnd.shop+json; charset=utf-8' }]).input).toEqual({ order: 'A-1' })
    // the same value twice says nothing new
    expect(meant([{ data: { order: 'A-1' } }, { data: { order: 'A-1' } }]).input).toEqual({ order: 'A-1' })
  })
  test('is a text, for the one field that it can be meant for', () => {
    expect(meant([{ text: 'Order A-1' }, { text: 'in blue' }]).input).toEqual({ order: 'Order A-1\nin blue' })
    expect(meant([{ text: 'Broken' }], NOTE).input).toEqual({ note: 'Broken' })
    // it begins like JSON and is none
    expect(meant([{ text: '{broken' }], NOTE).input).toEqual({ note: '{broken' })
    expect(refused(() => meant([{ text: 'Broken' }], { type: 'object', properties: { pieces: { type: 'integer' } }, required: ['pieces'] }))).toMatchObject({ code: 'INVALID_PARAMS', fields: { 'message.parts[0].text': expect.stringContaining('this agent has no field for it. It takes one part "data" with these fields: pieces (a whole number).') } })
    expect(Object.keys(refused(() => meant([{ data: { order: 'A-1' } }, { text: 'and another word' }])).fields)).toEqual(['message.parts[1].text'])
    expect(refused(() => meant([{ text: '  ' }])).fields['message.parts[0].text']).toStartWith('is empty.')
  })
  test('that says two different things about one field is refused', () => {
    expect(refused(() => meant([{ data: { order: 'A-1' } }, { text: '{"order":"A-2"}' }])).fields).toEqual({ 'message.parts[1].text.order': 'is there twice, with different values' })
  })
  test.each<[string, Part, string]>([['a list', { data: ['A-1'] }, 'message.parts[0].data'], ['a word', { data: 'A-1' }, 'message.parts[0].data'], ['nothing', { data: null }, 'message.parts[0].data'], ['a text that says that it is JSON', { text: 'A-1', mediaType: 'application/json' }, 'message.parts[0].text']])('is not data when it is %s', (_, part, field) => {
    expect(Object.keys(refused(() => meant([part])).fields)).toEqual([field])
  })
  test('can bring files beside it, each for the field that it names', () => {
    const { files, input } = meant([{ data: { order: 'A-1' } }, { raw, metadata: { field: 'photo' }, filename: 'Foto.png', mediaType: 'Image/PNG; x=1' }, { raw, metadata: { field: 'bills' } }])
    expect(input).toEqual({ order: 'A-1' })
    expect(files.map(({ field, name, type, at, bytes }) => [field, name, type, at, Buffer.from(bytes).toString()])).toEqual([['photo', 'Foto.png', 'image/png', 'message.parts[1]', 'ÿþ?'], ['bills', 'file', 'application/octet-stream', 'message.parts[2]', 'ÿþ?']])
    expect(refused(() => meant([{ data: { order: 'A-1' } }, { raw }])).fields).toEqual({ 'message.parts[1].metadata.field': 'names the field for this file: photo, bills' })
    expect(refused(() => meant([{ data: { order: 'A-1' } }, { raw, metadata: { field: 'order' } }])).fields).toEqual({ 'message.parts[1].metadata.field': 'names the field for this file: photo, bills' })
    expect(refused(() => meant([{ data: { order: 'A-1', photo: 'file-1' } }, { raw, metadata: { field: 'photo' } }])).fields).toEqual({ 'message.parts[1]': 'is for the field photo, which has a value already' })
  })
  test('names a field for files in a group with its way, as over REST', () => {
    const form: ObjectData = { type: 'object', properties: { photo: { type: 'string', format: 'file' }, sender: { type: 'object', properties: { letter: { type: 'string', format: 'file' }, name: { type: 'string' } } }, lines: { type: 'array', items: { type: 'object', properties: { bill: { type: 'string', format: 'file' } } } } } }
    const { files, input, placeOf } = meant([{ data: { sender: { name: 'Ada' } } }, { raw, metadata: { field: 'sender.letter' } }], form)
    expect([input, files.map(({ field }) => field)]).toEqual([{ sender: { name: 'Ada' } }, ['sender.letter']])
    expect(['sender.letter', 'sender.name', 'sender'].map(placeOf)).toEqual(['message.parts[1]', 'message.parts[0].data.sender.name', 'message.parts[0].data.sender'])
    expect(refused(() => meant([{ raw, metadata: { field: 'lines.0.bill' } }], form)).fields).toEqual({ 'message.parts[0].metadata.field': 'names the field for this file: photo, sender.letter' })
  })
  test('reads base64 of both kinds', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index)
    for (const way of ['base64', 'base64url'] as const) expect(new Uint8Array(saidIn({ parts: [{ raw: Buffer.from(bytes).toString(way) }] }, { takesFiles: true }).files[0]!.bytes)).toEqual(bytes)
  })
  test('brings neither an address, nor a file where none is taken, nor data of another type', () => {
    for (const work of [() => meant([{ url: 'http://169.254.169.254/' }]), () => meant([{ raw }], NOTE), () => meant([{ raw }], FORM, false), () => meant([{ data: {}, mediaType: 'text/xml' }])]) expect(refused(work).code).toBe('CONTENT_TYPE_NOT_SUPPORTED')
  })
  test('is told where a field that does not fit stands in what was sent', () => {
    const { placeOf } = meant([{ text: '{"order":"A-1"}' }, { data: { pieces: 0 } }, { raw, metadata: { field: 'photo' } }])
    expect(['order', 'pieces', 'photo', 'lines.0.price', 'input', ''].map(placeOf)).toEqual(['message.parts[0].text.order', 'message.parts[1].data.pieces', 'message.parts[2]', 'message.parts[0].text.lines.0.price', 'message.parts[0].text', 'message.parts[0].text'])
  })
})

/** The model of a package with these workflows. */
function modelOf(files: Record<string, string>): AgentPackage {
  const read = readPackage(packageOf(files))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}
const withText = (id: string, change: (text: string) => string, more: Parameters<typeof workflow>[0] = {}): Record<string, string> => Object.fromEntries(Object.entries(workflow({ id, ...more })).map(([path, text]) => [path, change(text)]))

describe('the card of a workflow', () => {
  const place = { url: 'https://agents.acme.test/a2a/finance/returns', area: 'finance', signIns: { program: null, person: null }, hasKeysOfPeople: false, canCallBack: false, isForTests: false }
  const card = (files: Record<string, string>, id: string, how = { isLong: false }, where: Parameters<typeof cardOf>[0] = place): any => cardOf(where, { kind: 'workflow', pkg: modelOf(files), id }, how)

  test('is one of the protocol, and says what has to be sent', () => {
    const one = card(workflow(), 'returns')
    expect(readCard(one)).toMatchObject({ ok: true })
    expect(one).toMatchObject({ name: 'Take back an order', supportedInterfaces: [{ protocolBinding: 'JSONRPC', protocolVersion: '1.0' }, { protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }], capabilities: { pushNotifications: false }, skills: [{ id: 'returns', tags: ['finance', 'orders'], examples: ['{"order":"<order>"}'] }] })
    expect(one.description).toBe('What comes back to the shop. Send one part "data" with order (text). Can be there too: pieces (a whole number), note (text).')
    expect(one.capabilities.extensions).toBeUndefined()
    expect(JSON.stringify(one)).not.toContain('role:')
  })
  test('from an area for tests says so first, because the list of another program shows the same agent of the real work beside it', () => {
    const [real, one] = [false, true].map((isForTests) => card(workflow(), 'returns', { isLong: false }, { ...place, isForTests }))
    expect([one.name, one.skills[0].name]).toEqual(['Test: Take back an order', 'Test: Take back an order'])
    expect(one.description).toBe(`This agent is there for tests, not for real work. ${real.description}`)
    expect(one.skills[0].description).toBe('This agent is there for tests, not for real work. What comes back to the shop.')
    expect(readCard(one)).toMatchObject({ ok: true })
    expect(JSON.stringify(real)).not.toMatch(/Test: |for tests/)
  })
  test('so does the card that everybody may read, in its own language', () => {
    const face = { name: 'Hilfe für den Laden', greeting: 'Was suchen Sie?', language: 'de', data: null, privacy: null, questions: [], canHandOver: false } as unknown as PublicFace
    const [real, one] = [face, { ...face, isForTests: true as const }].map((face) => visitorsCardOf({ url: 'https://agents.acme.test/a2a/kiosk/help', version: '1.0.0', face }) as any)
    expect([one.name, one.skills[0].name, one.description]).toEqual(['Test: Hilfe für den Laden', 'Test: Hilfe für den Laden', 'Dieser Agent ist für Tests da, nicht für echte Arbeit.\n\nWas suchen Sie?'])
    expect([real.name, real.description]).toEqual(['Hilfe für den Laden', 'Was suchen Sie?'])
    expect(readCard(one)).toMatchObject({ ok: true })
  })
  test('has the fields as JSON Schema for whoever may ask', () => {
    const [{ uri, params }] = card(workflow(), 'returns', { isLong: true }).capabilities.extensions
    expect(uri).toBe(FORM_EXTENSION)
    expect(params.input).toMatchObject({ type: 'object', required: ['order'], properties: { pieces: { type: 'integer', minimum: 1 } } })
  })
  test('names the kinds of its files, also of those inside of others, and says so when it needs nothing', () => {
    const file = (types: string) => `{ type: string, format: file, types: [${types}] }`
    const takes = (properties: string) => card(withText('gives', (text) => text.replace(/^input:\n( .*\n)+/m, `input: { type: object, properties: { ${properties} } }\n`).replaceAll('${input.order}', '${run.id}')), 'gives')
    const sender = `sender: { type: object, properties: { letters: { type: array, maxItems: 5, items: ${file('application/pdf, image/png')} }, name: { type: string } } }`
    expect(takes(`photo: ${file('image/png')}, ${sender}`).defaultInputModes).toEqual(['application/json', 'image/png', 'application/pdf'])
    // nobody could say for which entry of a list a file is
    expect(takes(`lines: { type: array, maxItems: 5, items: { type: object, properties: { bill: ${file('text/csv')} } } }`).defaultInputModes).toEqual(['application/json'])
    expect(takes('').description).toEndWith('It needs no fields: send {} as data.')
  })
  test('says what comes back: a text where there is a sentence, one text alone or nothing, and data where there is some', () => {
    const outputs = (change: (text: string) => string): string[] => card(withText('gives', change), 'gives').defaultOutputModes
    const gives = (output: string) => (text: string) => text.replace('deadline: 1d', `output: ${output}\ndeadline: 1d`)
    const sentence = (text: string) => text.replace('result: taken }', 'result: taken, message: "We took it." }')
    const inside = (text: string) => text.replace('steps:\n', `steps:\n  - { id: which, title: Which?, kind: choose, branches: [{ id: a, title: A, when: '\${input.order} == "1"', steps: [{ id: no, title: No, kind: end, result: refused, message: "Not this one." }] }], otherwise: { steps: [] } }\n`)
    expect(outputs((text) => text)).toEqual(['text/plain'])
    expect(outputs(gives('{ told: "${input.order}" }'))).toEqual(['application/json', 'text/plain'])
    expect(outputs(gives('{ told: "${input.order}", twice: "${input.order}" }'))).toEqual(['application/json'])
    expect(outputs((text) => sentence(gives('{ told: "${input.order}", twice: "${input.order}" }')(text)))).toEqual(['application/json', 'text/plain'])
    expect(outputs((text) => inside(gives('{ told: "${input.order}", twice: "${input.order}" }')(text)))).toEqual(['application/json', 'text/plain'])
  })
  test('names the ways to sign in that hold for it, and no other', () => {
    const signIns = { program: { tokenUrl: 'https://login.acme.test/token', scopes: ['agents'] }, person: 'https://login.acme.test/.well-known/openid-configuration' }
    const waysOf = (triggers: string, ways = signIns as typeof signIns | typeof place.signIns): string[] => Object.keys(card(workflow({ triggers }), 'returns', { isLong: false }, { ...place, signIns: ways }).securitySchemes)
    expect(waysOf('- { id: a, kind: manual }\n  - { id: b, kind: api }')).toEqual(['key', 'program', 'person'])
    expect(waysOf('- { id: b, kind: api }')).toEqual(['key', 'program'])
    expect(waysOf('- { id: a, kind: manual }')).toEqual(['person'])
    // with a key that somebody has made for one example, a program speaks for them (TLK-3)
    expect(Object.keys(card(workflow({ triggers: '- { id: a, kind: manual }' }), 'returns', { isLong: false }, { ...place, signIns, hasKeysOfPeople: true }).securitySchemes)).toEqual(['key', 'person'])
    expect(waysOf('- { id: b, kind: api }', place.signIns)).toEqual(['key'])
  })
})

describe('the signature of a card', () => {
  const signer = new CardSigner({ current: 'new', keys: new Map([['new', new Uint8Array(32).fill(7)], ['old', new Uint8Array(32).fill(8)]]) })
  const sorted = (value: unknown): unknown => (Array.isArray(value) ? value.map(sorted) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).sort(([one], [other]) => (one < other ? -1 : 1)).map(([name, one]) => [name, sorted(one)])) : value)
  const fits = (card: any, text: string): boolean => card.signatures.some((one: { protected: string; signature: string }) => {
    const { kid } = JSON.parse(Buffer.from(one.protected, 'base64url').toString()) as { kid: string }
    const jwk = (signer.publicKeys() as { keys: Array<{ kid: string }> }).keys.find((key) => key.kid === kid)!
    return verify('sha256', Buffer.from(`${one.protected}.${Buffer.from(text).toString('base64url')}`), { key: createPublicKey({ key: jwk as never, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(one.signature, 'base64url'))
  })
  const plain = { name: 'Refund', description: 'Looks at refunds.', supportedInterfaces: [], version: '1.0.0', capabilities: {}, defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain'], skills: [{ id: 'refund', name: 'Refund', description: 'Looks.', tags: ['finance'] }] }
  test('fits what the document of the protocol covers, and what its kits cover, which leave out what is empty', () => {
    const { card } = signer.sign(plain, 'https://agents.acme.test/a2a/keys')
    expect(fits(card, JSON.stringify(sorted(plain)))).toBe(true)
    const { supportedInterfaces: _, capabilities: __, ...full } = plain
    expect(fits(card, JSON.stringify(sorted(full)))).toBe(true)
    expect(fits(card, JSON.stringify(sorted({ ...plain, name: 'Refunds' })))).toBe(false)
  })
  test('fits a name in German also for the kits for Python that write each such letter with its number', () => {
    const german = { ...plain, name: 'Größe prüfen 🚚' }
    const { card } = signer.sign(german, 'https://agents.acme.test/a2a/keys')
    const text = JSON.stringify(sorted(german))
    expect(fits(card, text)).toBe(true)
    expect(fits(card, text.replace('Größe prüfen 🚚', 'Gr\\u00f6\\u00dfe pr\\u00fcfen \\ud83d\\ude9a'))).toBe(true)
    expect(fits(card, text.replace('Größe', 'Grösse'))).toBe(false)
  })
})

describe('whoever asks', () => {
  const asks = (headers: Record<string, string>, asAdministrator = () => Promise.resolve(null) as Promise<unknown>) =>
    askerOf({ settings: {}, store: { asAdministrator }, clock: { now: () => new Date() } } as unknown as Runtime, new Request('http://127.0.0.1', { headers }), 'finance').then(() => null, (reason: unknown) => reason as AskedError)
  const authorization = `Bearer nxa_${'x'.repeat(43)}`
  test('without a word of who it is hears how it signs in', async () => {
    const [nobody, unknown] = [await asks({}), await asks({ authorization })]
    expect([nobody?.code, nobody?.message]).toEqual(['NOT_SIGNED_IN', 'Sign in first: send an access key as "Authorization: Bearer <key>". The card says which other ways there are.'])
    expect([unknown?.code, unknown?.message]).toEqual(['NOT_SIGNED_IN', 'This access key is not known here, or it has ended.'])
  })
  test('is not told that its key is wrong when nobody can look', async () => {
    const away = new Error('The database does not answer.')
    expect(await asks({ authorization }, () => Promise.reject(away))).toBe(away as never)
  })
})

test('a Runtime that ends opens no line, and says when to come again', async () => {
  const asking = { runtime: { programs: { closing: AbortSignal.abort() } }, request: new Request('http://127.0.0.1'), asker: {}, offer: {} } as unknown as Asking
  const error = await streamOf(asking, {} as AskedTaskRow, { isAnswer: true, wrap: (event) => event }).then(() => null, (reason: unknown) => reason as AskedError)
  expect([error?.code, error?.more.headers]).toEqual(['AWAY', { 'retry-after': '1' }])
})

describe('the field for a text', () => {
  test('is the one that has to be there, or the only one', () => {
    expect(fieldForText(FORM)).toBe('order')
    expect(fieldForText(NOTE)).toBe('note')
    expect(fieldForText({ type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } } })).toBeNull()
    expect(fieldForText({ type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } }, required: ['a', 'b'] })).toBeNull()
    expect(fieldForText({ type: 'object', properties: { a: { type: 'string', enum: ['x'] } }, required: ['a'] })).toBeNull()
    expect(fieldForText({ type: 'object', properties: { a: { type: 'string', format: 'date' } }, required: ['a'] })).toBeNull()
    expect(fieldForText({ type: 'object', properties: {} })).toBeNull()
  })
})

test('an example holds what has to be there, and no file', () => {
  expect(sampleInput({
    type: 'object', properties: {
      a: { type: 'string', enum: ['x', 'y'] }, b: { type: 'string', format: 'decimal', minimum: '1.50' }, c: { type: 'array', items: { type: 'object', properties: { day: { type: 'string', format: 'date' }, left: { type: 'string' } }, required: ['day'] } },
      d: { type: 'boolean' }, e: { type: 'integer', minimum: 7 }, f: { type: 'string', format: 'file' }, g: { type: 'string' },
    }, required: ['a', 'b', 'c', 'd', 'e', 'f'],
  })).toEqual({ a: 'x', b: '1.50', c: [{ day: '2027-01-15' }], d: true, e: 7 })
})

test('an approval that another program shows to the person: only in an area for tests, with a system that nobody has called one for tests, it says that it can happen for real', () => {
  const asked = (more: object) => approvalToAsk({ kind: 'approval', id: 'a1', runId: 'r1', title: 'Book the refund', about: { action: 'book-refund', effect: 'final', ...more } })
  const [plain, data] = asked({})
  expect(plain!.text).toStartWith('Book the refund\n\nThis needs your yes.')
  expect(data!.data).toEqual({ approval: 'a1', title: 'Book the refund', action: 'book-refund', effect: 'final' })
  const [real, more] = asked({ realSystem: 'ledgerly' })
  expect(real!.text).toContain('Book the refund\n\nThis comes from an area for tests, but nothing says that the system behind "ledgerly" is one for tests too. So it can happen for real. This needs your yes.')
  expect(more!.data).toMatchObject({ realSystem: 'ledgerly' })
})

test('in an area for tests, another program hears who would get it for real all the same', () => {
  const view = (real: Partial<RealPeople>, input: object = { to: ['anna@lampworld.com', 'mia@acme.test'] }) => ({
    input, realSystem: 'mail', checks: [{ name: 'a test for real people', reason: realPeopleWords({ at: [], inPackage: false, answers: false, everybody: false, ...real }), isAway: false, judged: null }],
  }) as unknown as Parameters<typeof forReal>[0]
  expect(forReal(view({ at: ['/to/0'] }))).toEqual({ realPeople: ['anna@lampworld.com'] })
  expect(forReal(view({ answers: true, everybody: true, inPackage: true }))).toEqual({ realPeople: ['an address that stands in the package', 'whoever is answered', 'everybody who can read it'] })
  expect(forReal(view({ at: ['/to/0'] }, {}))).toEqual({ realPeople: ['somebody outside of the company'] })
  expect([forReal({ ...view({}), checks: [] }), forReal({ checks: [], input: {} })]).toEqual([{ realSystem: 'mail' }, {}])
  const [text, data] = approvalToAsk({ kind: 'approval', id: 'a1', runId: 'r1', title: 'Send the letter', about: { action: 'send-letter', effect: 'final', ...forReal(view({ at: ['/to/0'], answers: true })) } })
  expect(text!.text).toContain('This comes from an area for tests, but after a yes it goes out for real, to: anna@lampworld.com; whoever is answered. Show that to the person first. This needs your yes.')
  expect(data!.data).toMatchObject({ realPeople: ['anna@lampworld.com', 'whoever is answered'] })
})

test('an approval that another program shows to the person says when nothing proves who sent the email behind it', () => {
  const asked = (mailSender: string) => approvalToAsk({ kind: 'approval', id: 'a1', runId: 'r1', title: 'Change the bank details', about: { action: 'change-bank', effect: 'final', mailSender } })
  expect(asked('not_proven')[0]!.text).toContain('Nothing proves that the email behind this comes from the address in it, so ask the person another way first. This needs your yes.')
  expect(asked('failed')[0]!.text).toContain('The check of who sent the email behind this has failed: most often somebody else wrote this address into it. This needs your yes.')
  expect(asked('failed')[1]!.data).toMatchObject({ mailSender: 'failed' })
})

test('an approval that another program shows to the person says when the email behind it is written to somebody else', () => {
  const [words, data] = approvalToAsk({ kind: 'approval', id: 'a1', runId: 'r1', title: 'Cancel the order', about: { action: 'cancel-order', effect: 'final', mailInCopy: true } })
  expect(words!.text).toContain('Cancel the order\n\nThe email behind this is written to somebody else, and the mailbox that it came into stands only in its copy, so ask whether they do it already. This needs your yes.')
  expect(data!.data).toMatchObject({ mailInCopy: true })
})

test('an approval for whose case something else came says it before it asks, with what is different, and that the yes has to name how many things came', () => {
  const cameAgain = { came: 2, at: '2027-01-02T09:00:00.000Z', differs: [{ path: ['amount'], before: '800.00', now: '80.00' }] }
  const [words, data] = approvalToAsk({ kind: 'approval', id: 'a1', runId: 'r1', title: 'Book the refund', about: { action: 'book-refund', effect: 'final', cameAgain } })
  expect(words!.text).toBe('Book the refund\n\nSomething else came for this case after the work on it had begun, and "cameAgain" says what is different: show that to the person first. This needs your yes. Answer with one part "data": {"approval": "a1", "answer": "yes", "cameAgain": 2}, or {"approval": "a1", "answer": "no", "reason": "…"}.')
  expect(data!.data).toMatchObject({ cameAgain })
})

test('the day that a letter sets stands before the question', () => {
  const wantedBy = { what: 'answer', day: '2027-01-12', isOver: false, inTalk: false, isLast: true }
  const asked = (more: object) => approvalToAsk({ kind: 'approval', id: 'a1', runId: 'r1', title: 'Send the letter', about: { action: 'send-letter', effect: 'final', wantedBy: { ...wantedBy, ...more } } })
  expect(asked({})[0]!.text).toStartWith('Send the letter\n\nAn answer is wanted by 2027-01-12, as a letter in this matter says, with what happens otherwise. This needs your yes.')
  expect(asked({ what: 'offer', isOver: true, isLast: false })[0]!.text).toContain('An offer holds until 2027-01-12, as a letter in this matter says. That day is over. This needs your yes.')
  expect(asked({})[1]!.data).toMatchObject({ wantedBy })
})
