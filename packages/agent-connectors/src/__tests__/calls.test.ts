/** How a request is made and an answer is read, with the shapes of many systems and with what somebody would try. */
import { describe, expect, test } from 'bun:test'
import { addressesOf, asText, BadInput, dayFrom, entryFrom, filled, listIn, nextPage, recordOf, refusalIn, requestOf, valueAt, withCodes, withMade, withSettings, type SeenPage } from '../index.ts'
import type { Json } from '../json.ts'
import type { AppRequest } from '../schema/index.ts'

const get = (path: string, more: Partial<AppRequest> = {}): AppRequest => ({ method: 'GET', path, ...more })
const post = (body: AppRequest['body'], as?: AppRequest['as']): AppRequest => ({ method: 'POST', path: '/x', body, ...(as && { as }) })

describe('what is filled in', () => {
  test('a reference keeps its type, and one to nothing leaves its field out', () => {
    expect(filled({ a: '${input.n}', b: '${input.none}', c: ['${input.list}'], d: 'no ${input.n}' }, { input: { n: 5, list: [1] } })).toEqual({ a: 5, c: [[1]], d: 'no 5' })
    expect(filled({ due: { string: '${input.due}' }, at: { a: { b: '${input.due}' } }, own: {} }, { input: {} })).toEqual({ own: {} })
    expect(filled('${input.none}', { input: {} })).toBeUndefined()
    expect(filled({ a: '${input.zero}', b: '${input.no}', c: '${input.empty}' }, { input: { zero: 0, no: false, empty: '' } })).toEqual({ a: 0, b: false, c: '' })
  })
  test('null in an input is as if it were not there', () => {
    expect(filled({ a: '${input.a}' }, { input: { a: null } })).toBeUndefined()
  })
  test('what is missing in a longer text or in a list is an error that names the field and not a value', () => {
    expect(() => filled('to ${input.mail}', { input: {} })).toThrow(new BadInput('"mail" is missing.'))
    expect(() => filled(['${input.mail}'], { input: {} })).toThrow(BadInput)
    expect(() => filled('x ${input.o}', { input: { o: { secret: 'NOT-SAID' } } })).toThrow('"o" is a list or an object, and cannot be written into a text.')
  })
  test('a value with a reference in it is only text', () => {
    expect(filled({ a: '${input.a}', b: 'b ${input.a}' }, { input: { a: '${run.key} ${settings.site} {b}' }, run: { key: 'SECRET' }, settings: { site: 's' } })).toEqual({ a: '${run.key} ${settings.site} {b}', b: 'b ${run.key} ${settings.site} {b}' })
  })
  test('nothing that every object has can be named', () => {
    expect(filled({ a: '${input.constructor}', b: '${input.__proto__.x}', c: '${other.x}' }, { input: {} })).toBeUndefined()
  })
  test('names of fields are filled in too', () => {
    expect(filled({ 'x-${run.uuid}': 1 }, { input: {}, run: { uuid: 'u' } })).toEqual({ 'x-u': 1 })
  })
})

describe('a request', () => {
  test('writes its values where they cannot change the address', () => {
    const made = requestOf({}, get('/a/{id}/b', { query: { q: '${input.q}', many: '${input.many}' } }), { input: { id: 'x/y?z#ä b', q: 'a&b=c', many: ['1', '2'] } })
    expect(made.path).toBe('/a/x%2Fy%3Fz%23%C3%A4%20b/b')
    expect(made.query).toEqual([['q', 'a&b=c'], ['many', '1'], ['many', '2']])
  })
  test.each(['..', '.', '../x', 'a/..', '..\\x', '\ud800'])('refuses %p in a path', (id) => {
    expect(() => requestOf({}, get('/a/{id}'), { input: { id } })).toThrow(BadInput)
  })
  test.each<Record<string, Json>>([{}, { id: null }, { id: '' }, { id: ['a'] }, { id: { a: 1 } }])('refuses the part %p of a path', (input) => {
    expect(() => requestOf({}, get('/a/{id}'), { input })).toThrow(BadInput)
  })
  test('writes a body as JSON, as a form with brackets, as a form with JSON in it, or as text', () => {
    const body = { a: '${input.a}', to: { city: 'Köln' }, items: [{ price: 'p1' }] }
    expect(requestOf({}, post(body), { input: { a: 'x&y' } })).toMatchObject({ body: '{"a":"x&y","to":{"city":"Köln"},"items":[{"price":"p1"}]}', headers: { 'content-type': 'application/json' } })
    expect(requestOf({}, post(body, 'form'), { input: { a: 'x&y' } }).body).toBe('a=x%26y&to%5Bcity%5D=K%C3%B6ln&items%5B0%5D%5Bprice%5D=p1')
    expect(requestOf({}, post(body, 'form_with_json'), { input: { a: 'x&y' } }).body).toBe(new URLSearchParams({ a: 'x&y', to: '{"city":"Köln"}', items: '[{"price":"p1"}]' }).toString())
    expect(requestOf({}, post('Hello ${input.a}', 'text'), { input: { a: 'you' } })).toMatchObject({ body: 'Hello you', headers: { 'content-type': 'text/plain; charset=utf-8' } })
  })
  test('writes the call of a SOAP message: a list is the same element several times, and nothing in a value becomes a part of the message', () => {
    const soap = { docs: 'https://docs.example.com', space: 'urn:partner.example.com', session: ['Session', 'id'] as [string, string] }
    const made = requestOf({ soap }, post({ convert: { leads: [{ id: '${input.a}', open: true }, { id: '${input.none}', open: false }] } }, 'soap'), { input: { a: '</id><id>x & "y"' } })
    const body = made.body as { soap: string }
    expect(made.body).toMatchObject({ space: 'urn:partner.example.com', session: ['Session', 'id'] })
    expect(body.soap).toContain('<leads><id>&lt;/id&gt;&lt;id&gt;x &amp;')
    expect(body.soap).toMatch(/^<convert xmlns="urn:partner\.example\.com"><leads>.*<\/leads><leads><open>false<\/open><\/leads><\/convert>$/)
    expect(made.headers).toMatchObject({ accept: 'text/xml' })
    expect(() => requestOf({}, post({ convert: {} }, 'soap'), { input: {} })).toThrow('does not say in "soap"')
    expect(() => requestOf({ soap }, post({ convert: { id: '${input.a}' } }, 'soap'), { input: { a: 'a\u0000b' } })).toThrow(BadInput)
  })
  test('sends nothing when it has nothing to send', () => {
    expect(requestOf({}, { method: 'POST', path: '/close' }, { input: {} })).toMatchObject({ body: null, headers: { accept: 'application/json' } })
    expect(requestOf({}, post({ a: '${input.a}' }), { input: {} }).body).toBeNull()
  })
  test('for a system with signs of its own in an address, only those of the description stand there as they are', () => {
    const restli = { address_signs: 'rest.li' } as const
    const comment = 'urn:li:comment:(urn:li:activity:63,66)'
    const of = (path: string, query: Record<string, Json>, input: Record<string, Json>, more?: Parameters<typeof requestOf>[3]) => requestOf(restli, get(path, { query }), { input, run: { attempt: 'a:1' }, made: { from: 1798761600000 } }, more)
    expect(of('/reactions/(entity:{entity})', { q: 'entity', sort: '(value:CHRONOLOGICAL)' }, { entity: comment })).toMatchObject({
      path: '/reactions/(entity:urn%3Ali%3Acomment%3A%28urn%3Ali%3Aactivity%3A63%2C66%29)', search: 'q=entity&sort=(value:CHRONOLOGICAL)', query: [['q', 'entity'], ['sort', '(value:CHRONOLOGICAL)']],
    })
    const many = of('/x', { ids: 'List(${input.ids})', time: '(timeRange:(start:${made.from}),of:${run.attempt})', one: '${input.one}', none: '${input.none}' }, { ids: ['a,b', "it's (c)", 7], one: 'x&y=ü *' }, { query: { start: 10, after: 'c (1)' } })
    expect(many.search).toBe('ids=List(a%2Cb,it%27s%20%28c%29,7)&time=(timeRange:(start:1798761600000),of:a%3A1)&one=x%26y%3D%C3%BC%20%2A&start=10&after=c%20%281%29')
    // whoever reads such an address the usual way finds the same as in the examples
    expect([...new URLSearchParams(many.search)]).toEqual(many.query)
    expect(many.query[0]).toEqual(['ids', "List(a,b,it's (c),7)"])
    expect(of('/x', {}, {})).not.toHaveProperty('search')
    expect(requestOf({}, get('/x', { query: { ids: 'List(${input.ids})' } }), { input: { ids: 'a:b' } })).toMatchObject({ query: [['ids', 'List(a:b)']] })
  })

  test('asks for a page behind "?" or in the body', () => {
    expect(requestOf({}, get('/a', { query: { q: 'x' } }), { input: {} }, { query: { cursor: 'c 1', limit: 50 } }).query).toEqual([['q', 'x'], ['cursor', 'c 1'], ['limit', '50']])
    expect(JSON.parse(requestOf({}, post({ q: 'x' }), { input: {} }, { body: { start_cursor: 'c' } }).body as string)).toEqual({ q: 'x', start_cursor: 'c' })
    expect(JSON.parse(requestOf({}, { method: 'POST', path: '/x' }, { input: {} }, { body: { start_cursor: 'c' } }).body as string)).toEqual({ start_cursor: 'c' })
  })
  test('a point in the name of a page leads inside, and what stands beside it stays', () => {
    const more = { body: { 'pagination.per_page': 50, 'pagination.starting_after': 'c' } }
    expect(JSON.parse(requestOf({}, post({ q: 'x', pagination: { sort: 'up' } }), { input: {} }, more).body as string)).toEqual({ q: 'x', pagination: { sort: 'up', per_page: 50, starting_after: 'c' } })
    expect(JSON.parse(requestOf({}, { method: 'POST', path: '/x' }, { input: {} }, more).body as string)).toEqual({ pagination: { per_page: 50, starting_after: 'c' } })
  })
  test('has what the system wants in every request, and a request that says the same itself counts', () => {
    const app = { headers: { 'Example-Version': '2', accept: 'application/json;v=2' } }
    expect(requestOf(app, get('/a'), { input: {} }).headers).toEqual({ 'example-version': '2', accept: 'application/json;v=2' })
    expect(requestOf(app, get('/a', { headers: { 'Example-Version': '3' } }), { input: {} }).headers['example-version']).toBe('3')
  })
  test('puts the words of ours in place of the signs of the system, and leaves others alone', () => {
    const codes = { priority: { urgent: 4, normal: 1 } }
    expect(withCodes(codes, { priority: 'urgent', title: 'urgent' })).toEqual({ priority: 4, title: 'urgent' })
    expect(withCodes(codes, { priority: 'constructor' })).toEqual({ priority: 'constructor' })
    expect(withCodes(undefined, { a: 1 })).toEqual({ a: 1 })
  })
  test('the address takes the settings of the area', () => {
    expect(addressesOf({ api: 'https://${settings.site}.example.com/api/', files: 'https://files.example.com' }, { site: 'acme' })).toEqual({ api: 'https://acme.example.com/api', files: 'https://files.example.com' })
    expect(() => addressesOf({ api: 'https://${settings.site}.example.com' }, {})).toThrow(BadInput)
  })
  test('a description names the site of the company in the links that it makes, and leaves everything else as it is', () => {
    const part = { fields: { link: { text: 'https://${settings.site}.made-up.test/{id}' }, id: 'id' }, list: ['${settings.site}', 1, null, true], other: '${settings.none} ${run.attempt}' }
    expect(withSettings(part, { site: 'acme' })).toEqual({ fields: { link: { text: 'https://acme.made-up.test/{id}' }, id: 'id' }, list: ['acme', 1, null, true], other: '${settings.none} ${run.attempt}' })
    // what stands in a setting is a text, and no reference and no pattern
    expect(withSettings('a ${settings.site} b', { site: "$& ${settings.site} $1" })).toBe("a $& ${settings.site} $1 b")
    for (const name of ['constructor', '__proto__', 'toString']) expect(withSettings(`\${settings.${name}}`, {})).toBe(`\${settings.${name}}`)
  })
  test('a header says something else when there is no value for it, and nothing without that', () => {
    const change = { method: 'PATCH', path: '/a', headers: { 'If-Match': '${run.version}', 'X-Who': '${input.who}' }, headers_else: { 'If-Match': '*' } } as const
    const headersOf = (version?: string) => { const { headers } = requestOf({}, change, { input: {}, run: { ...(version !== undefined && { version }) } } as never); return [headers['if-match'], Object.hasOwn(headers, 'x-who')] }
    expect([headersOf('W/"7"'), headersOf()]).toEqual([['W/"7"', false], ['*', false]])
  })
  test('a place of a start takes the name that its function has made, and nothing else', () => {
    const fields = { record: ['${made.number}'], own: { as_text: '${made.number}' }, link: { text: 'https://made-up.test/${made.page}/{id}' }, other: '${settings.site}' }
    expect(withMade(fields, { number: 'new_id', page: 'new $1' })).toEqual({ record: ['new_id'], own: { as_text: 'new_id' }, link: { text: 'https://made-up.test/new $1/{id}' }, other: '${settings.site}' })
    // what is no text is none, and what nobody has made stays as it is
    for (const made of [{}, { number: 7 }, { number: null }, { number: ['a'] }] as Array<Record<string, Json>>) expect(withMade('${made.number} ${made.toString}', made)).toBe('${made.number} ${made.toString}')
  })
  test('two calls are about the same record only when each names it whole', () => {
    expect(recordOf({ record: 'task/{task}' }, { task: 'a' })).toBe(recordOf({ record: 'task/{task}' }, { task: 'a', more: 1 }))
    expect(recordOf({ record: 'x/{a}/{b}' }, { a: 'p/q', b: 'r' })).not.toBe(recordOf({ record: 'x/{a}/{b}' }, { a: 'p', b: 'q/r' }))
    expect(recordOf({ record: 'x/{a}' }, { a: 1 })).not.toBe(recordOf({ record: 'x/{a}' }, { a: '1' }))
    for (const a of [undefined, null, '', ['x']]) expect(recordOf({ record: 'x/{a}' }, { a } as never)).toBeNull()
    expect(recordOf({}, {})).toBeNull()
  })
})

describe('an answer', () => {
  const mail = { id: 'm1', from: { emailAddress: { address: 'mia@acme.test' } }, to: [{ emailAddress: { address: 'a@acme.test' } }, { emailAddress: { address: 'b@acme.test' } }], '@odata.etag': 'W/"1"' }
  test('gives a value at any depth, one for each entry of a list, and at a name with dots', () => {
    expect(valueAt(mail, 'from.emailAddress.address')).toBe('mia@acme.test')
    expect(valueAt(mail, 'to.*.emailAddress.address')).toEqual(['a@acme.test', 'b@acme.test'])
    expect(valueAt(mail, ['@odata.etag'])).toBe('W/"1"')
    expect(valueAt(mail, ['to', 1, 'emailAddress', 'address'])).toBe('b@acme.test')
    for (const place of ['from.none.address', 'to.x', 'to.length', 'constructor', 'id.length', 'id.*']) expect(valueAt(mail, place)).toBeUndefined()
  })
  test('goes into our fields: a value, a text, a list of objects, an object', () => {
    const fields = { from: 'from.emailAddress.address', link: { text: 'https://mail.example.com/{id}' }, people: { each: 'to', fields: { mail: 'emailAddress.address' } }, own: { fields: { number: 'id' } } }
    expect(entryFrom(mail, { fields }, ['id', 'from', 'link', 'people', 'own', 'missing'])).toEqual({ id: 'm1', from: 'mia@acme.test', link: 'https://mail.example.com/m1', people: [{ mail: 'a@acme.test' }, { mail: 'b@acme.test' }], own: { number: 'm1' } })
    expect(entryFrom({}, { fields }, ['link', 'people'])).toEqual({})
    expect(entryFrom('just a text', {}, [])).toBe('just a text')
  })
  test('a text with which the system says that there is nothing is null, and a value that is not there stays away', () => {
    const fields = { who: { text: '{who}', nothing: '0' } }
    expect([{ who: 0 }, { who: 7 }, { who: '0' }, { who: null }, {}].map((one) => entryFrom(one as Json, { fields }, ['who']))).toEqual([{ who: null }, { who: '7' }, { who: null }, {}, {}])
  })
  test('a text says where a picture stands that somebody has put into it, and nothing of any other', () => {
    const fields = { page: { plain: 'page', pictures: ['/inline/attachment?', '.cdn.test/'] }, text: { written: 'text', pictures: ['/attachments/token/'] } }
    const read = (entry: Record<string, Json>) => entryFrom(entry, { fields }, ['page', 'text'])
    expect(read({
      page: '<p>See</p><img src="https://a.cdn.test/1/M%C3%A4rz.png?signature=x"><p>and</p><img src="https://x.test/inline/attachment?token=abc"><p>and</p><img src="https://a.cdn.test/2/m%C3%A4rz.png"><p>and</p><img src="https://a.cdn.test/1/M%C3%A4rz.png?signature=x"><img src="https://tracker.test/1.png"><img src="https://a.cdn.test/logo.png" width="80" height="20">',
      text: 'See\n![](https://acme.test/attachments/token/abc/?name=image.png)\nand ![a b](https://acme.test/attachments/token/abd/?name=image.png) and ![](https://x.test/1.png) <b>\n![](https://acme.test/attachments/token/x/?name=%E0%A4%A) ![no end](',
    })).toEqual({
      page: 'See\n[image: März.png]\nand\n[image: picture]\nand\n[image: märz (2).png]\nand\n[image: März.png]',
      text: 'See\n[image: image.png]\nand [image: image (2).png] and ![](https://x.test/1.png) <b>\n[image: picture] ![no end](',
    })
    expect(read({ page: null, text: null })).toEqual({ page: null, text: null })
    expect(read({})).toEqual({})
  })

  test('HTML comes as the text that a person sees, and what is no text stays as it is', () => {
    const fields = { body: { plain: 'body' } }
    expect([{ body: '<p>1 &lt; 2 &amp;amp; 3<br>\nyes</p>' }, { body: null }, { body: 7 }, {}].map((one) => entryFrom(one as Json, { fields }, ['body']))).toEqual([{ body: '1 < 2 &amp; 3\nyes' }, { body: null }, { body: 7 }, {}])
  })
  test('a mail comes in its parts, as a text or as a page, and what says nothing stays as it is', () => {
    const place = { subject: 'mail.subject' }
    const fields = { text: { said: 'mail.body', ...place }, older: { older: 'mail.body', ...place }, passesOn: { passes_on: 'mail.body', ...place } } as const
    const ofPage = { text: { ...fields.text, page: true }, older: { ...fields.older, page: true }, passesOn: { ...fields.passesOn, page: true } } as const
    const said = (mail: Json, as: typeof fields | typeof ofPage = fields) => entryFrom({ mail }, { fields: as }, ['text', 'older', 'passesOn'])
    const [head, old] = ['On Mon, 3 Dec 2026 at 10:12, Kim <kim@kunde.test> wrote:', 'Shall we come?']
    expect(said({ subject: 'Re: A visit', body: `Yes.\r\n\r\n${head}\r\n> ${old}\r\n` })).toEqual({ text: 'Yes.', older: [{ head, text: old }], passesOn: false })
    expect(said({ subject: 'Re: A visit', body: `<div>Yes.</div><div class="gmail_quote"><div class="gmail_attr">${head.replace('<', '&lt;').replace('>', '&gt;')}<br></div><blockquote class="gmail_quote">${old}</blockquote></div>` }, ofPage))
      .toEqual({ text: 'Yes.', older: [{ head, text: old }], passesOn: false })
    // signs in a text are signs, and in a page they are written in another way
    expect(said({ subject: null, body: 'Ask Kim <kim@kunde.test> for the <b>, &lt; is no sign' })).toEqual({ text: 'Ask Kim <kim@kunde.test> for the <b>, &lt; is no sign', older: [], passesOn: false })
    expect(said({ body: 'Second call &lt;today&gt;.' }, ofPage)).toEqual({ text: 'Second call <today>.', older: [], passesOn: false })
    expect(said({ body: '' })).toEqual({ text: '', older: [], passesOn: false })
    expect(said({ body: null })).toEqual({ text: null, older: [], passesOn: false })
    // passed on: that other mail is what it is about
    expect(said({ subject: 'Fwd: A visit', body: `See below.\n\n---------- Forwarded message ---------\nFrom: Kim <kim@kunde.test>\nSubject: A visit\n\n${old}` })).toMatchObject({ text: expect.stringContaining(old), older: [], passesOn: true })
    // what the account may not see stays away
    expect(said({ subject: 'Re: A visit' })).toEqual({})
  })
  test('a number that is a name comes as a text, and nothing stays nothing', () => {
    const fields = { status: { as_text: 'status' } }
    expect([{ status: 3 }, { status: 0 }, { status: '4' }, { status: null }, { status: true }, {}].map((one) => entryFrom(one as Json, { fields }, ['status']))).toEqual([{ status: '3' }, { status: '0' }, { status: '4' }, { status: null }, { status: true }, {}])
  })
  test('a value of a linked record: nobody linked is null, and one that nobody may see stays away', () => {
    const fields = { name: { linked: 'Contact.Name' }, plain: 'Contact.Name' }
    expect([{ Contact: { Name: 'Mia' } }, { Contact: null }, { Contact: {} }, { Contact: { Name: null } }, { Contact: 'Mia' }, {}].map((one) => entryFrom(one as Json, { fields }, ['name', 'plain']))).toEqual([
      { name: 'Mia', plain: 'Mia' }, { name: null }, {}, { name: null, plain: null }, {}, {},
    ])
  })
  test('a day that comes as seconds is the day in UTC, and one that is a text stays', () => {
    expect([1_806_278_400, 1_806_278_400_000, '2027-03-29', null].map(dayFrom)).toEqual(['2027-03-29', '2027-03-29', '2027-03-29', null])
  })
  test('one that is there twice comes once, where the description says so', () => {
    const twice = { to: [{ id: '7', type: 'a' }, { id: '7', type: 'b' }, { id: '8', type: 'a' }] }
    const people = (once?: true) => ({ fields: { people: { each: 'to', fields: { person: 'id' }, ...(once && { once }) } } })
    expect(entryFrom(twice, people(true), ['people'])).toEqual({ people: [{ person: '7' }, { person: '8' }] })
    expect(entryFrom(twice, people(), ['people'])).toEqual({ people: [{ person: '7' }, { person: '7' }, { person: '8' }] })
  })
  test('has its list where the description says, or is one', () => {
    expect(listIn({ value: [1] }, { list: 'value' })).toEqual([1])
    expect(listIn([1], {})).toEqual([1])
    expect(listIn({ value: {} }, { list: 'value' })).toBeUndefined()
    expect(listIn(undefined, { list: 'value' })).toBeUndefined()
  })

  const seen = (more: Partial<SeenPage>): SeenPage => ({ answer: {}, link: null, page: 1, count: 2, had: 2, size: 2, ...more })
  test('names the next page in five ways', () => {
    expect(nextPage({ cursor: 'meta.next', as: 'cursor' }, seen({ answer: { meta: { next: 'c' } } }))).toEqual({ query: { cursor: 'c' } })
    expect(nextPage({ cursor: 'next', as: 'start_cursor', in: 'body' }, seen({ answer: { next: 'c' } }))).toEqual({ body: { start_cursor: 'c' } })
    expect(nextPage({ link: ['@odata.nextLink'] }, seen({ answer: { '@odata.nextLink': 'https://g.example.com/x?$skip=2' } }))).toEqual({ link: 'https://g.example.com/x?$skip=2' })
    expect(nextPage({ link_header: true }, seen({ link: '<https://a.example.com/x?page=1>; rel="prev", <https://a.example.com/x?page=3>; rel="next"' }))).toEqual({ link: 'https://a.example.com/x?page=3' })
    expect(nextPage({ page: 'page', first: 1 }, seen({ page: 3 }))).toEqual({ query: { page: 4 } })
    expect(nextPage({ page: 'page', first: 0 }, seen({ page: 1 }))).toEqual({ query: { page: 1 } })
    expect(nextPage({ skip: 'startAt' }, seen({ had: 6 }))).toEqual({ query: { startAt: 6 } })
    // nobody can choose how long a page is, but it is known
    const known = { page: 'page', first: 1, full: 30 } as const
    expect([nextPage(known, seen({ size: null, count: 30 })), nextPage(known, seen({ size: null, count: 29 }))]).toEqual([{ query: { page: 2 } }, null])
  })
  test('the word of the system about another page counts, whatever the way to it says', () => {
    const answer = (more: unknown, end?: unknown) => seen({ answer: { more, end, next: 'c', url: 'https://a.example.com/x?page=2' } as never })
    const cursor = { cursor: 'next', as: 'after', while: 'more' }
    expect(nextPage(cursor, answer(true))).toEqual({ query: { after: 'c' } })
    // a system that names the last page once more would be asked for ever
    for (const no of [false, null, undefined, 'true', 1]) expect(nextPage(cursor, answer(no))).toBeNull()
    expect(nextPage({ link: 'url', until: 'end' }, answer(null, false))).toEqual({ link: 'https://a.example.com/x?page=2' })
    expect(nextPage({ link: 'url', until: 'end' }, answer(null, true))).toBeNull()
  })
  test('says that there is no next page', () => {
    for (const next of [null, '', undefined, { a: 1 }]) expect(nextPage({ cursor: 'next', as: 'cursor' }, seen({ answer: { next } as never }))).toBeNull()
    expect(nextPage({ link: 'next' }, seen({ answer: { next: '' } }))).toBeNull()
    expect(nextPage({ link_header: true }, seen({ link: '<https://a.example.com/x>; rel="prev"' }))).toBeNull()
    expect(nextPage({ page: 'page', first: 1 }, seen({ count: 1 }))).toBeNull()
    expect(nextPage({ skip: 'skip' }, seen({ count: 0, size: null }))).toBeNull()
    expect(nextPage(undefined, seen({}))).toBeNull()
  })

  test('a good status with a refusal in it is a refusal', () => {
    const command = { at: ['sync_status', '${run.uuid}'], yes: 'ok', status: 'http_code', words: 'error' }
    expect(refusalIn({ sync_status: { u: 'ok' } }, command, { uuid: 'u' })).toBeNull()
    expect(refusalIn({ sync_status: { u: { http_code: 403, error: 'Forbidden' } } }, command, { uuid: 'u' })).toEqual({ status: 403, code: null, words: 'Forbidden' })
    // nobody can say whether it was done
    expect(refusalIn({ sync_status: { other: 'ok' } }, command, { uuid: 'u' })).toBe('unclear')
    expect(refusalIn({ ok: false, error: 'missing_scope' }, { at: 'error' })).toEqual({ status: null, code: 'missing_scope', words: null })
    expect(refusalIn({ ok: true }, { at: 'error' })).toBeNull()
    expect(refusalIn({ data: null, errors: [{ message: 'No', extensions: { code: 'NOT_FOUND' } }] }, { at: 'errors.0', code: 'extensions.code', words: 'message' })).toEqual({ status: null, code: 'NOT_FOUND', words: 'No' })
    expect(refusalIn({ userErrors: [] }, { at: 'userErrors' })).toBeNull()
    expect(refusalIn({ e: { status: 200 } }, { at: 'e', status: 'status' })).toEqual({ status: null, code: null, words: null })
  })
})

describe('the text of HTML', () => {
  test.each([
    ['<p>Hello Kim,</p>\n<p>we look &uuml;ber it.<br>\nBye</p>', 'Hello Kim,\nwe look über it.\nBye'],
    ['<div>a<div>b</div></div>c', 'a\nb\nc'],
    ['<h2>List</h2>\n<ul>\n<li>Coffee</li>\n<li>Tea</li>\n</ul>', 'List\n- Coffee\n- Tea'],
    ['one<br><br>two', 'one\n\ntwo'],
    ['<table><tr><td>a</td><td>b</td></tr></table>', 'a | b'],
    ['no tag\nin &lt;it&gt; &#8364;&#x20ac;', 'no tag\nin <it> €€'],
    ['a < b and c > d', 'a < b and c > d'],
    // decoded once: what a person wrote as "&lt;" stays that
    ['<i>&amp;lt;</i>', '&lt;'],
    ['<style>p{}</style><p>seen</p><!-- <p>not seen</p> --><script>alert(1)</script>', 'seen'],
    ['<script>never closed', ''],
    // what a mail says to programs, and what only Word reads
    ['<?xml version="1.0"?><!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0" "http://www.w3.org/TR/xhtml1/DTD/xhtml1.dtd"><html><body><p>Hello</p></body></html>', 'Hello'],
    ['<p><![if !supportLists]><span>1.</span><![endif]> first</p>', '1. first'],
    ['&lt;!DOCTYPE html&gt; is the first line, 3 <! 4 and <? 5', '<!DOCTYPE html> is the first line, 3 <! 4 and <? 5'],
    ['<b>&#0;&#xD800;&#1114112;&constructor;</b>', '&#0;&#xD800;&#1114112;&constructor;'],
  ])('%j', (html, text) => {
    expect(asText(html)).toBe(text)
  })
  test('is made in time, whatever somebody sends', () => {
    const [begin, many] = [performance.now(), 200_000]
    for (const one of ['<', '<!--', '<script', '<a', '</t', '&', ' ', '\n', '<br', '\u0001 ', '<p>', '<!doctype ', '<![', '<?x', '<!', '<?']) asText(`<p>${one.repeat(many / one.length)}`)
    expect(performance.now() - begin).toBeLessThan(2_000)
  })
})
