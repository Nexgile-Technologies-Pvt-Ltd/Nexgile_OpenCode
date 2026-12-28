/**
 * A made-up system that uses everything a description can say, so that the common list of tests meets each form at least once: every kind of
 * pages, every way against repeats, a refusal behind a 200, a version in the answer, a function for two requests. No real system is like this.
 */
import type { AppFunctions } from '@nexgile/agent-connectors/run'
import { type AppDescription, AppDescriptionSchema, type Examples, ExamplesSchema } from '@nexgile/agent-connectors/schema'

const both = (text: string) => ({ en: text, de: text })
const words = { en: [], de: [] }
const docs = 'https://docs.odd.example.test/api'
const text = { type: 'string' } as const
/** People choose fields by their titles. Here each field is called like its name. */
const named = (data: any): any => (data.items ? { ...data, items: named(data.items) } : { ...data, properties: Object.fromEntries(Object.entries<object>(data.properties).map(([name, field]) => [name, { ...field, title: name }])) })
const withTitles = <T extends { input: object; output: object }>(one: T): T => ({ ...one, input: named(one.input), output: named(one.output) })
const allWithTitles = <T extends { input: object; output: object }>(all: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(all).map(([name, one]) => [name, withTitles(one)]))
const entry = { type: 'object', properties: { id: text, name: text, note: text, amount: { type: 'string', format: 'decimal', sent_as: 'number' }, state: { type: 'string', enum: ['open', 'closed'] } }, required: ['id'] } as const
const list = { type: 'array', items: entry } as const
const about = (title: string) => ({ version: '1', title: both(title), words, docs })
const reads = (title: string) => ({ ...about(title), changes: false, right: 'records.read' })
const changes = (title: string) => ({ ...about(title), changes: true, undo: null, right: 'records.write' })
const search = { type: 'object', properties: { text } } as const
const codes = { state: { open: 1, closed: 2 } }

export const ODD: AppDescription = AppDescriptionSchema.parse({
  id: 'odd',
  name: 'Odd Records',
  group: 'office',
  short: both('Records'),
  words,
  docs: { url: docs, read: '2026-12-28' },
  tried_with: 'made_up_service',
  addresses: { api: 'https://${settings.site}.odd.example.test/api/v2', files: 'https://files.odd.example.test' },
  settings: { site: { title: both('Name of the site'), example: 'acme' }, mail: { title: both('Your address'), example: 'mia@acme.test', pattern: '^[^\\s@]+@[^\\s@]+$' } },
  pace: { at_once: 50 },
  sign_in: {
    key: { as: { basic: '${settings.mail}' }, title: both('Key'), from: docs, rights: 'not_told' },
    program: { token_url: 'https://login.odd.example.test/token', scope: 'records.all', audience: 'odd' },
    consent: { authorize_url: 'https://login.odd.example.test/authorize', token_url: 'https://login.odd.example.test/token', between_rights: ' ', always: ['offline'], extra: { access_type: 'offline' } },
  },
  rights: {
    'records.read': { title: both('Read records') },
    'records.write': { title: both('Read and change records'), includes: ['records.read'] },
    'records.all': { title: both('Everything'), includes: ['records.write', 'mail.send'] },
    'mail.send': { title: both('Send mail') },
  },
  rights_page: 'https://admin.odd.example.test/rights',
  account: { request: { method: 'GET', path: '/me' }, name: 'user.name', id: 'user.id' },
  actions: allWithTitles({
    'pages-by-link': { ...reads('Find by a link'), input: search, output: list, codes, request: { method: 'GET', path: '/by-link', query: { q: '${input.text}' } }, answer: { list: 'value', next: { link: ['@odd.next'] }, size: { as: '$top', most: 50 }, fields: { note: 'inner.note' } } },
    'pages-by-header': { ...reads('Find by a header'), input: search, output: list, request: { method: 'GET', path: '/by-header' + '/{text}' }, answer: { next: { link_header: true } } },
    'pages-by-number': { ...reads('Find by a number'), input: search, output: list, request: { method: 'GET', path: '/by-number', query: { q: '${input.text}' } }, answer: { list: 'items', next: { page: 'page', first: 1 }, size: { as: 'per_page', most: 5 } } },
    'pages-from-zero': { ...reads('Find from zero'), input: search, output: list, request: { method: 'POST', path: '/from-zero', body: { q: '${input.text}' } }, answer: { list: 'items', next: { page: 'page', first: 0, in: 'body' }, size: { as: 'size', most: 5, in: 'body' } } },
    'pages-by-skip': { ...reads('Find by a skip'), input: search, output: list, request: { method: 'GET', path: '/by-skip' }, answer: { list: 'items', next: { skip: 'startAt' }, size: { as: 'maxResults', most: 100 } } },
    'pages-in-body': { ...reads('Find with a body'), input: search, output: list, request: { method: 'POST', path: '/in-body', body: { find: '${input.text}' } }, answer: { list: 'found.all', next: { cursor: 'found.cursor', as: 'cursor', in: 'body' }, says_no: { at: 'error', codes: { denied: 'not_allowed', gone: 'not_found', old_token: 'sign_in_needed', busy: 'too_many_calls' } } } },
    'read-record': { ...reads('Read a record'), record: 'record/{id}', input: { type: 'object', properties: { id: text }, required: ['id'] }, output: entry, codes, request: { method: 'GET', path: '/records/{id}' }, answer: { value: 'record', version: ['record', '@odd.version'] } },
    'look-inside': { ...reads('Read with two requests'), input: { type: 'object', properties: { id: text }, required: ['id'] }, output: entry, code: 'look-inside' },
    'make-record': {
      ...changes('Make a record'), repeat: 'key', undo: 'delete-record', input: { type: 'object', properties: { id: text, name: { type: 'string', maxLength: 100 }, amount: { type: 'string', format: 'decimal', sent_as: 'number' }, state: { type: 'string', enum: ['open', 'closed'] } }, required: ['id'] }, output: entry, codes,
      request: { method: 'POST', path: '/records', headers: { 'Idempotency-Key': '${run.key}' }, body: { id: '${input.id}', name: '${input.name}', amount: '${input.amount}', state: '${input.state}' } }, answer: { value: 'record' },
    },
    'make-marked': {
      ...changes('Make a record with our number'), repeat: 'look', input: { type: 'object', properties: { id: text }, required: ['id'] }, output: entry,
      request: { method: 'POST', path: '/records', body: { id: '${input.id}', mark: '${run.attempt}' } }, answer: { value: 'record' },
      look: { request: { method: 'GET', path: '/records', query: { mark: '${run.attempt}' } }, answer: { list: 'items' } },
    },
    'delete-record': { ...changes('Delete a record'), repeat: 'never', input: { type: 'object', properties: { id: text }, required: ['id'] }, output: { type: 'object', properties: {} }, request: { method: 'DELETE', path: '/records/{id}' } },
    'change-record': {
      ...changes('Change a record'), repeat: 'never', record: 'record/{id}', input: { type: 'object', properties: { id: text, name: text }, required: ['id', 'name'] }, output: { type: 'object', properties: {} },
      request: { method: 'PATCH', path: '/records/{id}', headers: { 'If-Match': '${run.version}' }, body: { name: '${input.name}' } }, answer: { says_no: { at: 'result', yes: 'ok' } },
    },
    'send-mail': {
      ...changes('Send a mail'), right: ['records.write', 'mail.send'], repeat: 'look', input: { type: 'object', properties: { to: { type: 'array', items: text }, project: text, text }, required: ['to'] }, output: { type: 'object', properties: { id: text }, required: ['id'] },
      bounds: { to: { of: 'mail_domains', needed: true }, project: { of: 'values' } },
      request: { method: 'POST', path: '/mails', as: 'form', body: { to: '${input.to}', project: '${input.project}', text: '${input.text}', mark: '${run.attempt}' } },
      look: { request: { method: 'GET', path: '/mails', query: { mark: '${run.attempt}' } }, answer: { list: 'items' } },
    },
    'note-once': {
      ...changes('Write a note with our number'), repeat: 'look', input: { type: 'object', properties: { text }, required: ['text'] }, output: { type: 'object', properties: { id: text }, required: ['id'] },
      request: { method: 'PUT', path: '/notes', as: 'text', headers: { 'X-Mark': '${run.attempt}' }, body: '${input.text}' }, look: { request: { method: 'GET', path: '/notes/found', query: { mark: '${run.attempt}' } }, answer: { value: 'note' } },
    },
    'add-file': { ...changes('Add a file'), repeat: 'key', input: { type: 'object', properties: { name: text, text }, required: ['name', 'text'] }, output: { type: 'object', properties: { id: text }, required: ['id'] }, code: 'add-file', answer: { fields: { id: 'file.id' } } },
  }),
  starts: allWithTitles({
    'record-changed': {
      ...about('A record was changed'), right: 'records.read', input: { type: 'object', properties: { state: { type: 'string', enum: ['open', 'closed'] } } }, output: { type: 'object', properties: { ...entry.properties, changedAt: { type: 'string', format: 'date-time' } }, required: ['id', 'changedAt'] },
      codes, only: { state: 'state' }, fields: { changedAt: 'changed.at' },
      event: { signature: { header: 'X-Odd-Signature', form: 'hex', before: 'v1=', of: 'v1:{header:X-Odd-Time}:{body}', time: 'X-Odd-Time', secret: 'own' }, page: docs, is: { at: 'type', one_of: ['record.changed', 'record.closed'] }, value: 'data.record' },
      ask: { every: '1m', id: '{id}/{changedAt}', time: 'changedAt', request: { method: 'POST', path: '/changes', body: { after: '${run.since}', state: '${input.state}' } }, answer: { list: 'items', next: { cursor: 'next', as: 'next', in: 'body' } } },
    },
    'mail-came': {
      ...about('A mail came'), right: ['mail.send'], input: { type: 'object', properties: {} }, output: { type: 'object', properties: { id: text, cameAt: { type: 'string', format: 'date-time' } }, required: ['id', 'cameAt'] },
      event: { signature: { header: 'X-Odd-Signature', form: 'base64', of: '{body}', secret: 'client_secret' }, page: docs, is: { at: 'type', one_of: ['mail.came'] }, account: 'user', tells_only: true },
      ask: { every: '5m', id: '{id}', time: 'cameAt', request: { method: 'GET', at: 'files', path: '/mails', query: { since: '${run.since}', until: '${run.until}' } }, answer: { list: 'items' } },
    },
    'note-came': {
      ...about('A note came'), right: [], input: { type: 'object', properties: {} }, output: { type: 'object', properties: { id: text, cameAt: { type: 'string', format: 'date-time' } }, required: ['id', 'cameAt'] },
      ask: { every: '1h', id: '{id}', time: 'cameAt', request: { method: 'GET', path: '/notes', query: { since: '${run.since}' } }, answer: { next: { link_header: true } } },
    },
  }),
  older: { 'delete-record': [withTitles({ ...changes('Delete a record'), version: '2', repeat: 'never', input: { type: 'object', properties: { id: text }, required: ['id'] }, output: { type: 'object', properties: {} }, request: { method: 'POST', path: '/records/{id}/delete' } })] },
})

export const ODD_FUNCTIONS: AppFunctions = {
  odd: {
    async 'look-inside'({ input, ask }) {
      const { value } = await ask({ method: 'GET', path: '/records/{id}' })
      const { value: note } = await ask({ method: 'GET', at: 'files', path: '/notes/{of}' }, { of: input.id! })
      return { ...(value as { record: object }).record, note: (note as { note: string }).note }
    },
    async 'add-file'({ input, ask }) {
      const { value } = await ask({ method: 'POST', path: '/files', headers: { 'Idempotency-Key': '${run.key}' }, body: { name: '${input.name}' } })
      const { place } = value as { place: string }
      await ask({ method: 'PUT', at: 'files', path: '/content/{place}', as: 'text', body: '${input.text}' }, { place, text: input.text! })
      return value!
    },
  },
}

const bare = { id: 'r-1', name: 'Räder & Reifen', amount: 12.5, internal: 'x' }
const record = { ...bare, note: 'n', state: 1 }
const own = { id: 'r-1', name: 'Räder & Reifen', note: 'n', amount: '12.5', state: 'open' }

export const ODD_EXAMPLES: Examples = ExamplesSchema.parse({
  settings: { site: 'acme', mail: 'mia@acme.test' },
  account: { request: { method: 'GET', path: '/me' }, answer: { user: { id: 7, name: 'Mia Member' } }, name: 'Mia Member', id: '7' },
  actions: {
    'pages-by-link': [{ input: { text: 'a b' }, request: { method: 'GET', path: '/by-link', query: { q: 'a b', $top: '50' } }, answer: { value: [{ ...bare, state: 1, inner: { note: 'n' } }] }, output: [own] }],
    'pages-by-header': [{ input: { text: 'a/b' }, request: { method: 'GET', path: '/by-header/a%2Fb' }, answer: [{ id: 'r-1', name: null }], output: [{ id: 'r-1' }] }],
    'pages-by-number': [{ input: { text: 'x' }, request: { method: 'GET', path: '/by-number', query: { q: 'x', per_page: '5' } }, answer: { items: [{ id: 'r-1' }] }, output: [{ id: 'r-1' }] }],
    'pages-from-zero': [{ input: {}, request: { method: 'POST', path: '/from-zero', body: { size: 5 } }, answer: { items: [{ id: 'r-1' }] }, output: [{ id: 'r-1' }] }],
    'pages-by-skip': [{ input: {}, request: { method: 'GET', path: '/by-skip', query: { maxResults: '100' } }, answer: { items: [{ id: 'r-1' }] }, output: [{ id: 'r-1' }] }],
    'pages-in-body': [{ input: { text: 'x' }, request: { method: 'POST', path: '/in-body', body: { find: 'x' } }, answer: { found: { all: [{ id: 'r-1' }], cursor: '' } }, output: [{ id: 'r-1' }] }],
    'read-record': [{ input: { id: 'r-1' }, request: { method: 'GET', path: '/records/r-1' }, answer: { record: { ...record, '@odd.version': 'v-1' } }, output: own }],
    'look-inside': [{ input: { id: 'r-1' }, request: { method: 'GET', path: '/records/r-1' }, answer: { record: bare }, then: [{ request: { method: 'GET', path: '/notes/r-1' }, answer: { note: 'n' } }], output: { id: 'r-1', name: 'Räder & Reifen', amount: '12.5', note: 'n' } }],
    'make-record': [{ input: { id: 'r-2', name: 'Neu', amount: '7.25', state: 'closed' }, request: { method: 'POST', path: '/records', headers: { 'Idempotency-Key': '${run.key}' }, body: { id: 'r-2', name: 'Neu', amount: 7.25, state: 2 } }, status: 201, answer: { record: { id: 'r-2', name: 'Neu', amount: 7.25, state: 2 } }, output: { id: 'r-2', name: 'Neu', amount: '7.25', state: 'closed' } }],
    'make-marked': [{
      input: { id: 'r-2' }, request: { method: 'POST', path: '/records', body: { id: 'r-2', mark: '${run.attempt}' } }, status: 201, answer: { record: { id: 'r-2' } }, output: { id: 'r-2' },
      look: { request: { method: 'GET', path: '/records', query: { mark: '${run.attempt}' } }, answer: { items: [{ id: 'r-2' }] }, output: { id: 'r-2' } },
    }],
    'delete-record': [{ input: { id: 'r-2' }, request: { method: 'DELETE', path: '/records/r-2' }, status: 204, output: {} }],
    'change-record': [{ input: { id: 'r-1', name: 'x' }, request: { method: 'PATCH', path: '/records/r-1', headers: { 'If-Match': '${run.version}' }, body: { name: 'x' } }, answer: { result: 'ok' }, output: {} }],
    'send-mail': [{
      input: { to: ['gus@globex.test', 'mia@acme.test'], text: 'Hi' }, request: { method: 'POST', path: '/mails', body: { 'to[0]': 'gus@globex.test', 'to[1]': 'mia@acme.test', text: 'Hi', mark: '${run.attempt}' } }, answer: { id: 'm-1' }, output: { id: 'm-1' },
      look: { request: { method: 'GET', path: '/mails', query: { mark: '${run.attempt}' } }, answer: { items: [{ id: 'm-1' }] }, output: { id: 'm-1' } },
    }],
    'note-once': [{ input: { text: 'Hello' }, request: { method: 'PUT', path: '/notes', headers: { 'X-Mark': '${run.attempt}' }, body: 'Hello' }, answer: { id: 'n-1' }, output: { id: 'n-1' }, look: { request: { method: 'GET', path: '/notes/found', query: { mark: '${run.attempt}' } }, answer: { note: { id: 'n-1' } }, output: { id: 'n-1' } } }],
    'add-file': [{ input: { name: 'a.txt', text: 'Hello' }, request: { method: 'POST', path: '/files', body: { name: 'a.txt' } }, answer: { file: { id: 'f-1' }, place: 'p-1' }, then: [{ request: { method: 'PUT', path: '/content/p-1', body: 'Hello' }, status: 204 }], output: { id: 'f-1' } }],
  },
  starts: {
    'record-changed': [{
      input: { state: 'open' }, event: { headers: { 'X-Odd-Event': '1' }, body: { type: 'record.changed', data: { record: { ...record, changed: { at: '2027-03-30T10:20:00+00:00' } } } } },
      ask: { request: { method: 'POST', path: '/changes', body: { after: '${run.since}', state: 1 } }, answer: { items: [{ ...record, changed: { at: '2027-03-30T10:20:00+00:00' } }], next: null } }, output: { ...own, changedAt: '2027-03-30T10:20:00+00:00' },
    }],
    'mail-came': [{ input: {}, event: { body: { type: 'mail.came', user: 7 } }, ask: { request: { method: 'GET', path: '/mails', query: { since: '${run.since}', until: '${run.until}' } }, answer: { items: [{ id: 'm-1', cameAt: '2027-03-30T10:20:00Z' }] } }, output: { id: 'm-1', cameAt: '2027-03-30T10:20:00Z' } }],
    'note-came': [{ input: {}, ask: { request: { method: 'GET', path: '/notes', query: { since: '${run.since}' } }, answer: [{ id: 'n-1', cameAt: '2027-03-30T10:20:00Z' }] }, output: { id: 'n-1', cameAt: '2027-03-30T10:20:00Z' } }],
  },
  tasks: [{ language: 'en', text: 'x', finds: 'read-record' }, { language: 'de', text: 'x', finds: 'read-record' }],
})
