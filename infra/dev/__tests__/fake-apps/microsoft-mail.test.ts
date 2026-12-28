/** The mailboxes of the made-up Microsoft 365 and "tell me what is new" (BAS-3, #1982). The documents are named in `infra/dev/fake-apps/microsoft/mail.ts` and `subscriptions.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { graphOf, refusal } from './graph-help.ts'
import { ask, bearer, LONG_TEXT, notRefused, startApp, type TestApp, type Wrong } from './help.ts'

let apps: FakeApps
let app: TestApp
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
const { asPerson, asApp, call } = graphOf(() => apps)
let mia = ''
beforeEach(async () => {
  apps.reset()
  app.seen.length = 0
  app.answers = null
  mia = await asPerson('mia', 'Mail.ReadWrite', 'Mail.Send')
})
const mail = (input: Record<string, unknown>) => apps.do('microsoft', 'mail', { to: 'mia', from: 'otto', ...input }) as Promise<any>
const to = (...addresses: string[]) => addresses.map(address => ({ emailAddress: { address } }))
const get = (path: string, headers?: Record<string, string>, access = mia) => call(access, 'GET', path, undefined, headers)
const post = (path: string, body?: unknown, headers?: Record<string, string>, access = mia) => call(access, 'POST', path, body, headers)
const box = (of = 'mia') => apps.state('microsoft').mailboxes[of] ?? {}
const subjects = (got: { body: any }) => got.body.value.map((m: any) => m.subject)

describe('reading', () => {
  it('lists the newest first, ten on a page, and gives a page after another', async () => {
    for (let i = 0; i < 23; i++) await mail({ subject: `mail ${i}`, received: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString() })
    const seen: string[] = []
    let next = '/me/messages?$select=subject'
    for (let pages = 0; next; pages++) {
      const got = await get(next)
      expect(got.body.value.length).toBe(pages < 2 ? 10 : 3)
      expect(Object.keys(got.body.value[0]).sort()).toEqual(['@odata.etag', 'id', 'subject'])
      seen.push(...subjects(got))
      next = got.body['@odata.nextLink']
    }
    expect(seen).toEqual(Array.from({ length: 23 }, (_x, i) => `mail ${22 - i}`))
    expect((await get('/me/messages?$top=1000')).body.value).toHaveLength(23)
    expect(await refusal(get('/me/messages?$top=1001'))).toEqual([400, 'BadRequest'])
    expect((await get('/me/messages?$count=true&$top=1')).body['@odata.count']).toBe(23)
  })

  it('gives every field of a mail, the text of an HTML mail when that is asked for, and nothing that runs', async () => {
    const { id, message_id } = await mail({ from: 'billing@northwind.test', name: 'Jürgen <Billing> 😀', subject: '请付款 & more', html: '<p onclick="steal()">Please <b>pay</b> 120&nbsp;€</p><script>steal()</script><p>Thanks</p>', cc: ['adam'], reply_to: 'desk@northwind.test', importance: 'high' })
    const got = await get(`/me/messages/${id}`)
    expect(got.body).toMatchObject({
      id, internetMessageId: message_id, subject: '请付款 & more', importance: 'high', isRead: false, isDraft: false, hasAttachments: false, from: { emailAddress: { name: 'Jürgen <Billing> 😀', address: 'billing@northwind.test' } },
      toRecipients: [{ emailAddress: { name: 'Mia Member', address: 'member@acme.test' } }], ccRecipients: [{ emailAddress: { name: 'Adam Admin', address: 'admin@acme.test' } }], replyTo: [{ emailAddress: { address: 'desk@northwind.test' } }],
      body: { contentType: 'html', content: '<p>Please <b>pay</b> 120&nbsp;€</p><p>Thanks</p>' }, bodyPreview: 'Please pay 120 € Thanks',
    })
    const text = await get(`/me/messages/${id}`, { prefer: 'outlook.body-content-type="text"' })
    expect(text.body.body).toEqual({ contentType: 'text', content: 'Please pay 120 €\r\nThanks' })
    expect(text.headers.get('preference-applied')).toBe('outlook.body-content-type="text"')
    const headers = (await get(`/me/messages/${id}?$select=internetMessageHeaders`)).body.internetMessageHeaders
    expect(headers.find((h: any) => h.name === 'From').value).toBe(`=?utf-8?B?${Buffer.from('Jürgen <Billing> 😀').toString('base64')}?= <billing@northwind.test>`)
    const mime = (await get(`/me/messages/${id}/$value`)).text
    expect(mime).toContain(`Subject: =?utf-8?B?${Buffer.from('请付款 & more').toString('base64')}?=`)
  })

  it('filters, sorts, and refuses a filter that does not fit the order', async () => {
    await mail({ subject: 'b', from: 'otto', files: [{ name: 'a.pdf', text: 'x' }] })
    await mail({ subject: 'a', from: 'adam' })
    await mail({ subject: 'c', from: 'otto' })
    const filtered = (q: Record<string, string>) => get(`/me/mailFolders/inbox/messages?${new URLSearchParams(q)}`)
    expect(subjects(await filtered({ $filter: "from/emailAddress/address eq 'otto@northwind.test' and hasAttachments eq true" }))).toEqual(['b'])
    expect(subjects(await filtered({ $filter: "startswith(subject,'a') or subject eq 'c'", $orderby: 'subject' }))).toEqual(['a', 'c'])
    expect(await refusal(filtered({ $filter: 'isRead eq false', $orderby: 'subject' }))).toEqual([400, 'InefficientFilter'])
    expect(await refusal(filtered({ $filter: "from/emailAddress/address eq 'otto@northwind.test'", $orderby: 'from/emailAddress/address,subject desc' }))).toEqual([400, 'InefficientFilter'])
    expect(subjects(await filtered({ $filter: "subject ge ' ' and isRead eq false", $orderby: 'subject desc' }))).toEqual(['c', 'b', 'a'])
    expect(await refusal(filtered({ $filter: 'isRead equals false' }))).toEqual([400, 'BadRequest'])
  })

  it('searches with the names of the search language, for whole beginnings of words', async () => {
    await mail({ subject: 'Invoice 4711', text: 'please pay soon', from: 'otto', files: [{ name: 'inv-4711.pdf', text: 'x' }] })
    await mail({ subject: 'Lunch', text: 'about the invoice', from: 'adam', received: '2026-12-01T10:00:00Z' })
    const search = (text: string) => get(`/me/messages?${new URLSearchParams({ $search: text })}`)
    const found = async (text: string) => subjects(await search(text)).sort()
    expect(await found('"invoice"')).toEqual(['Invoice 4711', 'Lunch'])
    expect(await found('"voice"')).toEqual([])
    expect(await found('"subject:invoice"')).toEqual(['Invoice 4711'])
    expect(await found('"from:adam invoice"')).toEqual(['Lunch'])
    expect(await found('"attachment:inv-4711.pdf"')).toEqual(['Invoice 4711'])
    expect(await found('"hasAttachments:true"')).toEqual(['Invoice 4711'])
    expect(await found('"body:\\"pay soon\\""')).toEqual(['Invoice 4711'])
    expect(await found('"received<=2026-12-01"')).toEqual(['Lunch'])
    expect((await search('invoice')).status).toBe(400)
    expect(await refusal(get('/me/messages?$search="x"&$orderby=subject'))).toEqual([400, 'SearchWithOrderBy'])
    expect((await get('/me/messages?$search="x"&$filter=isRead%20eq%20true')).status).toBe(400)
  })

  it('a mail with 40 files, a mail inside a mail, two megabytes of HTML, one that is signed and one that is encrypted', async () => {
    const many = await mail({ subject: '40', files: Array.from({ length: 40 }, (_x, i) => ({ name: `file ${i}.txt`, text: `content ${i}` })) })
    const files = (await get(`/me/messages/${many.id}/attachments?$select=id,name,size`)).body.value
    expect(files).toHaveLength(40)
    expect(files[39].contentBytes).toBeUndefined()
    expect((await get(`/me/messages/${many.id}/attachments/${files[39].id}/$value`)).text).toBe('content 39')
    expect(Buffer.from((await get(`/me/messages/${many.id}?$expand=attachments`)).body.attachments[7].contentBytes, 'base64').toString()).toBe('content 7')
    const inside = await mail({ subject: 'Fwd', mail_inside: { from: 'billing@northwind.test', subject: 'the real one', text: 'inner', files: [{ name: 'deep.txt', text: 'deep' }] } })
    const [item] = (await get(`/me/messages/${inside.id}/attachments`)).body.value
    expect(item).toMatchObject({ '@odata.type': '#microsoft.graph.itemAttachment', name: 'the real one' })
    expect(item.item).toBeUndefined()
    const whole = (await get(`/me/messages/${inside.id}/attachments/${item.id}?$expand=microsoft.graph.itemattachment/item`)).body
    expect(whole.item).toMatchObject({ subject: 'the real one', body: { content: 'inner' }, attachments: [{ name: 'deep.txt' }] })
    expect((await get(`/me/messages/${inside.id}/attachments/${item.id}/$value`)).text).toContain('Subject: the real one')
    const long = await mail({ subject: 'long', html: `<p>${'x'.repeat(2_000_000)}</p>` })
    expect((await get(`/me/messages/${long.id}`)).body.body.content).toHaveLength(2_000_007)
    for (const [sealed, type] of [['signed', 'multipart/signed'], ['encrypted', 'application/x-pkcs7-mime']]) {
      const { id } = await mail({ subject: sealed, text: 'secret plan', sealed })
      expect((await get(`/me/messages/${id}?$expand=attachments`)).body).toMatchObject({ body: { content: '' }, attachments: [{ name: 'smime.p7m', contentType: type }] })
    }
  })

  it('without the content for an app that may only see who wrote', async () => {
    const { id } = await mail({ subject: 'salary', text: 'secret' })
    const basic = await asPerson('mia', 'Mail.ReadBasic')
    const got = await get(`/me/messages/${id}`, {}, basic)
    expect(got.body.subject).toBe('salary')
    expect(got.text).not.toContain('secret')
    expect(await refusal(get('/me/messages?$search="secret"', {}, basic))).toEqual([403, 'ErrorAccessDenied'])
    expect(await refusal(get(`/me/messages/${id}/attachments`, {}, basic))).toEqual([403, 'ErrorAccessDenied'])
    expect(await refusal(get(`/me/messages/${id}/$value`, {}, basic))).toEqual([403, 'ErrorAccessDenied'])
    expect(await refusal(call(basic, 'PATCH', `/me/messages/${id}`, { isRead: true }))).toEqual([403, 'ErrorAccessDenied'])
    expect(await refusal(get('/me/messages', {}, await asPerson('mia', 'User.Read')))).toEqual([403, 'ErrorAccessDenied'])
  })
})

describe('whose mailbox', () => {
  it("another person's is closed, a shared one is open to its people with a right for shared ones, and the app reads all", async () => {
    const { id } = await mail({ to: 'invoices@fabrikam.test', subject: 'to all of us' })
    const path = '/users/invoices@fabrikam.test/messages'
    expect(await refusal(get(path))).toEqual([403, 'ErrorAccessDenied'])
    expect(subjects(await get(path, {}, await asPerson('mia', 'Mail.Read.Shared')))).toEqual(['to all of us'])
    expect(await refusal(get(path, {}, await asPerson('victor', 'Mail.Read.Shared')))).toEqual([403, 'ErrorAccessDenied'])
    expect(await refusal(get('/users/admin@acme.test/messages', {}, await asPerson('mia', 'Mail.Read', 'Mail.Read.Shared')))).toEqual([403, 'ErrorAccessDenied'])
    const all = await asApp('Mail.Read')
    expect((await get(`${path}/${id}`, {}, all)).body.subject).toBe('to all of us')
    expect(await refusal(call(all, 'PATCH', `${path}/${id}`, { isRead: true }))).toEqual([403, 'ErrorAccessDenied'])
    expect(await refusal(get('/users/nobody@fabrikam.test/messages', {}, all))).toEqual([404, 'Request_ResourceNotFound'])
    expect(await refusal(get(`/me/messages/${id}`))).toEqual([404, 'ErrorItemNotFound'])
    expect(await refusal(get('/me/messages/nonsense'))).toEqual([400, 'ErrorInvalidIdMalformed'])
  })
})

describe('writing', () => {
  it('a draft, changed, with a file, sent: it lies in Sent Items with another id, and arrives', async () => {
    const draft = await post('/me/messages', { subject: 'Offer', body: { contentType: 'HTML', content: `<p>${LONG_TEXT.length}</p>` }, toRecipients: to('admin@acme.test', 'otto@northwind.test'), bccRecipients: to('viewer@acme.test') })
    expect(draft).toMatchObject({ status: 201, body: { isDraft: true, subject: 'Offer' } })
    const { id } = draft.body
    expect((await call(mia, 'PATCH', `/me/messages/${id}`, { subject: 'Offer 2' }, { 'if-match': 'W/"old"' })).status).toBe(412)
    expect((await call(mia, 'PATCH', `/me/messages/${id}`, { subject: 'Offer 2' }, { 'if-match': draft.body['@odata.etag'] })).body.subject).toBe('Offer 2')
    expect((await post(`/me/messages/${id}/attachments`, { '@odata.type': '#microsoft.graph.fileAttachment', name: 'offer.pdf', contentBytes: Buffer.from('PDF').toString('base64') })).status).toBe(201)
    const sent = await post(`/me/messages/${id}/send`)
    expect([sent.status, sent.text]).toEqual([202, ''])
    expect(await refusal(get(`/me/messages/${id}`))).toEqual([404, 'ErrorItemNotFound'])
    expect(box().drafts).toBeUndefined()
    expect(box().sentitems).toMatchObject([{ subject: 'Offer 2', from: 'member@acme.test', bcc: ['viewer@acme.test'], files: [{ name: 'offer.pdf', size: 3 }] }])
    expect(box('adam').inbox).toMatchObject([{ subject: 'Offer 2', message_id: box().sentitems[0].message_id, bcc: [], files: [{ name: 'offer.pdf' }] }])
    expect(box('victor').inbox).toHaveLength(1)
    expect(apps.state('microsoft').mail_to_outside).toMatchObject([{ to: ['otto@northwind.test'], subject: 'Offer 2', files: ['offer.pdf'] }])
  })

  it('an immutable id finds it in Sent Items after it was sent, and an own mark finds it when the answer was lost', async () => {
    const immutable = { prefer: 'IdType="ImmutableId"' }
    const { id } = (await post('/me/messages', { subject: 'x', toRecipients: to('admin@acme.test') }, immutable)).body
    await post(`/me/messages/${id}/send`, undefined, immutable)
    expect((await get(`/me/messages/${id}`, immutable)).body).toMatchObject({ id, isDraft: false })
    const mark = 'String {66f5a359-4659-4830-9070-00047ec6ac6e} Name Nexgile-Key'
    const message = { subject: 'once', body: { contentType: 'text', content: 'x' }, toRecipients: to('admin@acme.test'), singleValueExtendedProperties: [{ id: mark, value: 'run-1/step-2' }], internetMessageHeaders: [{ name: 'x-nexgile-key', value: 'run-1/step-2' }] }
    apps.fault({ fault: 'lost_answer', service: 'microsoft', path: 'sendMail' })
    await expect(post('/me/sendMail', { message })).rejects.toThrow()
    const look = (value: string) => get(`/me/mailFolders/sentitems/messages?${new URLSearchParams({ $filter: `singleValueExtendedProperties/Any(ep: ep/id eq '${mark}' and ep/value eq '${value}')`, $expand: `singleValueExtendedProperties($filter=id eq '${mark}')` })}`)
    expect((await look('run-1/step-2')).body.value).toMatchObject([{ subject: 'once', singleValueExtendedProperties: [{ id: mark, value: 'run-1/step-2' }] }])
    expect((await look('run-1/step-3')).body.value).toEqual([])
    // The mark of the sender does not travel, the header does
    expect(box('adam').inbox.at(-1)).toMatchObject({ marks: [], headers: [{ name: 'x-nexgile-key', value: 'run-1/step-2' }] })
  })

  it('answers the one who wrote, or the address for answers, and all others when asked', async () => {
    const { id, message_id, conversation } = await mail({ subject: 'Refund?', text: 'how much <now>', cc: ['adam', 'billing@northwind.test'], reply_to: 'desk@northwind.test' })
    expect((await post(`/me/messages/${id}/reply`, { comment: '10 € & no more' })).status).toBe(202)
    const answer = box().sentitems[0]
    expect(answer).toMatchObject({ subject: 'RE: Refund?', to: ['desk@northwind.test'], cc: [], conversation })
    expect(answer.text).toStartWith('10 € & no more')
    expect(answer.text).toContain('how much <now>')
    const draft = (await post(`/me/messages/${id}/createReplyAll`, { message: { body: { contentType: 'text', content: 'to all' } } })).body
    expect(draft).toMatchObject({ isDraft: true, body: { content: 'to all' }, ccRecipients: [{ emailAddress: { address: 'admin@acme.test' } }, { emailAddress: { address: 'billing@northwind.test' } }] })
    expect((await get(`/me/messages/${draft.id}?$select=internetMessageHeaders`)).body.internetMessageHeaders.find((h: any) => h.name === 'In-Reply-To').value).toBe(message_id)
    expect(await refusal(post(`/me/messages/${id}/reply`, { comment: 'a', message: { body: { content: 'b' } } }))).toEqual([400, 'ErrorInvalidRequest'])
    expect((await post(`/me/messages/${id}/forward`, { comment: 'see', toRecipients: to('viewer@acme.test') })).status).toBe(202)
    expect(box('victor').inbox[0].subject).toBe('FW: Refund?')
    const back = await mail({ from: 'otto', text: 'thanks', answers: answer.message_id })
    expect(back.conversation).toBe(conversation)
  })

  it('sends for a shared mailbox only with both rights, and shows who really sent it', async () => {
    const message = { subject: 'for all', body: { content: 'x' }, toRecipients: to('admin@acme.test'), from: { emailAddress: { address: 'invoices@fabrikam.test' } } }
    expect(await refusal(post('/me/sendMail', { message }))).toEqual([403, 'ErrorSendAsDenied'])
    const shared = await asPerson('mia', 'Mail.Send', 'Mail.Send.Shared')
    expect((await post('/me/sendMail', { message }, {}, shared)).status).toBe(202)
    expect(box().sentitems).toMatchObject([{ from: 'invoices@fabrikam.test', sender: 'member@acme.test' }])
    expect((await post('/users/invoices@fabrikam.test/sendMail', { message }, {}, shared)).status).toBe(202)
    expect(box('invoices@fabrikam.test').sentitems).toHaveLength(1)
    expect(await refusal(post('/me/sendMail', { message: { ...message, from: { emailAddress: { address: 'admin@acme.test' } } } }, {}, shared))).toEqual([403, 'ErrorSendAsDenied'])
    const all = await asApp('Mail.Send')
    expect((await post('/users/member@acme.test/sendMail', { message: { ...message, from: undefined }, saveToSentItems: false }, {}, all)).status).toBe(202)
    expect(box().sentitems).toHaveLength(1)
    expect(box('adam').inbox.at(-1)).toMatchObject({ from: 'member@acme.test', sender: 'member@acme.test' })
  })

  it('is refused without a recipient, with a wrong one, with too many, with a header of the net, and an unknown field', async () => {
    const send = (message: Record<string, unknown>) => refusal(post('/me/sendMail', { message: { subject: 'x', toRecipients: to('admin@acme.test'), ...message } }))
    expect(await send({ toRecipients: [] })).toEqual([400, 'ErrorInvalidRecipients'])
    expect(await send({ toRecipients: to('Adam') })).toEqual([400, 'ErrorInvalidRecipients'])
    expect(await send({ toRecipients: to(...Array.from({ length: 501 }, (_x, i) => `p${i}@northwind.test`)) })).toEqual([400, 'ErrorExceededMessageLimit'])
    expect(await send({ internetMessageHeaders: [{ name: 'Received', value: 'x' }] })).toEqual([400, 'InvalidInternetMessageHeader'])
    expect(await send({ internetMessageHeaders: Array.from({ length: 6 }, (_x, i) => ({ name: `x-${i}`, value: 'x' })) })).toEqual([400, 'InvalidInternetMessageHeaderCollection'])
    expect(await send({ singleValueExtendedProperties: [{ id: 'Color', value: 'x' }] })).toEqual([400, 'ErrorInvalidProperty'])
    expect(await send({ to: 'admin@acme.test' })).toEqual([400, 'RequestBodyRead'])
    expect(await send({ body: 'text' })).toEqual([400, 'RequestBodyRead'])
    expect(await send({ importance: 'huge' })).toEqual([400, 'RequestBodyRead'])
    expect(await refusal(post('/me/sendMail', {}))).toEqual([400, 'ErrorInvalidRequest'])
    expect(await refusal(ask(`${apps.at('graph.microsoft.com')}/v1.0/me/sendMail`, 'POST', 'TUlNRQ==', { ...bearer(mia), 'content-type': 'text/plain' }))).toEqual([501, 'NotImplemented'])
    expect(await refusal(post('/me/sendMail', { message: { toRecipients: to('admin@acme.test') } }, {}, await asPerson('mia', 'Mail.ReadWrite')))).toEqual([403, 'ErrorAccessDenied'])
    expect(box('adam')).toEqual({})
  })

  it('comes back when nobody of the company has that address, and when the mailbox there is full', async () => {
    await apps.do('microsoft', 'mailbox', { mailbox: 'adam', full: true })
    await post('/me/sendMail', { message: { subject: 'hi', toRecipients: to('nobody@fabrikam.test', 'admin@acme.test') } })
    expect(box().inbox.map((m: any) => [m.subject, m.from, m.headers[0].value])).toEqual([['Undeliverable: hi', 'postmaster@fabrikam.test', 'nobody@fabrikam.test'], ['Undeliverable: hi', 'postmaster@fabrikam.test', 'admin@acme.test']])
    await apps.do('microsoft', 'mailbox', { mailbox: 'mia', full: true })
    expect(await refusal(post('/me/sendMail', { message: { subject: 'hi', toRecipients: to('viewer@acme.test') } }))).toEqual([507, 'ErrorQuotaExceeded'])
    expect(await refusal(post('/me/messages', { subject: 'hi' }))).toEqual([507, 'ErrorQuotaExceeded'])
    expect(box('victor')).toEqual({})
  })

  it('takes a large file in parts, and refuses it in one piece', async () => {
    const { id } = (await post('/me/messages', { subject: 'large', toRecipients: to('admin@acme.test') })).body
    const bytes = Buffer.alloc(9 * 1024 * 1024 + 5, 'abcdefg')
    expect(await refusal(post(`/me/messages/${id}/attachments`, { '@odata.type': '#microsoft.graph.fileAttachment', name: 'a', contentBytes: bytes.subarray(0, 3 * 1024 * 1024).toString('base64') }))).toEqual([413, 'RequestEntityTooLarge'])
    const session = (size: number) => post(`/me/messages/${id}/attachments/createUploadSession`, { AttachmentItem: { attachmentType: 'file', name: 'film.mp4', size } })
    expect(await refusal(session(100))).toEqual([400, 'ErrorAttachmentSizeShouldNotBeLessThanMinimumSize'])
    expect(await refusal(session(151 * 1024 * 1024))).toEqual([413, 'ErrorAttachmentSizeLimitExceeded'])
    const { status, body } = await session(bytes.length)
    expect([status, body.nextExpectedRanges]).toEqual([201, ['0-']])
    const PART = 4 * 1024 * 1024
    const put = (from: number, until: number, headers = {}) => ask(body.uploadUrl, 'PUT', bytes.subarray(from, until), { 'content-range': `bytes ${from}-${until - 1}/${bytes.length}`, ...headers })
    expect((await put(0, PART + 1)).status).toBe(413)
    expect((await put(0, PART, bearer(mia))).status).toBe(401)
    expect(await put(0, PART)).toMatchObject({ status: 200, body: { nextExpectedRanges: [String(PART)] } })
    expect((await put(0, PART)).status).toBe(416)
    expect((await put(PART, 2 * PART)).status).toBe(200)
    const last = await put(2 * PART, bytes.length)
    expect([last.status, last.text]).toEqual([201, ''])
    const attachment = /Attachments\('([^']+)'\)$/.exec(last.headers.get('location')!)![1]
    expect(Buffer.compare((await get(`/me/messages/${id}/attachments/${attachment}/$value`)).bytes, bytes)).toBe(0)
    // Four of them are more than 35 MB
    for (let i = 0; i < 3; i++) {
      const url = (await session(bytes.length)).body.uploadUrl
      for (let from = 0; from < bytes.length; from += PART) await ask(url, 'PUT', bytes.subarray(from, from + PART), { 'content-range': `bytes ${from}-${Math.min(from + PART, bytes.length) - 1}/${bytes.length}` })
    }
    expect(await refusal(post(`/me/messages/${id}/send`))).toEqual([413, 'ErrorMessageSizeExceeded'])
  })

  it('moves, marks and deletes; a sent mail is not written again', async () => {
    const { id, immutable_id } = await mail({ subject: 'x' })
    expect((await call(mia, 'PATCH', `/me/messages/${id}`, { isRead: true, categories: ['Done'], flag: { flagStatus: 'complete' } })).body).toMatchObject({ isRead: true, categories: ['Done'], flag: { flagStatus: 'complete' } })
    expect(await refusal(call(mia, 'PATCH', `/me/messages/${id}`, { subject: 'y' }))).toEqual([400, 'ErrorInvalidPropertySet'])
    expect(await refusal(post(`/me/messages/${id}/send`))).toEqual([400, 'ErrorInvalidOperation'])
    expect(await refusal(post(`/me/messages/${id}/move`, { destinationId: 'nowhere' }))).toEqual([404, 'ErrorItemNotFound'])
    const folder = (await post('/me/mailFolders', { displayName: 'Refunds' })).body
    expect(await refusal(post('/me/mailFolders', { displayName: 'refunds' }))).toEqual([409, 'ErrorFolderExists'])
    const moved = await post(`/me/messages/${id}/move`, { destinationId: folder.id })
    expect(moved.status).toBe(201)
    expect(moved.body.id).not.toBe(id)
    expect(await refusal(get(`/me/messages/${id}`))).toEqual([404, 'ErrorItemNotFound'])
    expect((await get(`/me/messages/${immutable_id}`)).body.parentFolderId).toBe(folder.id)
    expect((await get(`/me/mailFolders('${folder.id}')`)).body).toMatchObject({ displayName: 'Refunds', totalItemCount: 1, unreadItemCount: 0 })
    expect((await call(mia, 'DELETE', `/me/messages/${moved.body.id}`)).status).toBe(204)
    expect(box().deleteditems).toHaveLength(1)
    await call(mia, 'DELETE', `/me/messages/${immutable_id}`)
    expect(box()).toEqual({})
  })
})

describe('"tell me what is new"', () => {
  const soon = (minutes = 60) => new Date(Date.now() + minutes * 60_000).toISOString()
  const subscribe = (more: Record<string, unknown> = {}, access = mia, headers = {}) => post('/subscriptions', { changeType: 'created', notificationUrl: `${app.url}/news`, resource: "/me/mailFolders('inbox')/messages", expirationDateTime: soon(), clientState: 'only-we-know', ...more }, headers, access)
  /** As a program has to answer: the token back as text, and 202 for news. */
  const polite = () => {
    app.answers = (seen) => {
      const token = new URL(`http://x${seen.path}`).searchParams.get('validationToken')
      return token === null ? new Response(null, { status: 202 }) : new Response(token, { headers: { 'content-type': 'text/plain' } })
    }
  }
  const news = () => app.seen.filter(s => s.body?.value).map(s => s.body.value[0])

  it('asks the address first, then brings a mail that came, with the secret of the app', async () => {
    polite()
    const made = await subscribe()
    expect(made).toMatchObject({ status: 201, body: { resource: "/me/mailFolders('inbox')/messages", clientState: 'only-we-know' } })
    const { id } = await mail({ subject: 'new' })
    await apps.settle()
    expect(news()).toMatchObject([{ subscriptionId: made.body.id, clientState: 'only-we-know', changeType: 'created', tenantId: expect.any(String), resourceData: { '@odata.type': '#Microsoft.Graph.Message', id } }])
    expect((await get(`/${news()[0].resource}`)).body.subject).toBe('new')
    expect((await get(`/me/messages/${news()[0].resourceData.id}`)).body.subject).toBe('new')
    // Not for a mail that lies elsewhere
    await post('/me/messages', { subject: 'draft' })
    await apps.settle()
    expect(news()).toHaveLength(1)
    expect((await get('/subscriptions')).body.value).toHaveLength(1)
    expect((await get(`/subscriptions/${made.body.id}`)).body.clientState).toBeNull()
    expect((await call(mia, 'DELETE', `/subscriptions/${made.body.id}`)).status).toBe(204)
    await mail({ subject: 'later' })
    await apps.settle()
    expect(news()).toHaveLength(1)
  })

  it('is not made when the address gives the token back wrong, too late to be true, or not at all', async () => {
    expect(await refusal(subscribe())).toEqual([400, 'ValidationError'])
    app.answers = () => Response.json({ token: 'x' })
    expect(await refusal(subscribe())).toEqual([400, 'ValidationError'])
    app.answers = seen => new Response(seen.path.split('validationToken=')[1] ?? '', { headers: { 'content-type': 'text/plain' } })
    expect(await refusal(subscribe())).toEqual([400, 'ValidationError'])
    polite()
    expect(await refusal(subscribe({ notificationUrl: 'http://127.0.0.1:1/' }))).toEqual([400, 'ValidationError'])
    expect(await refusal(subscribe({ notificationUrl: 'https://app.example.com/' }))).toEqual([400, 'ValidationError'])
    expect((await get('/subscriptions')).body.value).toEqual([])
  })

  it('is refused when it lasts too long, twice, for a strange thing, and for the mailbox of somebody else', async () => {
    polite()
    expect(await refusal(subscribe({ expirationDateTime: soon(10_081) }))).toEqual([400, 'ValidationError'])
    expect(await refusal(subscribe({ expirationDateTime: 'soon' }))).toEqual([400, 'ValidationError'])
    expect(await refusal(subscribe({ changeType: 'seen' }))).toEqual([400, 'ValidationError'])
    expect(await refusal(subscribe({ clientState: 'x'.repeat(129) }))).toEqual([400, 'ValidationError'])
    expect(await refusal(subscribe({ resource: '/me/dreams' }))).toEqual([400, 'ValidationError'])
    expect(await refusal(subscribe({ resource: "/me/mailFolders('nowhere')/messages" }))).toEqual([404, 'ResourceNotFound'])
    expect((await subscribe()).status).toBe(201)
    expect(await refusal(subscribe())).toEqual([409, 'Conflict'])
    const shared = await asPerson('mia', 'Mail.Read', 'Mail.Read.Shared')
    expect(await refusal(subscribe({ resource: 'users/invoices@fabrikam.test/messages' }, shared))).toEqual([403, 'ExtensionError'])
    const all = await asApp('Mail.Read')
    expect((await subscribe({ resource: 'users/invoices@fabrikam.test/messages' }, all)).status).toBe(201)
    await mail({ to: 'invoices@fabrikam.test', subject: 'x' })
    await apps.settle()
    expect(news()).toHaveLength(1)
    expect((await get(`/subscriptions/${(await get('/subscriptions', {}, all)).body.value[0].id}`)).status).toBe(404)
  })

  it('with a filter, a mail that is read counts as gone, and one that is marked unread as new', async () => {
    polite()
    await subscribe({ resource: '/me/messages?$filter=isRead eq false', changeType: 'created,updated,deleted' }, mia, { prefer: 'IdType="ImmutableId"' })
    const { id, immutable_id } = await mail({ subject: 'x' })
    await apps.do('microsoft', 'mark', { mailbox: 'mia', id, read: true })
    await apps.do('microsoft', 'mark', { mailbox: 'mia', id, read: false })
    await call(mia, 'PATCH', `/me/messages/${id}`, { importance: 'high' })
    await apps.settle()
    expect(news().map(n => n.changeType)).toEqual(['created', 'deleted', 'created', 'updated'])
    expect(new Set(news().map(n => n.resourceData.id))).toEqual(new Set([immutable_id]))
  })

  it('comes again when the app is away, comes twice, and comes with a wrong secret when somebody else sends it', async () => {
    polite()
    await subscribe()
    const answers = app.answers
    app.answers = () => new Response(null, { status: 503 })
    await mail({ subject: 'x' })
    await apps.settle()
    expect(news()).toHaveLength(1)
    app.answers = answers
    await apps.forward(10_000)
    expect(news()).toHaveLength(2)
    expect(news()[1]).toEqual(news()[0])
    await apps.forward(4 * 3_600_000)
    expect(news()).toHaveLength(2)
    apps.reset()
    app.seen.length = 0
    mia = await asPerson('mia', 'Mail.Read')
    await subscribe()
    apps.fault({ fault: 'sent_twice', service: 'microsoft' })
    await mail({ subject: 'y' })
    await apps.settle()
    expect(news()).toHaveLength(2)
    apps.fault({ fault: 'wrong_signature', service: 'microsoft', path: 'message/created' })
    await mail({ subject: 'z' })
    await apps.settle()
    expect(news().at(-1).clientState).toBe('somebody-else')
  })

  it('ends by itself, is made longer, and says when it needs a yes, when something was missed and when it is gone', async () => {
    polite()
    const { id, expirationDateTime } = (await subscribe({ expirationDateTime: soon(1), lifecycleNotificationUrl: `${app.url}/life` })).body
    // "Any value under 45 minutes … is automatically set to 45 minutes"
    expect(Date.parse(expirationDateTime) - Date.now()).toBeGreaterThan(44 * 60_000)
    await apps.do('microsoft', 'miss')
    await mail({ subject: 'lost' })
    await apps.settle()
    expect(news()).toMatchObject([{ lifecycleEvent: 'missed', subscriptionId: id, clientState: 'only-we-know' }])
    await apps.do('microsoft', 'lifecycle', { event: 'reauthorizationRequired' })
    await mail({ subject: 'waits' })
    await apps.settle()
    expect(news().map(n => n.lifecycleEvent)).toEqual(['missed', 'reauthorizationRequired'])
    expect((await post(`/subscriptions/${id}/reauthorize`)).status).toBe(202)
    await apps.settle()
    expect(news().at(-1)).toMatchObject({ changeType: 'created' })
    await call(mia, 'PATCH', `/subscriptions/${id}`, { expirationDateTime: soon(120) })
    await apps.forward(100 * 60_000)
    mia = await asPerson('mia', 'Mail.Read')
    expect((await get('/subscriptions')).body.value).toHaveLength(1)
    await apps.forward(30 * 60_000)
    expect((await get('/subscriptions')).body.value).toHaveLength(0)
    await mail({ subject: 'nobody hears' })
    await apps.settle()
    expect(news()).toHaveLength(3)
    await subscribe({ expirationDateTime: new Date(Date.now() + 240 * 60_000).toISOString(), lifecycleNotificationUrl: `${app.url}/life` })
    await apps.do('microsoft', 'lifecycle', { event: 'subscriptionRemoved' })
    await apps.settle()
    expect(news().at(-1).lifecycleEvent).toBe('subscriptionRemoved')
    expect((await get('/subscriptions')).body.value).toHaveLength(0)
  })
})

describe('limits and faults', () => {
  it('10,000 calls in ten minutes for one mailbox, and then a time to wait', async () => {
    const calm = await startFakeApps({ port: 0, now: () => new Date('2026-12-28T10:00:00Z') })
    try {
      const all = graphOf(() => calm)
      const access = await all.asApp('Mail.Read')
      const batch = { requests: Array.from({ length: 20 }, (_x, i) => ({ id: String(i), method: 'GET', url: '/users/member@acme.test/messages?$top=1' })) }
      for (let done = 0; done < 25; done++) await Promise.all(Array.from({ length: 20 }, () => all.call(access, 'POST', '/$batch', batch)))
      const refused = await all.call(access, 'GET', '/users/member@acme.test/messages')
      expect([refused.status, refused.body.error.code, refused.headers.get('retry-after')]).toEqual([429, 'TooManyRequests', '1'])
      expect((await all.call(access, 'GET', '/users/admin@acme.test/messages')).status).toBe(200)
      await calm.forward(1000)
      expect((await all.call(access, 'GET', '/users/member@acme.test/messages')).status).toBe(200)
    } finally {
      await calm.stop()
    }
  })

  it('429 with Retry-After: 120, 500, small pages and a token that ends', async () => {
    await mail({ subject: 'a' })
    await mail({ subject: 'b' })
    apps.fault({ fault: 'limit_429', service: 'microsoft', retry_after: 120 })
    const wait = await get('/me/messages')
    expect([wait.status, wait.headers.get('retry-after')]).toEqual([429, '120'])
    apps.fault({ fault: 'small_pages', service: 'microsoft' })
    const small = await get('/me/messages?$top=50')
    expect(small.body.value).toHaveLength(1)
    expect((await get(small.body['@odata.nextLink'])).body.value).toHaveLength(1)
    apps.fault({ fault: 'token_ended', service: 'microsoft' })
    expect(await refusal(get('/me/messages'))).toEqual([401, 'InvalidAuthenticationToken'])
    expect(await refusal(get('/me/messages'))).toEqual([401, 'InvalidAuthenticationToken'])
  })
})

describe('what is wrong in a call', () => {
  it('is named for a filter and for an order', async () => {
    await mail({ subject: 'One' })
    const row = (what: string, query: Record<string, string>, says: string): Wrong => [what, () => get(`/me/messages?${new URLSearchParams(query)}`), 400, says]
    const filter = (what: string, text: string, says = 'Invalid filter clause') => row(what, { $filter: text }, says)
    expect((await get(`/me/messages?${new URLSearchParams({ $filter: "categories/any(x:x eq 'y') or (contains(subject,'n') eq true and not (isRead eq true))" })}`)).body.value).toHaveLength(1)
    expect(await notRefused([
      filter('a sign that is not there', "subject ~ 'x'", 'Syntax error at position'),
      filter('a word where a value stands', 'isRead eq perhaps'),
      filter('a bracket that stays open', '(isRead eq true true'),
      filter('nothing to compare with', 'isRead eq'),
      filter('a value first', "'x' eq 'y'"),
      filter('a value in place of a field', "contains('x','y')"),
      filter('a number in a text', 'contains(subject,7)'),
      filter('contains that is false', "contains(subject,'x') eq false"),
      filter('any with a value', "categories/any('x':x eq 'y')"),
      filter('a value in place of an operator', "subject 'eq' 'x'"),
      filter('more than one', 'isRead eq true true'),
      row('an order that is none', { $orderby: 'subject sideways' }, 'is not valid'),
      row('a page of a word', { $top: 'many' }, "Invalid value 'many' for $top"),
      row('a search that leaves some out', { $search: '"One"', $skip: '1' }, "'$skip' is not supported with '$search'"),
    ])).toEqual([])
  })

  it('is named for a mail, a folder and a file', async () => {
    const id = (await mail({ subject: 'One' })).id
    const other = await post('/me/messages', { subject: 'Draft' })
    const row = (what: string, fields: Record<string, unknown>, says: string, status = 400): Wrong => [what, () => post('/me/messages', { subject: 'x', ...fields }), status, says]
    const file = (what: string, fields: unknown, says: string, status = 400) => row(what, { attachments: [fields] }, says, status)
    const on = (what: string, method: string, path: string, body: unknown, says: string, status = 400): Wrong => [what, () => call(mia, method, path, body), status, says]
    const one = { '@odata.type': '#microsoft.graph.fileAttachment', name: 'a.txt', contentBytes: 'eA==' }
    expect(await notRefused([
      row('people that are a text', { toRecipients: 'otto@northwind.test' }, 'is a list of recipients'),
      row('a person who is a text', { ccRecipients: ['otto@northwind.test'] }, "An entry of 'ccRecipients'"),
      row('headers that are a record', { internetMessageHeaders: { 'x-run': '1' } }, "'internetMessageHeaders' is a list"),
      row('files that are a text', { attachments: 'a.txt' }, "'attachments' is a list"),
      file('a file without a name', { ...one, name: '' }, 'An attachment has'),
      file('a mail as a file', { ...one, '@odata.type': '#microsoft.graph.itemAttachment' }, 'takes a file only'),
      file('a file that is no base64', { ...one, contentBytes: '<x>' }, 'is the file in base64'),
      file('a file of 3 MB', { ...one, contentBytes: Buffer.alloc(3 * 1024 * 1024).toString('base64') }, 'RequestEntityTooLarge', 413),
      on('a folder whose id is none', 'GET', '/me/mailFolders/invoices/messages', undefined, 'Id is malformed'),
      on('a file that is not there', 'GET', `/me/messages/${id}/attachments/AAMkNothing`, undefined, 'ErrorItemNotFound', 404),
      on('a folder without a name', 'POST', '/me/mailFolders', {}, "'displayName' is required"),
      on('headers later', 'PATCH', `/me/messages/${other.body.id}`, { internetMessageHeaders: [{ name: 'x-run', value: '1' }] }, 'can only be set when a message is created'),
      on('files with a change', 'PATCH', `/me/messages/${other.body.id}`, { attachments: [one] }, 'Attachments have an address of their own'),
      on('to move nowhere', 'POST', `/me/messages/${id}/move`, {}, "'destinationId' is required"),
      on('to upload without a size', 'POST', `/me/messages/${other.body.id}/attachments/createUploadSession`, { AttachmentItem: { attachmentType: 'file', name: 'a.bin' } }, "'AttachmentItem' is"),
    ])).toEqual([])
    const sender = await asApp('Mail.Send')
    const basic = await asApp('Mail.ReadBasic.All')
    expect(await notRefused([
      ['an app that sends as somebody else', () => post('/users/member@acme.test/sendMail', { message: { subject: 'x', toRecipients: to('otto@northwind.test'), from: to('editor@acme.test')[0] } }, {}, sender), 403, 'ErrorSendAsDenied'],
      ['an app that may not see the text', () => get('/users/member@acme.test/messages?$select=body', {}, basic), 403, 'ErrorAccessDenied'],
    ])).toEqual([])
  })

  it('is named for a subscription', async () => {
    app.answers = seen => new Response(new URL(`http://x${seen.path}`).searchParams.get('validationToken'), { headers: { 'content-type': 'text/plain' } })
    const all = await asApp('Mail.Read')
    const usual = { changeType: 'created', notificationUrl: `${app.url}/news`, resource: '/me/messages', expirationDateTime: new Date(Date.now() + 3_600_000).toISOString() }
    const row = (what: string, fields: Record<string, unknown>, says: string, status = 400, access = mia): Wrong => [what, () => post('/subscriptions', { ...usual, ...fields }, {}, access), status, says]
    expect(await notRefused([
      row('without what', { resource: undefined }, 'changeType and resource are required'),
      row('with the content', { includeResourceData: true }, 'leave includeResourceData out'),
      row('me, by an app', {}, '/me request is only valid', 400, all),
      row('the mailbox of nobody', { resource: '/users/nobody@acme.test/messages' }, 'The mailbox was not found', 404, all),
    ])).toEqual([])
    apps.limits(false)
    for (let i = 0; i < 1000; i += 100) await Promise.all(Array.from({ length: 100 }, (_, n) => post('/subscriptions', { ...usual, resource: `/me/messages?$filter=contains(subject,'${i + n}')` })))
    expect(await notRefused([row('one more than 1,000', {}, 'has 1,000 subscriptions already', 403)])).toEqual([])
  })
})
