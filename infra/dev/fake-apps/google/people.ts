/**
 * The contacts of the made-up Google Workspace (BAS-3, #1982): the address book of each person and the directory of the company.
 *
 * - https://developers.google.com/people/v1/contacts
 * - https://developers.google.com/people/v1/directory
 * - https://developers.google.com/people/api/rest
 */
import { createHash } from 'node:crypto'
import { isRecord, onlyFields, textIn, type Refusal } from '../core.ts'
import { accountIn, ACCOUNTS, inCompany, type Account } from './accounts.ts'
import { GoogleError, invalid, notFound, type Api, type Base, type GoogleCall, type Route } from './base.ts'
import { scopesOf } from './scopes.ts'

export const PEOPLE_HOST = 'people.googleapis.com'
const DOCS = 'https://developers.google.com/people'
const FIELDS = ['addresses', 'ageRanges', 'biographies', 'birthdays', 'calendarUrls', 'clientData', 'coverPhotos', 'emailAddresses', 'events', 'externalIds', 'genders', 'imClients', 'interests', 'locales', 'locations', 'memberships', 'metadata', 'miscKeywords', 'names', 'nicknames', 'occupations', 'organizations', 'phoneNumbers', 'photos', 'relations', 'sipAddresses', 'skills', 'urls', 'userDefined']
const WEEK = 7 * 86_400_000

interface Contact { id: string; version: number; deleted: boolean; other: boolean; fields: Record<string, Record<string, unknown>[]> }
interface Book { contacts: Contact[]; /** What a search knows: the state of the search before. */ cache: Contact[] }

export function createPeople(base: Base): Api {
  const { around, identity } = base
  let books = new Map<string, Book>()
  let counter = 0
  const bookOf = (account: Account): Book => {
    const book = books.get(account.mail) ?? { contacts: [], cache: [] }
    books.set(account.mail, book)
    return book
  }

  const etagOf = (of: string) => `%${createHash('sha256').update(of).digest('base64url').slice(0, 20)}`
  const namesOf = (name: string): Record<string, unknown> => {
    const [given, ...rest] = name.trim().split(/\s+/)
    return { displayName: name, givenName: given, ...(rest.length > 0 ? { familyName: rest.join(' ') } : {}), displayNameLastFirst: rest.length > 0 ? `${rest.join(' ')}, ${given}` : name, unstructuredName: name }
  }
  /** Each field says where it comes from. */
  const from = (type: string, id: string) => (entry: Record<string, unknown>, i: number) => ({ metadata: { ...(i === 0 ? { primary: true } : {}), source: { type, id } }, ...entry })
  const contactShown = (c: Contact): Record<string, unknown> => ({
    resourceName: `${c.other ? 'otherContacts' : 'people'}/${c.id}`, etag: etagOf(`${c.id}/${c.version}`), metadata: { sources: [{ type: c.other ? 'OTHER_CONTACT' : 'CONTACT', id: c.id, etag: `#${c.version}` }], objectType: 'PERSON', ...(c.deleted ? { deleted: true } : {}) },
    ...(c.deleted ? {} : Object.fromEntries(Object.entries(c.fields).map(([field, entries]) => [field, entries.map(from(c.other ? 'OTHER_CONTACT' : 'CONTACT', c.id))]))),
  })
  const accountShown = (a: Account, type: string): Record<string, unknown> => ({
    resourceName: `people/${a.id}`, etag: etagOf(a.id), metadata: { sources: [{ type, id: a.id }], objectType: 'PERSON' }, names: [namesOf(a.name)].map(from(type, a.id)), emailAddresses: [{ value: a.mail }].map(from(type, a.id)), organizations: inCompany(a) ? [{ type: 'work', name: 'Fabrikam' }].map(from(type, a.id)) : [],
  })
  const directory = () => ACCOUNTS.filter(a => a.kind === 'person' && inCompany(a) && identity.isThere(a))

  function maskIn(c: GoogleCall, name: string, allowed = FIELDS): string[] {
    const text = c.query.get(name)
    if (!text) throw invalid(`${name} mask is required. Please specify one or more valid paths. Valid paths are documented at ${DOCS}/api/rest/v1/people/get.`)
    const paths = text.split(',').map(p => p.trim())
    const odd = paths.find(p => !allowed.includes(p.replace(/^person\./, '')))
    if (odd !== undefined) throw invalid(`Invalid ${name} mask path: "${odd.slice(0, 60)}". Valid paths are documented at ${DOCS}/api/rest/v1/people/get.`)
    return paths.map(p => p.replace(/^person\./, ''))
  }
  const picked = (person: Record<string, unknown>, fields: readonly string[]) => Object.fromEntries(Object.entries(person).filter(([name, value]) => ['resourceName', 'etag'].includes(name) || (fields.includes(name) && !(Array.isArray(value) && value.length === 0)) || (name === 'metadata' && isRecord(value) && value.deleted === true)))
  /** "matches prefix phrases of the fields": `foo n` finds `Foo Name`, `oo n` does not. */
  const matches = (person: Record<string, unknown>, query: string): boolean => {
    const texts = ['names', 'nicknames', 'emailAddresses', 'phoneNumbers', 'organizations'].flatMap(field => ((person[field] ?? []) as Record<string, unknown>[]).flatMap(e => [e.displayName, e.displayNameLastFirst, e.value, e.name].filter((t): t is string => typeof t === 'string')))
    const asked = query.trim().toLowerCase()
    return texts.some(text => text.toLowerCase().startsWith(asked) || text.toLowerCase().split(/[\s,.@]+/).some((_, i, words) => words.slice(i).join(' ').startsWith(asked)))
  }
  const sizeIn = (c: GoogleCall, usual: number, most: number, capped = false) => {
    const asked = Number(c.query.get('pageSize') ?? 0)
    if (!Number.isInteger(asked) || asked < 0 || (asked > most && !capped)) throw invalid(`Page size must be between 1 and ${most}, inclusive.`)
    return Math.min(asked || usual, most)
  }
  function search(c: GoogleCall, other: boolean) {
    const fields = maskIn(c, 'readMask', other ? ['emailAddresses', 'metadata', 'names', 'phoneNumbers'] : FIELDS)
    const query = c.query.get('query')
    const size = sizeIn(c, 10, 30, true)
    const book = bookOf(c.account)
    const found = query ? book.cache.filter(x => x.other === other && !x.deleted && matches(contactShown(x), query)).slice(0, Math.min(size, c.call.pageSize ?? size)) : []
    // "Search uses a lazy cache that is updated after a request": what is new is found from the next search on
    book.cache = book.contacts.map(x => ({ ...x }))
    return { status: 200, body: found.length > 0 ? { results: found.map(x => ({ person: picked(contactShown(x), fields) })) } : {} }
  }
  const contactIn = (c: GoogleCall): Contact => {
    const found = bookOf(c.account).contacts.find(x => x.id === c.at.person && !x.deleted && !x.other)
    if (!found) throw notFound()
    return found
  }
  const fieldsIn = (body: Record<string, unknown>): Contact['fields'] => {
    const out: Contact['fields'] = {}
    for (const [name, value] of Object.entries(body)) {
      if (['resourceName', 'etag', 'metadata'].includes(name)) continue
      if (!FIELDS.includes(name)) throw invalid(`Invalid JSON payload received. Unknown name "${name.slice(0, 60)}" at 'person': Cannot find field.`)
      if (!Array.isArray(value) || value.some(v => !isRecord(v))) throw invalid(`Invalid value at 'person.${name}': it is a list.`)
      if (['names', 'biographies', 'birthdays', 'genders'].includes(name) && value.length > 1) throw invalid(`person.${name} is a singleton with more than one field.`)
      out[name] = (value as Record<string, unknown>[]).map(({ metadata: _, ...entry }) => (name === 'names' ? { ...namesOf([entry.givenName, entry.familyName].filter(Boolean).join(' ') || String(entry.displayName ?? entry.unstructuredName ?? '')), ...entry } : entry))
    }
    return out
  }

  const READ = scopesOf('contacts', 'contacts.readonly')
  const WRITE = scopesOf('contacts')
  const ANYBODY = scopesOf('contacts', 'contacts.readonly', 'contacts.other.readonly', 'directory.readonly', 'userinfo.email', 'userinfo.profile', 'user.emails.read', 'user.organization.read', 'user.phonenumbers.read')
  const ok = (body: unknown) => ({ status: 200, body })
  const inDomain = (c: GoogleCall) => {
    if (!inCompany(c.account)) throw new GoogleError(403, 'forbidden', 'Must be a G Suite domain user.')
    const sources = c.query.getAll('sources')
    if (sources.length === 0 || sources.some(s => !['DIRECTORY_SOURCE_TYPE_DOMAIN_CONTACT', 'DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE'].includes(s))) throw invalid('Request must have at least one directory source: DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE or DIRECTORY_SOURCE_TYPE_DOMAIN_CONTACT.')
    return sources.includes('DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE') ? directory() : []
  }
  const routes: Route[] = [
    { on: 'GET /v1/people:searchContacts', scopes: READ, query: ['query', 'pageSize', 'readMask', 'sources'], run: c => search(c, false) },
    { on: 'GET /v1/otherContacts:search', scopes: scopesOf('contacts.other.readonly'), query: ['query', 'pageSize', 'readMask'], run: c => search(c, true) },
    ...(['searchDirectoryPeople', 'listDirectoryPeople'] as const).map((what): Route => ({
      on: `GET /v1/people:${what}`, scopes: scopesOf('directory.readonly'), query: ['query', 'pageSize', 'pageToken', 'readMask', 'sources', 'mergeSources', 'requestSyncToken', 'syncToken'],
      run(c) {
        const people = inDomain(c).map(a => accountShown(a, 'DOMAIN_PROFILE'))
        const fields = maskIn(c, 'readMask')
        const query = c.query.get('query')
        if (what === 'searchDirectoryPeople' && !query) throw invalid('Query is required.')
        const found = what === 'searchDirectoryPeople' ? people.filter(p => matches(p, query!)) : people
        const size = sizeIn(c, 100, what === 'searchDirectoryPeople' ? 500 : 1000)
        const { items, next } = base.page(c, found, { usual: size, most: 1000, name: 'pageSize' })
        return ok({ ...(items.length > 0 ? { people: items.map(p => picked(p, fields)) } : {}), ...next, ...(what === 'searchDirectoryPeople' ? { totalSize: found.length } : {}) })
      },
    })),
    {
      on: 'POST /v1/people:createContact', scopes: WRITE, query: ['personFields', 'sources'],
      run(c) {
        const made: Contact = { id: `c${around.next()}${createHash('sha256').update(String(counter)).digest().readUIntBE(0, 6)}`, version: ++counter, deleted: false, other: false, fields: fieldsIn(c.body) }
        bookOf(c.account).contacts.push(made)
        return ok(picked(contactShown(made), c.query.has('personFields') ? maskIn(c, 'personFields') : FIELDS))
      },
    },
    {
      on: 'PATCH /v1/people/{*person}:updateContact', scopes: WRITE, query: ['updatePersonFields', 'personFields', 'sources'],
      run(c) {
        const contact = contactIn(c)
        const fields = maskIn(c, 'updatePersonFields')
        const etag = c.body.etag ?? (isRecord(c.body.metadata) && Array.isArray(c.body.metadata.sources) ? (c.body.metadata.sources.filter(isRecord).find(s => s.type === 'CONTACT')?.etag ?? undefined) : undefined)
        if (etag === undefined) throw invalid('Request person.metadata.sources or person.etag must be specified for the contact to be updated.')
        // Somebody else changed it in the meantime
        if (etag !== etagOf(`${contact.id}/${contact.version}`) && etag !== `#${contact.version}`) throw new GoogleError(400, 'failedPrecondition', 'Request person.etag is different than the current person.etag. Clear local cache and get the latest person.', { state: 'FAILED_PRECONDITION' })
        const given = fieldsIn(c.body)
        for (const field of fields) {
          if (given[field]) contact.fields[field] = given[field]
          else delete contact.fields[field]
        }
        contact.version = ++counter
        return ok(contactShown(contact))
      },
    },
    {
      on: 'DELETE /v1/people/{*person}:deleteContact', scopes: WRITE,
      run(c) {
        Object.assign(contactIn(c), { deleted: true, version: ++counter })
        return ok({})
      },
    },
    {
      on: 'GET /v1/people/{*person}/connections', scopes: READ, query: ['pageToken', 'personFields', 'syncToken', 'pageSize', 'sortOrder', 'sources', 'requestSyncToken'],
      run(c) {
        if (c.at.person !== 'me') throw invalid('Only people/me is valid for connections.')
        const fields = maskIn(c, 'personFields')
        const since = /^sync-(\d+)-(\d+)$/.exec(Buffer.from(c.query.get('syncToken') ?? '', 'base64url').toString())
        // "Sync tokens expire 7 days after the full sync"
        if (c.query.has('syncToken') && (!since || around.now().getTime() - Number(since[2]) > WEEK)) throw new GoogleError(400, 'failedPrecondition', 'Sync token is expired. Clear local cache and retry call without the sync token.', { state: 'FAILED_PRECONDITION', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'EXPIRED_SYNC_TOKEN', domain: 'googleapis.com' }] })
        const all = bookOf(c.account).contacts.filter(x => !x.other && (since ? x.version > Number(since[1]) : !x.deleted)).sort((a, b) => a.version - b.version)
        const size = sizeIn(c, 100, 1000)
        const { items, next } = base.page(c, all, { usual: size, most: 1000, name: 'pageSize' })
        const sync = next.nextPageToken === undefined && (c.query.get('requestSyncToken') === 'true' || since) ? { nextSyncToken: Buffer.from(`sync-${counter}-${around.now().getTime()}`).toString('base64url') } : {}
        return ok({ ...(items.length > 0 ? { connections: items.map(x => picked(contactShown(x), fields)) } : {}), ...next, ...sync, totalPeople: all.length, totalItems: all.length })
      },
    },
    {
      on: 'GET /v1/people/{*person}', scopes: ANYBODY, query: ['personFields', 'sources'],
      run(c) {
        const fields = maskIn(c, 'personFields')
        if (c.at.person === 'me') return ok(picked(accountShown(c.account, 'PROFILE'), fields))
        const account = directory().find(a => a.id === c.at.person)
        if (account && inCompany(c.account)) return ok(picked(accountShown(account, 'DOMAIN_PROFILE'), fields))
        if (!READ.some(s => c.scopes.includes(s))) throw notFound()
        return ok(picked(contactShown(contactIn(c)), fields))
      },
    },
  ]

  return {
    name: 'people',
    hosts: [PEOPLE_HOST],
    errors: 'state',
    routes,
    commands: {
      contact: {
        takes: '{ "person": "mia", "name": "Carla Customer", "email"?, "phone"?, "company"?, "other"?: true }: the person has a contact. `other`: only among "Other contacts", which Gmail collects by itself. A search finds it from the second time on',
        run(input) {
          onlyFields(input, 'person', 'name', 'email', 'phone', 'company', 'other')
          const book = bookOf(accountIn(input.person))
          const made: Contact = {
            id: `c${around.next()}${createHash('sha256').update(String(counter)).digest().readUIntBE(0, 6)}`, version: ++counter, deleted: false, other: input.other === true,
            fields: { names: [namesOf(textIn(input, 'name'))], ...(input.email === undefined ? {} : { emailAddresses: [{ value: textIn(input, 'email') }] }), ...(input.phone === undefined ? {} : { phoneNumbers: [{ value: textIn(input, 'phone') }] }), ...(input.company === undefined ? {} : { organizations: [{ name: textIn(input, 'company') }] }) },
          }
          book.contacts.push(made)
          return { id: `${made.other ? 'otherContacts' : 'people'}/${made.id}` }
        },
      },
    },
    state: () => ({ contacts: Object.fromEntries([...books].filter(([, b]) => b.contacts.length > 0).map(([mail, b]) => [mail, b.contacts.filter(x => !x.deleted).map(contactShown)])) }),
    gone: account => void books.delete(account.mail),
    reset() {
      books = new Map()
      counter = 0
    },
  }
}

export const PEOPLE_FOLLOWS = [`${DOCS}/v1/contacts`, `${DOCS}/v1/directory`, `${DOCS}/api/rest`]
export const PEOPLE_REFUSALS: readonly Refusal[] = [
  { what: 'A search or a list without `readMask` or `personFields`, or with a field that is not there', answer: '400 INVALID_ARGUMENT', document: `${DOCS}/api/rest/v1/people/searchContacts` },
  { what: 'The first search after a new contact', answer: 'the state of before: Google wants a search with an empty query first', document: `${DOCS}/v1/contacts#search_the_users_contacts` },
  { what: 'The directory for somebody who is not in the company', answer: '403 PERMISSION_DENIED', document: `${DOCS}/v1/directory` },
  { what: 'A contact that somebody else changed in the meantime', answer: '400 FAILED_PRECONDITION', document: `${DOCS}/api/rest/v1/people/updateContact` },
  { what: 'A syncToken older than 7 days', answer: '400 FAILED_PRECONDITION with EXPIRED_SYNC_TOKEN', document: `${DOCS}/api/rest/v1/people.connections/list` },
]
