/**
 * A made-up system that uses everything a description can say, so that the common list of tests meets each form at least once: every kind of
 * pages, every way against repeats, a refusal behind a 200, a version in the answer, files, functions for several requests, fields that a company
 * has made its own. No real system is like this.
 */
import { type AppFunctions, type AppPrepares, ChangedThere, fieldNameOf, type FieldReaders, type FieldType, inParts, noKind, NotAllowed, seenFields, wholeOf, writtenFields } from '@nexgile/agent-connectors/run'
import { type AppDescription, AppDescriptionSchema, type Examples, ExamplesSchema } from '@nexgile/agent-connectors/schema'

const file = { type: 'string', format: 'file' } as const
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
/** For fields that a company has added. */
const open = { type: 'object', properties: {} } as const
const things = { type: 'object', properties: { kind: text, id: text, own: open }, required: ['id'] } as const

export const ODD: AppDescription = AppDescriptionSchema.parse({
  id: 'odd',
  name: 'Odd Records',
  group: 'office',
  short: both('Records'),
  words,
  docs: { url: docs, read: '2026-12-28' },
  tried_with: 'made_up_service',
  addresses: { api: 'https://${settings.site}.odd.example.test/api/v2', files: 'https://files.odd.example.test', vault: 'https://vault.odd.example.test', shelves: 'https://*.shelves.example.test' },
  stores: ['vault', 'shelves'],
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
  refusals: { code: [0, 'code'], codes: { SPENT: 'day_used_up', LOCKED: 'not_allowed', HURRY: 'too_many_calls', STALE: 'version_changed' }, unless: [{ code: 'SPENT', says: 'at once', means: 'too_many_calls' }, { status: 401, says: 'scope does not match', means: 'not_allowed' }, { status: 404, says: 'nothing to change', only_changes: true, means: 'not_allowed' }], statuses: { 423: 'still_running' }, details: [{ at: [0, 'wrong', '*', '*'], says: '{field}: {words}' }, { at: ['said', '*'] }] },
  fields_of: { docs, right: 'records.read' },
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
    'rename-record': {
      ...changes('Rename a record, with a function that has read it before'), repeat: 'never', record: 'record/{id}', holds_version: true, prepare: 'held',
      input: { type: 'object', properties: { id: text, name: { ...text, nullable: true } }, required: ['id'] }, output: { type: 'object', properties: {} },
      request: { method: 'PUT', path: '/records/{id}/name', body: '${made.change}' },
    },
    'send-mail': {
      ...changes('Send a mail'), right: ['records.write', 'mail.send'], repeat: 'look', asks_first: [{ because: 'many', when: { field: 'to', more_than: 1 } }], input: { type: 'object', properties: { to: { type: 'array', items: text }, project: text, text }, required: ['to'] }, output: { type: 'object', properties: { id: text }, required: ['id'] },
      bounds: { to: { of: 'mail_domains', needed: true }, project: { of: 'values' } },
      request: { method: 'POST', path: '/mails', as: 'form', body: { to: '${input.to}', project: '${input.project}', text: '${input.text}', mark: '${run.attempt}' } },
      look: { request: { method: 'GET', path: '/mails', query: { mark: '${run.attempt}' } }, answer: { list: 'items' } },
    },
    'note-once': {
      ...changes('Write a note with our number'), repeat: 'look', input: { type: 'object', properties: { text }, required: ['text'] }, output: { type: 'object', properties: { id: text }, required: ['id'] },
      request: { method: 'PUT', path: '/notes', as: 'text', headers: { 'X-Mark': '${run.attempt}' }, body: '${input.text}' }, look: { request: { method: 'GET', path: '/notes/found', query: { mark: '${run.attempt}' } }, answer: { value: 'note' } },
    },
    'say-inside': {
      ...changes('Say something that is found by its words'), repeat: 'look', input: { type: 'object', properties: { id: text, text }, required: ['id', 'text'] }, output: { type: 'object', properties: { id: text }, required: ['id'] },
      request: { method: 'POST', path: '/records/{id}/words', body: { text: '${input.text}' } }, look: { code: 'said', answer: { list: 'said' } },
    },
    'read-thing': {
      ...reads('Read a thing of any kind'), input: { type: 'object', properties: { kind: text, id: text }, required: ['kind', 'id'] }, output: things, own_fields: { of: { field: 'kind' }, output: 'own' }, prepare: 'names',
      request: { method: 'GET', path: '/things/{id}', query: { fields: '${made.names}' } }, answer: { value: 'thing', fields: { kind: 'type' } },
    },
    'find-things': {
      ...reads('Find things'), input: { type: 'object', properties: { title: text }, required: ['title'] }, output: { type: 'array', items: { ...things, properties: { ...things.properties, madeAt: { type: 'string', format: 'date-time' } } } }, own_fields: { of: { kind: 'Boat' }, output: 'own', at: 'extra', named: { name: 'n', value: 'v' } }, prepare: 'question',
      request: { method: 'POST', path: '/questions', body: { q: '${made.question}' } }, answer: { list: 'things', next: { link: 'more' }, fields: { kind: 'type', madeAt: { time: 'made' } } },
    },
    'make-thing': {
      ...changes('Make a thing of any kind'), repeat: 'look', input: { type: 'object', properties: { kind: text, own: open }, required: ['kind', 'own'] }, output: things, own_fields: { of: { field: 'kind' }, input: 'own', output: 'own' }, prepare: 'values',
      request: { method: 'POST', path: '/things/{kind}', headers: { 'X-Unique': '${run.uuid}' }, body: { values: '${made.values}', marks: ['${run.attempt}'] } }, answer: { value: 'thing', fields: { kind: 'type' } },
      look: { request: { method: 'GET', path: '/things', query: { kind: '${input.kind}' } }, answer: { list: 'things', fields: { kind: 'type' } }, mark: 'marks' },
    },
    'make-unique': {
      ...changes('Make something with a number drawn by chance'), repeat: 'key', input: { type: 'object', properties: { id: text }, required: ['id'] }, output: { type: 'object', properties: { id: text }, required: ['id'] },
      request: { method: 'POST', path: '/unique', headers: { 'Idempotency-Key': '${run.uuid4}' }, body: { id: '${input.id}' } },
    },
    'add-file': { ...changes('Add a file'), repeat: 'key', input: { type: 'object', properties: { name: text, text }, required: ['name', 'text'] }, output: { type: 'object', properties: { id: text }, required: ['id'] }, code: 'add-file', answer: { fields: { id: 'file.id' } } },
    'put-paper': { ...changes('Put a file'), repeat: 'never', input: { type: 'object', properties: { name: text, paper: file }, required: ['name', 'paper'] }, output: { type: 'object', properties: {} }, request: { method: 'PUT', at: 'files', path: '/papers/{name}', as: 'file', body: '${input.paper}' } },
    'attach-papers': {
      ...changes('Attach files'), repeat: 'key', input: { type: 'object', properties: { comment: text, papers: { type: 'array', items: file, maxItems: 5 } }, required: ['papers'] }, output: { type: 'object', properties: { id: text }, required: ['id'] },
      request: { method: 'POST', path: '/attachments', headers: { 'Idempotency-Key': '${run.key}' }, as: 'multipart', body: { comment: '${input.comment}', papers: { file: '${input.papers}' }, about: { by: 'agent' } } },
    },
    'read-paper': { ...reads('Read a file'), input: { type: 'object', properties: { id: text }, required: ['id'] }, output: { type: 'object', properties: { id: text, name: text, paper: file }, required: ['id', 'paper'] }, code: 'read-paper' },
    'read-old-paper': { ...reads('Read a file of the vault'), input: { type: 'object', properties: { id: text }, required: ['id'] }, output: { type: 'object', properties: { paper: file }, required: ['paper'] }, code: 'read-old-paper' },
    'find-dear-papers': { ...reads('Find files that cost a request each'), input: { type: 'object', properties: {} }, output: { type: 'array', items: { type: 'object', properties: { id: text }, required: ['id'] } }, code: 'find-dear-papers', answer: { list: 'papers' } },
    'find-papers': { ...reads('Find files'), input: search, output: { type: 'array', items: { type: 'object', properties: { id: text, name: text }, required: ['id'] } }, code: 'find-papers' },
    'put-in-parts': { ...changes('Put a large file'), repeat: 'key', input: { type: 'object', properties: { paper: file }, required: ['paper'] }, output: { type: 'object', properties: { id: text }, required: ['id'] }, code: 'put-in-parts' },
    'copy-record': { ...changes('Copy a record'), repeat: 'key', input: { type: 'object', properties: { id: text }, required: ['id'] }, output: { type: 'object', properties: { id: text }, required: ['id'] }, code: 'copy-record' },
    'send-letter': { ...changes('Send a letter'), repeat: 'key', input: { type: 'object', properties: { to: text, paper: file }, required: ['to'] }, output: { type: 'object', properties: { id: text }, required: ['id'] }, code: 'send-letter' },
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
    'thing-made': {
      ...about('A thing was made'), right: 'records.read', input: { type: 'object', properties: {} }, output: { type: 'object', properties: { id: text, madeAt: { type: 'string', format: 'date-time' } }, required: ['id', 'madeAt'] },
      fields: { madeAt: { time: 'made' } },
      ask: { every: '1m', prepare: 'since', id: '{id}', time: 'madeAt', request: { method: 'POST', path: '/questions', body: { q: '${made.question}' } }, answer: { list: 'things' } },
    },
    'crew-came': {
      ...about('Somebody came on board'), right: 'records.read', input: { type: 'object', properties: { name: text } }, output: { type: 'object', properties: { id: text, name: text, cameAt: { type: 'string', format: 'date-time' } }, required: ['id', 'cameAt'] }, only: { name: 'name' },
      event: { signature: { header: 'X-Odd-Signature', form: 'base64', of: 'POST{address}{body}{header:X-Odd-Time}', time: 'X-Odd-Time', secret: 'client_secret' }, page: docs, list: true, is: { at: 'type', one_of: ['crew.came'] }, account: 'user', value: 'who' },
      ask: { every: '1h', id: '{id}', time: 'cameAt', request: { method: 'GET', path: '/crew', query: { since: '${run.since}' } }, answer: {} },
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
    async said({ input, ask }) {
      const { value } = await ask({ method: 'GET', path: '/records/{id}/words' })
      const { value: words } = await ask({ method: 'POST', path: '/words', body: { ids: (value as { ids: string[] }).ids } })
      return { said: (words as { words: Array<{ id: string; text: string }> }).words.filter(({ text: one }) => one === input.text) }
    },
    async 'add-file'({ input, ask }) {
      const { value } = await ask({ method: 'POST', path: '/files', headers: { 'Idempotency-Key': '${run.key}' }, body: { name: '${input.name}' } })
      const { place } = value as { place: string }
      await ask({ method: 'PUT', at: 'files', path: '/content/{place}', as: 'text', body: '${input.text}' }, { place, text: input.text! })
      return value!
    },
    async 'read-paper'({ ask, keep }) {
      const { value } = await ask({ method: 'GET', path: '/papers/{id}' })
      const { id, name } = value as { id: string; name: string }
      const { file: there } = await ask({ method: 'GET', at: 'files', path: '/papers/{id}/content' }, { id }, { asFile: 1_000 })
      return { id, name, paper: keep({ ...there!, name }) }
    },
    async 'read-old-paper'({ ask, keep }) {
      const { headerOf } = await ask({ method: 'GET', path: '/papers/{id}/old' }, undefined, { takes: [302] })
      const { file: there } = await ask({ method: 'GET', at: 'vault', path: '/' }, {}, { link: headerOf('location')!, asFile: 1_000 })
      return { paper: keep({ ...there!, name: 'old.txt' }) }
    },
    async 'find-dear-papers'({ ask, limit }) {
      const { value } = await ask({ method: 'GET', path: '/papers' })
      const { papers } = value as { papers: Array<{ id: string }> }
      const most = Math.min(limit, 2)
      return { papers: papers.slice(0, most), more: papers.length > most }
    },
    async 'find-papers'({ ask, limit, note }) {
      const { value } = await ask({ method: 'GET', path: '/papers', query: { most: String(limit + 1) } })
      const all = (value as { papers: Array<{ id: string }> }).papers
      const read = await Promise.all(all.map(async ({ id }) => (await ask({ method: 'GET', path: '/papers/{id}' }, { id })).value!))
      if (read.length > limit) note('There are more.')
      return read
    },
    // the bytes go to a place that the system names, and it says so far when more is to come
    async 'put-in-parts'({ input, ask, file: fileOf }) {
      const paper = fileOf(input.paper)
      const { headerOf } = await ask({ method: 'POST', at: 'files', path: '/uploads', headers: { 'Idempotency-Key': '${run.key}' }, body: { name: '${input.name}', size: '${input.size}' } }, { name: paper.name, size: paper.size }, { prepares: true, mayRepeat: true })
      for await (const { from, data } of inParts(paper, 8)) {
        const isLast = from + data.length === paper.size
        const range = `bytes ${from}-${from + data.length - 1}/${paper.size}`
        const { value } = await ask({ method: 'PUT', at: 'files', path: '/uploads', headers: { 'Content-Range': range } }, {}, { link: headerOf('location')!, bytes: { data, type: paper.type }, takes: [308], mayRepeat: true, ...(!isLast && { prepares: true }) })
        if (isLast) return value!
      }
      return null
    },
    // the number comes first, so making it a second time finds it there
    async 'copy-record'({ input, ask, known, writeDown }) {
      const number = (known?.id as string | undefined) ?? (((await ask({ method: 'GET', path: '/next-number' })).value as { id: string }).id)
      if (!known) await writeDown({ id: number })
      await ask({ method: 'POST', path: '/copies', body: { id: '${input.number}', of: '${input.id}' } }, { number, id: input.id! }, { takes: [409], mayRepeat: true })
      return { id: number }
    },
    // nobody sees a draft, and it is gone once it was sent
    async 'send-letter'({ input, ask, file: fileOf, known, writeDown }) {
      const made = async (): Promise<string> => {
        const paper = input.paper === undefined ? null : new TextDecoder().decode(await wholeOf(fileOf(input.paper), 100))
        const { value } = await ask({ method: 'POST', path: '/drafts', body: { to: '${input.to}', text: '${input.paper}' } }, { to: input.to!, paper }, { prepares: true })
        const { id } = value as { id: string }
        await writeDown({ draft: id })
        return id
      }
      const draft = (known?.draft as string | undefined) ?? (await made())
      try {
        await ask({ method: 'POST', path: '/drafts/{draft}/send' }, { draft }, known ? { takes: [404], mayRepeat: true } : {})
      } catch (error) {
        await ask({ method: 'DELETE', path: '/drafts/{draft}' }, { draft }, { prepares: true, mayRepeat: true }).catch(() => undefined)
        throw error
      }
      return { id: draft }
    },
  },
}

const quoted = (value: unknown) => `'${String(value).replaceAll(/[\\']/g, '\\$&')}'`
export const ODD_PREPARES: AppPrepares = {
  odd: {
    async names({ input, own, fields }) {
      const kind = await fields(String(input.kind), own)
      return { names: ['id', 'type', ...seenFields(kind, own).map(({ name, key = name }) => key)].join(',') }
    },
    question: ({ input }) => ({ question: `title = ${quoted(input.title)}` }),
    async values({ input, fields }) {
      const values = input.own as Record<string, string>
      return { values: writtenFields(await fields(String(input.kind), Object.keys(values)), values, { isNew: true }) }
    },
    async held({ input, run, ask }) {
      const { value } = await ask({ method: 'GET', path: '/records/{id}/version' })
      const { version, locked } = value as { version: string; locked: boolean }
      if (locked) throw new NotAllowed('The account may not rename this record.')
      if (run.version !== undefined && run.version !== null && version !== run.version) throw new ChangedThere('The record has changed since it was read. Nothing was written.')
      return { change: { name: input.name ?? null } }
    },
    since: ({ run }) => ({ question: `made >= ${Date.parse(run.since!) / 1_000} and made < ${Date.parse(run.until!) / 1_000}` }),
  },
}

const TYPES: Record<string, FieldType> = { words: 'text', pick: 'choice', sum: 'decimal' }
export const ODD_FIELDS: FieldReaders = {
  odd: {
    async kinds({ ask }) {
      const { value } = await ask({ method: 'GET', path: '/kinds' })
      return (value as { kinds: Array<{ name: string; label: string }> }).kinds.map(({ name, label }) => ({ kind: name, title: label }))
    },
    async of(kind, { ask }) {
      const { value } = await ask({ method: 'GET', path: '/kinds/{kind}' }, { kind })
      const { label, fields } = value as { label: string | null; fields: Array<{ id: string; label: string; type: string; most?: number; options?: string[]; needed?: boolean; locked?: boolean }> }
      if (label === null) throw noKind('Odd Records', kind)
      return {
        kind,
        title: label,
        fields: fields.map(({ id, label, type, most, options, needed, locked }) => {
          const name = fieldNameOf(id)
          return { name, ...(name !== id && { key: id }), title: label, type: TYPES[type] ?? 'other', ...(most && { most }), ...(options && { choices: options.map((one) => ({ value: one, title: one })) }), ...(needed && { isNeeded: true as const }), ...(locked && { isFixed: true as const }) }
        }),
      }
    },
  },
}

const bare = { id: 'r-1', name: 'Räder & Reifen', amount: 12.5, internal: 'x' }
const record = { ...bare, note: 'n', state: 1 }
const own = { id: 'r-1', name: 'Räder & Reifen', note: 'n', amount: '12.5', state: 'open' }

const BOAT = {
  request: { method: 'GET', path: '/kinds/Boat' },
  answer: { label: 'Ship', fields: [{ id: 'title', label: 'Title', type: 'words', most: 20, needed: true }, { id: 'Home port', label: 'Home port', type: 'words' }, { id: 'level', label: 'Level', type: 'pick', options: ['gold', 'none'] }, { id: 'price', label: 'Price', type: 'sum', locked: true }] },
}
/** Twelve bytes: the `ä` has two. */
const PAPER = { type: 'text/plain', text: 'Räder & Co.' }

export const ODD_EXAMPLES: Examples = ExamplesSchema.parse({
  settings: { site: 'acme', mail: 'mia@acme.test' },
  fields_of: {
    kinds: { asks: [{ request: { method: 'GET', path: '/kinds' }, answer: { kinds: [{ name: 'Boat', label: 'Ship' }, { name: 'Car', label: 'Car' }] } }], gives: [{ kind: 'Boat', title: 'Ship' }, { kind: 'Car', title: 'Car' }] },
    kind: 'Boat', asks: [BOAT],
    gives: [{ name: 'title', title: 'Title', type: 'text', most: 20, isNeeded: true }, { name: 'Home_port', key: 'Home port', title: 'Home port', type: 'text' }, { name: 'level', title: 'Level', type: 'choice', choices: [{ value: 'gold', title: 'gold' }, { value: 'none', title: 'none' }] }, { name: 'price', title: 'Price', type: 'decimal', isFixed: true }],
  },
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
    'rename-record': [
      { input: { id: 'r-1', name: 'x' }, before: [{ request: { method: 'GET', path: '/records/r-1/version' }, answer: { version: '${run.version}', locked: false } }], request: { method: 'PUT', path: '/records/r-1/name', body: { name: 'x' } }, answer: {}, output: {} },
      { title: 'A field that may be null is emptied with null', input: { id: 'r-1', name: null }, before: [{ request: { method: 'GET', path: '/records/r-1/version' }, answer: { version: '${run.version}', locked: false } }], request: { method: 'PUT', path: '/records/r-1/name', body: { name: null } }, answer: {}, output: {} },
    ],
    'send-mail': [{
      input: { to: ['gus@globex.test', 'mia@acme.test'], text: 'Hi' }, request: { method: 'POST', path: '/mails', body: { 'to[0]': 'gus@globex.test', 'to[1]': 'mia@acme.test', text: 'Hi', mark: '${run.attempt}' } }, answer: { id: 'm-1' }, output: { id: 'm-1' },
      look: { request: { method: 'GET', path: '/mails', query: { mark: '${run.attempt}' } }, answer: { items: [{ id: 'm-1' }] }, output: { id: 'm-1' } },
    }],
    'note-once': [{ input: { text: 'Hello' }, request: { method: 'PUT', path: '/notes', headers: { 'X-Mark': '${run.attempt}' }, body: 'Hello' }, answer: { id: 'n-1' }, output: { id: 'n-1' }, look: { request: { method: 'GET', path: '/notes/found', query: { mark: '${run.attempt}' } }, answer: { note: { id: 'n-1' } }, output: { id: 'n-1' } } }],
    'say-inside': [{
      input: { id: 'r-1', text: 'Hello' }, request: { method: 'POST', path: '/records/r-1/words', body: { text: 'Hello' } }, answer: { id: 'w-1' }, output: { id: 'w-1' },
      look: { request: { method: 'GET', path: '/records/r-1/words' }, answer: { ids: ['w-0', 'w-1'] }, then: [{ request: { method: 'POST', path: '/words', body: { ids: ['w-0', 'w-1'] } }, answer: { words: [{ id: 'w-0', text: 'Bye' }, { id: 'w-1', text: 'Hello' }] } }], output: { id: 'w-1' } },
    }],
    'read-thing': [{
      input: { kind: 'Boat', id: 'b-1' }, own: { title: text, Home_port: { ...text, nullable: true }, price: { type: 'string', format: 'decimal', sent_as: 'number' } }, before: [BOAT],
      request: { method: 'GET', path: '/things/b-1', query: { fields: 'id,type,title,Home port,price' } }, answer: { thing: { id: 'b-1', type: 'Boat', title: "The 'Räuber'", 'Home port': null, price: 12.5 } }, output: { kind: 'Boat', id: 'b-1', own: { title: "The 'Räuber'", Home_port: null, price: '12.5' } },
    }],
    'find-things': [
      { input: { title: "O'Neill \\ %" }, own: { title: text, Home_port: text, launched: { type: 'string', format: 'date-time' } }, request: { method: 'POST', path: '/questions', body: { q: "title = 'O\\'Neill \\\\ %'" } }, answer: { things: [{ id: 'b-1', type: 'Boat', made: 1_806_403_200, extra: [{ n: 'title', v: 'x' }, { n: 'Home port', v: 'Kiel' }, { n: 'launched', v: 1_806_403_200_500 }] }], more: null }, output: [{ kind: 'Boat', id: 'b-1', madeAt: '2027-03-30T10:40:00Z', own: { title: 'x', Home_port: 'Kiel', launched: '2027-03-30T10:40:00.500Z' } }] },
    ],
    'make-thing': [{
      input: { kind: 'Boat', own: { title: 'New', Home_port: 'Kiel', level: 'gold' } }, own: { level: text }, before: [BOAT],
      request: { method: 'POST', path: '/things/Boat', body: { values: { title: 'New', 'Home port': 'Kiel', level: 'gold' }, marks: ['${run.attempt}'] } }, answer: { thing: { id: 'b-2', type: 'Boat', level: 'gold' } }, output: { kind: 'Boat', id: 'b-2', own: { level: 'gold' } },
      look: { request: { method: 'GET', path: '/things', query: { kind: 'Boat' } }, answer: { things: [{ id: 'b-1', marks: ['another'] }, { id: 'b-2', type: 'Boat', level: 'gold', marks: ['x', '${run.attempt}'] }, { id: 'b-3' }] }, output: { kind: 'Boat', id: 'b-2', own: { level: 'gold' } } },
    }],
    'make-unique': [{ input: { id: 'u-1' }, request: { method: 'POST', path: '/unique', headers: { 'Idempotency-Key': '${run.uuid4}' }, body: { id: 'u-1' } }, answer: { id: 'u-1' }, output: { id: 'u-1' } }],
    'add-file': [{ input: { name: 'a.txt', text: 'Hello' }, request: { method: 'POST', path: '/files', body: { name: 'a.txt' } }, answer: { file: { id: 'f-1' }, place: 'p-1' }, then: [{ request: { method: 'PUT', path: '/content/p-1', body: 'Hello' }, status: 204 }], output: { id: 'f-1' } }],
    'put-paper': [{ input: { name: 'März 1.txt', paper: 'a.txt' }, files: { 'a.txt': PAPER }, request: { method: 'PUT', path: '/papers/M%C3%A4rz%201.txt', headers: { 'content-type': 'text/plain' }, body: PAPER.text }, status: 204, output: {} }],
    'attach-papers': [{
      input: { comment: 'Für dich', papers: ['a.txt', 'b "1".csv'] }, files: { 'a.txt': PAPER, 'b "1".csv': { type: 'text/csv', text: 'a;b\r\n1;2\r\n' } },
      request: { method: 'POST', path: '/attachments', headers: { 'Idempotency-Key': '${run.key}' }, body: { comment: 'Für dich', papers: [{ name: 'a.txt', ...PAPER }, { name: 'b %221%22.csv', type: 'text/csv', text: 'a;b\r\n1;2\r\n' }], about: '{"by":"agent"}' } }, answer: { id: 'x-1' }, output: { id: 'x-1' },
    }, { input: { papers: [] }, request: { method: 'POST', path: '/attachments', body: { about: '{"by":"agent"}' } }, answer: { id: 'x-2' }, output: { id: 'x-2' } }],
    'read-paper': [{
      input: { id: 'p-1' }, request: { method: 'GET', path: '/papers/p-1' }, answer: { id: 'p-1', name: 'a.txt' }, then: [{ request: { method: 'GET', path: '/papers/p-1/content' }, headers: { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': 'attachment; filename="other.txt"' }, answer: PAPER.text }],
      output: { id: 'p-1', name: 'a.txt', paper: 'a.txt' }, kept: { 'a.txt': PAPER },
    }],
    'read-old-paper': [{
      input: { id: 'p-1' }, request: { method: 'GET', path: '/papers/p-1/old' }, status: 302, takes: [302], headers: { location: 'https://vault.odd.example.test/old/7?right=abc' }, then: [{ request: { method: 'GET', path: '/old/7', query: { right: 'abc' } }, headers: { 'content-type': 'text/plain' }, answer: PAPER.text }],
      output: { paper: 'old.txt' }, kept: { 'old.txt': PAPER },
    }],
    'find-dear-papers': [
      { input: {}, more: true, request: { method: 'GET', path: '/papers' }, answer: { papers: [{ id: 'p-1' }, { id: 'p-2' }, { id: 'p-3' }] }, output: [{ id: 'p-1' }, { id: 'p-2' }] },
      { input: {}, request: { method: 'GET', path: '/papers' }, answer: { papers: [{ id: 'p-1' }, { id: 'p-2' }] }, output: [{ id: 'p-1' }, { id: 'p-2' }] },
      { input: {}, request: { method: 'GET', path: '/papers' }, answer: { papers: [] }, output: [] },
    ],
    'find-papers': [
      { input: {}, request: { method: 'GET', path: '/papers', query: { most: '1001' } }, answer: { papers: [{ id: 'p-1' }] }, then: [{ request: { method: 'GET', path: '/papers/p-1' }, answer: { id: 'p-1', name: 'a.txt' } }], output: [{ id: 'p-1', name: 'a.txt' }] },
      { input: {}, request: { method: 'GET', path: '/papers', query: { most: '1001' } }, answer: { papers: [] }, output: [] },
      { input: {}, limit: 1, more: true, request: { method: 'GET', path: '/papers', query: { most: '2' } }, answer: { papers: [{ id: 'p-1' }, { id: 'p-1' }] }, then: [{ request: { method: 'GET', path: '/papers/p-1' }, answer: { id: 'p-1' } }, { request: { method: 'GET', path: '/papers/p-1' }, answer: { id: 'p-1' } }], output: [{ id: 'p-1' }] },
    ],
    'put-in-parts': [{
      input: { paper: 'a.txt' }, files: { 'a.txt': PAPER }, prepares: true, repeats: true, request: { method: 'POST', path: '/uploads', headers: { 'Idempotency-Key': '${run.key}' }, body: { name: 'a.txt', size: 12 } }, headers: { location: 'https://files.odd.example.test/uploads?at=u-1' },
      then: [
        { request: { method: 'PUT', path: '/uploads', query: { at: 'u-1' }, headers: { 'content-range': 'bytes 0-7/12', 'content-type': 'text/plain' }, body: 'Räder &' }, status: 308, prepares: true, repeats: true, takes: [308] },
        { request: { method: 'PUT', path: '/uploads', query: { at: 'u-1' }, headers: { 'content-range': 'bytes 8-11/12' }, body: ' Co.' }, repeats: true, answer: { id: 'p-9' } },
      ],
      output: { id: 'p-9' },
    }],
    'copy-record': [
      { input: { id: 'r-1' }, request: { method: 'GET', path: '/next-number' }, answer: { id: 'r-7' }, then: [{ request: { method: 'POST', path: '/copies', body: { id: 'r-7', of: 'r-1' } }, status: 201, repeats: true, takes: [409] }], written: { id: 'r-7' }, output: { id: 'r-7' } },
      { input: { id: 'r-1' }, known: { id: 'r-7' }, request: { method: 'POST', path: '/copies', body: { id: 'r-7', of: 'r-1' } }, status: 409, repeats: true, takes: [409], answer: { message: 'It is there.' }, output: { id: 'r-7' } },
    ],
    'send-letter': [
      { input: { to: 'gus@globex.test', paper: 'a.txt' }, files: { 'a.txt': PAPER }, prepares: true, request: { method: 'POST', path: '/drafts', body: { to: 'gus@globex.test', text: PAPER.text } }, answer: { id: 'd-1' }, then: [{ request: { method: 'POST', path: '/drafts/d-1/send' } }], written: { draft: 'd-1' }, output: { id: 'd-1' } },
      { input: { to: 'gus@globex.test' }, known: { draft: 'd-1' }, request: { method: 'POST', path: '/drafts/d-1/send' }, status: 404, repeats: true, takes: [404], output: { id: 'd-1' } },
    ],
  },
  starts: {
    'record-changed': [{
      input: { state: 'open' }, event: { headers: { 'X-Odd-Event': '1' }, body: { type: 'record.changed', data: { record: { ...record, changed: { at: '2027-03-30T10:20:00+00:00' } } } } },
      ask: { request: { method: 'POST', path: '/changes', body: { after: '${run.since}', state: 1 } }, answer: { items: [{ ...record, changed: { at: '2027-03-30T10:20:00+00:00' } }], next: null } }, output: { ...own, changedAt: '2027-03-30T10:20:00+00:00' },
    }],
    'mail-came': [{ input: {}, event: { body: { type: 'mail.came', user: 7 } }, ask: { request: { method: 'GET', path: '/mails', query: { since: '${run.since}', until: '${run.until}' } }, answer: { items: [{ id: 'm-1', cameAt: '2027-03-30T10:20:00Z' }] } }, output: { id: 'm-1', cameAt: '2027-03-30T10:20:00Z' } }],
    'thing-made': [{ input: {}, ask: { request: { method: 'POST', path: '/questions', body: { q: 'made >= 1806400800 and made < 1806404400' } }, answer: { things: [{ id: 'b-1', made: 1_806_403_200 }] } }, output: { id: 'b-1', madeAt: '2027-03-30T10:40:00Z' } }],
    'crew-came': [{
      input: { name: 'Kim' }, event: { headers: { 'X-Odd-Time': '1806403200000' }, body: [{ type: 'crew.came', user: 7, who: { id: 'c-1', name: 'Kim', cameAt: '2027-03-30T10:20:00Z' } }] },
      ask: { request: { method: 'GET', path: '/crew', query: { since: '${run.since}' } }, answer: [{ id: 'c-1', name: 'Kim', cameAt: '2027-03-30T10:20:00Z' }] }, output: { id: 'c-1', name: 'Kim', cameAt: '2027-03-30T10:20:00Z' },
    }],
    'note-came': [{ input: {}, ask: { request: { method: 'GET', path: '/notes', query: { since: '${run.since}' } }, answer: [{ id: 'n-1', cameAt: '2027-03-30T10:20:00Z' }] }, output: { id: 'n-1', cameAt: '2027-03-30T10:20:00Z' } }],
  },
  tasks: [{ language: 'en', text: 'x', finds: 'read-record' }, { language: 'de', text: 'x', finds: 'read-record' }],
})
