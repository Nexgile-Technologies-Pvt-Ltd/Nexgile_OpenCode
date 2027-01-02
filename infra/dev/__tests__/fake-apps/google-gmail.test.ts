/** Gmail and Pub/Sub of the made-up Google Workspace (BAS-3, #1982). The documents are named in `infra/dev/fake-apps/google/{gmail,pubsub}.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { DEV_GOOGLE, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { readMail } from '../../fake-apps/google/mime.ts'
import { readJwt } from '../../fake-apps/oauth.ts'
import { googleOf, refusal } from './google-help.ts'
import { ask, LONG_TEXT, notRefused, startApp, type TestApp, type Wrong } from './help.ts'

let apps: FakeApps
let app: TestApp
let ahead = 0
beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => new Date(Date.now() + ahead) })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
const { asPerson, asService, call } = googleOf(() => apps)
let mia = ''
beforeEach(async () => {
  ahead = 0
  apps.reset()
  app.seen.length = 0
  app.answers = null
  mia = await asPerson('mia', 'gmail.modify')
})
const BOX = 'gmail.googleapis.com/gmail/v1/users/me'
const get = (rest: string, access = mia) => call(access, 'GET', `${BOX}${rest}`)
const post = (rest: string, body?: unknown, access = mia, headers?: Record<string, string>) => call(access, 'POST', `${BOX}${rest}`, body, headers)
const arrives = (input: Record<string, unknown> = {}) => apps.do('google', 'mail', { to: 'mia', from: 'otto', ...input })
const raw = (lines: readonly string[], text = 'Hello') => Buffer.from(`${lines.join('\r\n')}\r\n\r\n${text}`).toString('base64url')
const letter = (to: string, subject: string, more: readonly string[] = [], text?: string) => raw([`To: ${to}`, `Subject: ${subject}`, ...more], text)
const ids = async (q: string, more = '') => ((await get(`/messages?q=${encodeURIComponent(q)}${more}`)).body.messages ?? []).map((m: any) => m.id)
const state = () => apps.state('google')
const boxes = async () => state().mailboxes
const headerIn = (message: any, name: string) => message.payload.headers.find((h: any) => h.name === name)?.value

describe('reading', () => {
  it('gives a list of ids, the newest first, and each mail whole, in short, or as it came', async () => {
    expect((await get('/messages')).body).toEqual({ resultSizeEstimate: 0 })
    const first = await arrives({ subject: 'Rechnung für März 🧾', text: 'Grüße <b>', html: '<p>Grüße &lt;b&gt;</p>', files: [{ name: 'Rechnung März.pdf', text: '%PDF-1.7' }] })
    const second = await arrives({ subject: 'Second' })
    expect((await get('/messages')).body).toEqual({ messages: [{ id: second.id, threadId: second.threadId }, { id: first.id, threadId: first.threadId }], resultSizeEstimate: 2 })
    const { body } = await get(`/messages/${first.id}`)
    expect(body).toMatchObject({ id: first.id, labelIds: ['UNREAD', 'IMPORTANT', 'CATEGORY_PERSONAL', 'INBOX'], snippet: 'Grüße &lt;b&gt;', payload: { partId: '', mimeType: 'multipart/mixed', filename: '', body: { size: 0 } } })
    expect(headerIn(body, 'Subject')).toBe('Rechnung für März 🧾')
    expect(headerIn(body, 'From')).toBe('"Otto Outside" <otto@northwind.test>')
    const [texts, file] = body.payload.parts
    expect(texts.parts.map((p: any) => [p.partId, p.mimeType, Buffer.from(p.body.data, 'base64url').toString()])).toEqual([['0.0', 'text/plain', 'Grüße <b>'], ['0.1', 'text/html', '<p>Grüße &lt;b&gt;</p>']])
    // A file is not in the mail: it is asked for by its id
    expect(file).toMatchObject({ partId: '1', filename: 'Rechnung März.pdf', body: { size: 8 } })
    expect(file.body.data).toBeUndefined()
    expect(Buffer.from((await get(`/messages/${first.id}/attachments/${file.body.attachmentId}`)).body.data, 'base64url').toString()).toBe('%PDF-1.7')
    expect(await refusal(get(`/messages/${second.id}/attachments/${file.body.attachmentId}`))).toEqual([400, 'invalidArgument'])
    const about = (await get(`/messages/${first.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=from`)).body
    expect(about.payload.headers.map((h: any) => h.name)).toEqual(['From', 'Subject'])
    expect(about.payload.parts).toBeUndefined()
    expect((await get(`/messages/${first.id}?format=minimal`)).body.payload).toBeUndefined()
    const whole = readMail(Buffer.from((await get(`/messages/${first.id}?format=raw`)).body.raw, 'base64url'))
    expect(whole.parts[1]!.filename).toBe('Rechnung März.pdf')
    expect(await refusal(get(`/messages/${first.id}?format=everything`))).toEqual([400, 'invalidArgument'])
    expect(await refusal(get('/messages/19ffffffffffffff'))).toEqual([404, 'notFound'])
    expect(await refusal(get('/messages/not-an-id'))).toEqual([400, 'invalidArgument'])
  })

  it('comes in pages, and with nothing but the fields that were asked for', async () => {
    for (let i = 0; i < 5; i++) await arrives({ subject: `Mail ${i}` })
    const seen: string[] = []
    let next = ''
    do {
      const { body } = await get(`/messages?maxResults=2${next ? `&pageToken=${next}` : ''}`)
      seen.push(...body.messages.map((m: any) => m.id))
      next = body.nextPageToken
    } while (next)
    expect(new Set(seen).size).toBe(5)
    expect(await refusal(get('/messages?pageToken=made-up'))).toEqual([400, 'invalidArgument'])
    expect(await refusal(get('/messages?maxResults=many'))).toEqual([400, 'invalidArgument'])
    expect((await get('/messages?maxResults=1&fields=messages/id,nextPageToken')).body).toEqual({ messages: [{ id: seen[0] }], nextPageToken: expect.any(String) })
    const { headers } = (await get(`/messages/${seen[0]}?fields=id,payload(headers(name),body/size)`)).body.payload
    expect(headers).toContainEqual({ name: 'From' })
    expect(new Set(headers.flatMap(Object.keys))).toEqual(new Set(['name']))
    expect(await refusal(get('/messages?fields=messages(id'))).toEqual([400, 'invalidParameter'])
    apps.fault({ fault: 'small_pages', service: 'google', size: 1 })
    expect((await get('/messages?maxResults=5')).body.messages).toHaveLength(1)
  })

  it('searches with the operators of Gmail', async () => {
    const invoice = (await arrives({ subject: 'Invoice 4711', text: 'Please pay the open amount', files: [{ name: 'invoice-4711.pdf', text: 'x' }] })).id
    const dinner = (await arrives({ from: 'eddie', subject: 'Dinner tonight', text: 'and a movie', cc: 'nora@acme.test' })).id
    const spam = (await arrives({ subject: 'Invoices for all', spam: true })).id
    ahead = 3 * 86_400_000
    mia = await asPerson('mia', 'gmail.modify')
    const news = (await arrives({ from: 'grace', subject: 'News', text: 'Your invoice is paid' })).id
    await post(`/messages/${dinner}/modify`, { addLabelIds: ['STARRED'], removeLabelIds: ['UNREAD'] })
    expect(await ids('invoice')).toEqual([news, invoice])
    expect(await ids('subject:invoice')).toEqual([invoice])
    expect(await ids('invoic')).toEqual([])
    expect(await ids('from:otto@northwind.test')).toEqual([invoice])
    expect(await ids('from:eddie OR from:grace')).toEqual([news, dinner])
    expect(await ids('{from:eddie from:grace} -movie')).toEqual([news])
    expect(await ids('has:attachment filename:pdf')).toEqual([invoice])
    expect(await ids('"open amount" to:me')).toEqual([invoice])
    expect(await ids('subject:(dinner tonight)')).toEqual([dinner])
    expect(await ids('is:starred is:read cc:nora@acme.test')).toEqual([dinner])
    expect(await ids('in:spam')).toEqual([spam])
    expect(await ids('in:anywhere invoices')).toEqual([spam])
    expect(await ids('invoices', '&includeSpamTrash=true')).toEqual([spam])
    expect(await ids('newer_than:1d')).toEqual([news])
    expect(await ids(`before:${Math.floor((Date.now() + 86_400_000) / 1000)} -is:starred`)).toEqual([invoice])
    expect(await ids(`rfc822msgid:${headerIn((await get(`/messages/${dinner}`)).body, 'Message-ID')}`)).toEqual([dinner])
    expect(await ids('', '&labelIds=INBOX&labelIds=STARRED')).toEqual([dinner])
    expect(await refusal(get('/messages?labelIds=Label_x'))).toEqual([400, 'invalidArgument'])
    expect(await ids('larger:1M')).toEqual([])
  })

  it('reads mails that were written badly', async () => {
    const put = async (text: string) => (await get(`/messages/${(await apps.do('google', 'raw_mail', { to: 'mia', base64: Buffer.from(text, 'latin1').toString('base64') })).id}`)).body
    const old = await put('From: =?iso-8859-1?Q?M=FCller?= <m@northwind.test>\nSubject: =?utf-8?B?UsO8Y2s=?=\n =?utf-8?B?ZnJhZ2U=?=\nContent-Type: text/plain; charset=iso-8859-1\nContent-Transfer-Encoding: quoted-printable\n\nGr=FC=DFe und ein sehr=\n langer Satz')
    expect([headerIn(old, 'From'), headerIn(old, 'Subject')]).toEqual(['Müller <m@northwind.test>', 'Rückfrage'])
    expect(Buffer.from(old.payload.body.data, 'base64url').toString('latin1')).toBe('Grüße und ein sehr langer Satz')
    const bare = await put('no header at all')
    expect(bare.payload).toMatchObject({ mimeType: 'text/plain', headers: [], body: { size: 0 } })
    const files = await put('Subject: x\r\nContent-Type: multipart/mixed; boundary="a b"\r\n\r\n--a b\r\nContent-Type: application/pdf; name*0*=utf-8\'\'R%C3%A4; name*1*=tsel.pdf\r\n\r\nx\r\n--a b\r\nContent-Type: message/rfc822\r\n\r\nSubject: inner\r\n\r\ny\r\n--a b--')
    expect(files.payload.parts.map((p: any) => [p.mimeType, p.filename, typeof p.body.attachmentId])).toEqual([['application/pdf', 'Rätsel.pdf', 'string'], ['message/rfc822', '', 'string']])
    for (const sealed of ['signed', 'encrypted'] as const) {
      const { id } = await arrives({ sealed, text: 'secret' })
      const parts = (await get(`/messages/${id}`)).body.payload
      expect(parts.mimeType).toBe(sealed === 'signed' ? 'multipart/signed' : 'application/pkcs7-mime')
      expect(JSON.stringify(parts)).toContain(sealed === 'signed' ? 'smime.p7s' : 'smime.p7m')
    }
  })

  it('keeps a long text and a large file as they are', async () => {
    const big = Buffer.alloc(6 * 1024 * 1024, 7)
    const { id } = await arrives({ text: LONG_TEXT, files: [{ name: 'big.bin', base64: big.toString('base64') }] })
    const { payload } = (await get(`/messages/${id}`)).body
    expect(Buffer.from(payload.parts[0].body.data, 'base64url').toString()).toBe(LONG_TEXT)
    expect(Buffer.from((await get(`/messages/${id}/attachments/${payload.parts[1].body.attachmentId}`)).body.data, 'base64url').equals(big)).toBe(true)
  })

  it('writes above each mail that comes in which mailbox it went into and for which address, as Google does, and a mail can be written to somebody else', async () => {
    const { id } = await arrives({ written_to: 'Eddie <editor@acme.test>', cc: 'member@acme.test' })
    const { body } = await get(`/messages/${id}?format=full`)
    expect(['To', 'Cc', 'Delivered-To'].map((name) => headerIn(body, name))).toEqual(['Eddie <editor@acme.test>', 'member@acme.test', 'member@acme.test'])
    expect(headerIn(body, 'Received')).toMatch(/ by mx\.google\.com with ESMTPS id [0-9a-f]{16} for <member@acme\.test> /)
    // one that somebody sends to a group: it came for the address of the group
    const sent = await post('/messages/send', { raw: letter('accounting@fabrikam.test', 'For all of you') })
    expect(sent.status).toBe(200)
    const eddie = await asPerson('eddie', 'gmail.modify')
    const [{ id: came }] = (await get('/messages?q=subject:"For all of you"', eddie)).body.messages
    expect(headerIn((await get(`/messages/${came}?format=full`, eddie)).body, 'Received')).toContain(' for <accounting@fabrikam.test> ')
  })
})

describe('writing', () => {
  it('sends to people inside and outside, with a hidden copy that nobody sees, in the name of the account', async () => {
    const sent = await post('/messages/send', { raw: letter('Eddie <editor@acme.test>, otto@northwind.test', '=?utf-8?B?R3LDvMOfZQ==?=', ['Cc: victor <viewer@acme.test>', 'Bcc: nora@acme.test', 'From: owner@acme.test', 'Message-ID: <mine@app>']) })
    expect(sent).toMatchObject({ status: 200, body: { labelIds: ['SENT'] } })
    const all = await boxes()
    const own = all.mia.messages.find((m: any) => m.id === sent.body.id)
    expect(own).toMatchObject({ from: 'Mia Member <member@acme.test>', bcc: 'nora@acme.test', subject: 'Grüße' })
    expect(all.eddie.messages).toHaveLength(1)
    expect(all.victor.messages).toHaveLength(1)
    expect(all.nora.messages[0]).toMatchObject({ bcc: '', labels: expect.arrayContaining(['INBOX', 'UNREAD']) })
    const whole = (await get(`/messages/${sent.body.id}`)).body
    // Gmail gives a mail its own id, so an app cannot find it again by one that it made up
    expect(headerIn(whole, 'Message-ID')).toEndWith('@mail.gmail.com>')
    expect(state().mail_to_outside).toMatchObject([{ from: 'member@acme.test', to: ['otto@northwind.test'], subject: 'Grüße', text: 'Hello' }])
  })

  it('answers in the conversation only with its id, the headers and the same subject', async () => {
    const question = await arrives({ subject: 'Order 12' })
    const answer = (more: readonly string[], subject = 'Re: Order 12', threadId = question.threadId) => post('/messages/send', { raw: letter('otto@northwind.test', subject, more), threadId })
    const headers = [`In-Reply-To: ${question.message_id}`, `References: ${question.message_id}`]
    expect((await answer(headers)).body.threadId).toBe(question.threadId)
    expect((await answer([])).body.threadId).not.toBe(question.threadId)
    expect((await answer(headers, 'Something else')).body.threadId).not.toBe(question.threadId)
    expect((await answer(headers, 'Re: Order 12', '')).body.threadId).not.toBe(question.threadId)
    expect(await refusal(answer(headers, 'Re: Order 12', '19ffffffffffffff'))).toEqual([404, 'notFound'])
    const thread = (await get(`/threads/${question.threadId}`)).body
    expect(thread.messages.map((m: any) => m.labelIds.includes('SENT'))).toEqual([false, true])
    // An answer that comes back is in the same conversation
    const back = await arrives({ answers: thread.messages[1].id })
    expect(back.threadId).toBe(question.threadId)
    expect((await get('/threads?q=order')).body.threads.map((t: any) => t.id)).toContain(question.threadId)
    expect((await post(`/threads/${question.threadId}/modify`, { removeLabelIds: ['UNREAD'] })).body.messages.some((m: any) => m.labelIds.includes('UNREAD'))).toBe(false)
    await post(`/threads/${question.threadId}/trash`)
    expect((await get('/threads?q=from:otto')).body.threads).toBeUndefined()
  })

  it('keeps a draft with one id, sends it once, and it is gone then', async () => {
    const made = (await post('/drafts', { message: { raw: letter('', 'Offer') } })).body
    expect(made.message.labelIds).toEqual(['DRAFT'])
    const changed = (await call(mia, 'PUT', `${BOX}/drafts/${made.id}`, { message: { raw: letter('otto@northwind.test', 'Offer 2') } })).body
    expect(changed.id).toBe(made.id)
    expect(changed.message.id).not.toBe(made.message.id)
    expect((await get('/drafts')).body.drafts).toEqual([{ id: made.id, message: { id: changed.message.id, threadId: changed.message.threadId } }])
    expect(headerIn((await get(`/drafts/${made.id}`)).body.message, 'Subject')).toBe('Offer 2')
    expect(await refusal(post(`/messages/${changed.message.id}/modify`, { addLabelIds: ['STARRED'] }))).toEqual([400, 'invalidArgument'])
    const sent = await post('/drafts/send', { id: made.id })
    expect(sent.body.labelIds).toEqual(['SENT'])
    // Whoever does not know whether it went out asks for the draft: it is gone, so it was sent
    expect(await refusal(post('/drafts/send', { id: made.id }))).toEqual([404, 'notFound'])
    expect(state().mail_to_outside).toHaveLength(1)
    const other = (await post('/drafts', { message: { raw: letter('otto@northwind.test', 'x') } })).body
    expect((await call(mia, 'DELETE', `${BOX}/drafts/${other.id}`)).status).toBe(204)
    expect(await refusal(get(`/drafts/${other.id}`))).toEqual([404, 'notFound'])
  })

  it('refuses a mail to nobody, a broken one, one that is too large, and more than a person may send', async () => {
    const send = (body: unknown) => refusal(post('/messages/send', body))
    expect((await post('/messages/send', { raw: letter('', 'x') })).body.error.message).toBe('Recipient address required')
    expect((await post('/messages/send', { raw: letter('Eddie', 'x') })).body.error.message).toBe('Invalid To header')
    expect(await send({})).toEqual([400, 'invalidArgument'])
    expect(await send({ raw: '%%%' })).toEqual([400, 'invalidArgument'])
    // A field that Gmail does not have, as somebody writes who guesses
    expect((await post('/messages/send', { to: 'otto@northwind.test' })).body.error).toMatchObject({ status: 'INVALID_ARGUMENT', message: 'Invalid JSON payload received. Unknown name "to": Cannot find field.' })
    expect((await post('/drafts', { message: { raw: letter('', 'x'), subject: 'x' } })).body.error.message).toContain('Unknown name "subject"')
    const upload = (bytes: Uint8Array) => call(mia, 'POST', 'gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media', bytes, { 'content-type': 'message/rfc822' })
    expect((await upload(Buffer.from('To: otto@northwind.test\r\nSubject: up\r\n\r\nx'))).body.labelIds).toEqual(['SENT'])
    expect((await upload(Buffer.alloc(35 * 1024 * 1024 + 1, 'a'))).status).toBe(413)
    await apps.do('google', 'sends_left', { person: 'mia', left: 1 })
    expect(await send({ raw: letter('otto@northwind.test, editor@acme.test', 'x') })).toEqual([429, 'userRateLimitExceeded'])
    expect((await post('/messages/send', { raw: letter('otto@northwind.test', 'x') })).status).toBe(200)
  })

  it('tells the sender when an address of the company is not there', async () => {
    const sent = (await post('/messages/send', { raw: letter('nobody@acme.test', 'Hello') })).body
    const back = (await boxes()).mia.messages.find((m: any) => m.from.includes('mailer-daemon'))
    expect(back).toMatchObject({ subject: 'Delivery Status Notification (Failure)', text: expect.stringContaining('nobody@acme.test') })
    expect(back.id).not.toBe(sent.id)
    // A group reaches everybody in it, the sender too
    await post('/messages/send', { raw: letter('accounting@fabrikam.test', 'All') })
    expect((await boxes()).eddie.messages.map((m: any) => m.subject)).toEqual(['All'])
    // To oneself: one mail in both places
    const own = (await post('/messages/send', { raw: letter('member@acme.test', 'Note') })).body
    expect((await get(`/messages/${own.id}?format=minimal`)).body.labelIds.sort()).toEqual(['INBOX', 'SENT', 'UNREAD'])
    expect(await ids('subject:note')).toEqual([own.id])
  })
})

describe('labels', () => {
  it('are made, put on mails, counted, renamed and deleted', async () => {
    const { id } = await arrives()
    const label = (await post('/labels', { name: 'Agents/Done' })).body
    expect(label).toMatchObject({ type: 'user', labelListVisibility: 'labelShow' })
    expect((await post(`/messages/${id}/modify`, { addLabelIds: [label.id], removeLabelIds: ['INBOX', 'UNREAD'] })).body.labelIds).toContain(label.id)
    expect(await ids('label:agents-done')).toEqual([id])
    expect((await get(`/labels/${label.id}`)).body).toMatchObject({ messagesTotal: 1, messagesUnread: 0, threadsTotal: 1 })
    expect((await get('/labels')).body.labels.map((l: any) => l.id)).toEqual(expect.arrayContaining(['INBOX', 'SENT', 'UNREAD', label.id]))
    expect((await call(mia, 'PATCH', `${BOX}/labels/${label.id}`, { name: 'Done' })).body.name).toBe('Done')
    expect(await refusal(post('/labels', { name: 'done' }))).toEqual([409, 'aborted'])
    expect(await refusal(post('/labels', { name: 'Inbox' }))).toEqual([400, 'invalidArgument'])
    expect(await refusal(call(mia, 'DELETE', `${BOX}/labels/INBOX`))).toEqual([400, 'invalidArgument'])
    expect((await call(mia, 'DELETE', `${BOX}/labels/${label.id}`)).status).toBe(204)
    expect((await get(`/messages/${id}?format=minimal`)).body.labelIds).not.toContain(label.id)
    expect(await refusal(get(`/labels/${label.id}`))).toEqual([404, 'notFound'])
  })

  it('refuses labels that are not there, that only Gmail sets, or that come and go in one call', async () => {
    const { id } = await arrives()
    const modify = (body: unknown) => refusal(post(`/messages/${id}/modify`, body))
    for (const body of [{ addLabelIds: ['Label_9'] }, { addLabelIds: ['SENT'] }, { addLabelIds: ['STARRED'], removeLabelIds: ['STARRED'] }, {}, { addLabelIds: Array(101).fill('STARRED') }]) expect(await modify(body)).toEqual([400, 'invalidArgument'])
    const more = await arrives()
    expect((await post('/messages/batchModify', { ids: [id, more.id, '19ffffffffffffff'], removeLabelIds: ['UNREAD'] })).status).toBe(204)
    expect(await ids('is:unread')).toEqual([])
    expect(await refusal(post('/messages/batchModify', { ids: Array(1001).fill(id), addLabelIds: ['STARRED'] }))).toEqual([400, 'invalidArgument'])
    expect((await post(`/messages/${id}/trash`)).body.labelIds).toContain('TRASH')
    expect(await ids('')).toEqual([more.id])
    expect((await post(`/messages/${id}/untrash`)).body.labelIds).not.toContain('TRASH')
    // Deleting for good needs the scope for everything
    expect(await refusal(call(mia, 'DELETE', `${BOX}/messages/${id}`))).toEqual([403, 'insufficientPermissions'])
    const whole = await asPerson('mia', 'https://mail.google.com/')
    expect((await call(whole, 'DELETE', `${BOX}/messages/${id}`)).status).toBe(204)
  })
})

describe('rights', () => {
  it('hold for each method: the scopes of its page and no others', async () => {
    const { id } = await arrives()
    const [send, readonly, about, self] = [await asPerson('mia', 'gmail.send'), await asPerson('mia', 'gmail.readonly'), await asPerson('mia', 'gmail.metadata'), await asPerson('mia', 'gmail.send.self')]
    expect(await refusal(get('/messages', send))).toEqual([403, 'insufficientPermissions'])
    expect((await get('/messages', send)).body.error).toMatchObject({ status: 'PERMISSION_DENIED', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] })
    expect(await refusal(post('/messages/send', { raw: letter('otto@northwind.test', 'x') }, readonly))).toEqual([403, 'insufficientPermissions'])
    expect(await refusal(post(`/messages/${id}/modify`, { addLabelIds: ['STARRED'] }, readonly))).toEqual([403, 'insufficientPermissions'])
    expect((await get(`/messages/${id}?format=metadata`, about)).status).toBe(200)
    expect(await refusal(get(`/messages/${id}`, about))).toEqual([403, 'forbidden'])
    expect(await refusal(get('/messages?q=invoice', about))).toEqual([403, 'forbidden'])
    expect(await refusal(post('/messages/send', { raw: letter('otto@northwind.test', 'x') }, self))).toEqual([403, 'forbidden'])
    expect((await post('/messages/send', { raw: letter('member@acme.test', 'x') }, self)).status).toBe(200)
    expect(await refusal(call(mia, 'GET', 'gmail.googleapis.com/gmail/v1/users/editor@acme.test/messages'))).toEqual([403, 'forbidden'])
    expect((await call(mia, 'GET', 'gmail.googleapis.com/gmail/v1/users/member@acme.test/profile')).body).toMatchObject({ emailAddress: 'member@acme.test' })
    expect(await refusal(ask(`${apps.at('gmail.googleapis.com')}/gmail/v1/users/me/profile`))).toEqual([401, 'required'])
    expect(await refusal(get('/profile', 'made-up'))).toEqual([401, 'authError'])
  })

  it('let the service account into the mailbox of the person that it names, and into none of its own', async () => {
    await arrives({ to: 'invoices@fabrikam.test' })
    const invoices = await asService('invoices@fabrikam.test', 'gmail.modify')
    expect((await get('/messages', invoices)).body.messages).toHaveLength(1)
    expect((await get('/settings/sendAs', invoices)).body.sendAs[0]).toMatchObject({ sendAsEmail: 'invoices@fabrikam.test', isPrimary: true })
    expect(await refusal(get('/messages', await asService(null, 'gmail.modify')))).toEqual([400, 'failedPrecondition'])
  })

  it('has a limit of units a minute for each person, and names no time to wait', async () => {
    const { id } = await arrives()
    // 60 units for a whole mail, 6,000 a minute: the 101st is one too many
    const answers = await Promise.all(Array.from({ length: 110 }, () => get(`/messages/${id}`)))
    expect(answers.filter(a => a.status === 200).length).toBeWithin(100, 106)
    const no = answers.find(a => a.status !== 200)!
    expect([no.status, no.body.error.errors[0].reason, no.body.error.errors[0].domain, no.headers.get('retry-after')]).toEqual([403, 'userRateLimitExceeded', 'usageLimits', null])
    expect((await get('/profile', await asPerson('eddie', 'gmail.readonly'))).status).toBe(200)
    ahead = 60_000
    expect((await get(`/messages/${id}`)).status).toBe(200)
  })
})

describe('what is new', () => {
  const history = (start: string, more = '') => get(`/history?startHistoryId=${start}${more}`)

  it('is read from the history, in order and in pages, until it is too old', async () => {
    const start = (await get('/profile')).body.historyId
    const { id } = await arrives()
    await post(`/messages/${id}/modify`, { removeLabelIds: ['UNREAD'] })
    await apps.do('google', 'touch', { person: 'mia', message: id, add: ['STARRED'] })
    const all = (await history(start)).body
    expect(all.history.map((h: any) => Object.keys(h).find(k => /Added|Removed|Deleted/.test(k)))).toEqual(['messagesAdded', 'labelsRemoved', 'labelsAdded'])
    expect(all.history[0].messagesAdded[0].message).toMatchObject({ id, labelIds: expect.arrayContaining(['UNREAD']) })
    expect((await history(start, '&historyTypes=messageAdded&labelId=INBOX')).body.history).toHaveLength(1)
    const page = (await history(start, '&maxResults=2')).body
    expect(page.history).toHaveLength(2)
    expect((await history(start, `&maxResults=2&pageToken=${page.nextPageToken}`)).body.history).toHaveLength(1)
    expect((await history(all.historyId)).body).toEqual({ historyId: all.historyId })
    await apps.do('google', 'touch', { person: 'mia', message: id, delete: true })
    expect((await history(all.historyId)).body.history[0].messagesDeleted[0].message.id).toBe(id)
    expect(await refusal(get('/history'))).toEqual([400, 'invalidArgument'])
    expect(await refusal(history(start, '&historyTypes=everything'))).toEqual([400, 'invalidArgument'])
    const { history_id } = await apps.do('google', 'forget_history', { person: 'mia' })
    expect(await refusal(history(start))).toEqual([404, 'notFound'])
    expect((await history(history_id)).status).toBe(200)
  })

  it('is pushed by Pub/Sub with a signed token, at once and with each change, for seven days', async () => {
    const { topic } = await apps.do('google', 'topic', { name: 'mail', push_to: `${app.url}/google` })
    const watch = await post('/watch', { topicName: topic, labelIds: ['INBOX'] })
    expect(Number(watch.body.expiration) - Date.now()).toBeWithin(7 * 86_400_000 - 60_000, 7 * 86_400_000 + 1000)
    await apps.settle()
    const read = (n: number) => JSON.parse(Buffer.from(app.seen[n]!.body.message.data, 'base64').toString())
    expect(read(0)).toEqual({ emailAddress: 'member@acme.test', historyId: Number(watch.body.historyId) })
    const { header, claims } = readJwt(app.seen[0]!.headers.get('authorization')!.slice(7))!
    expect(claims).toMatchObject({ email: DEV_GOOGLE.pushAccount, email_verified: true, aud: `${app.url}/google`, iss: apps.at('accounts.google.com') })
    expect((await ask(`${apps.at('www.googleapis.com')}/oauth2/v3/certs`)).body.keys.map((k: any) => k.kid)).toContain(header.kid)
    ahead += 2000
    const { id } = await arrives()
    await apps.settle()
    expect((await history(watch.body.historyId)).body.history[0].messagesAdded[0].message.id).toBe(id)
    expect(app.seen).toHaveLength(2)
    // Twice within a second: the second one is dropped, and only the history knows it
    await arrives()
    await apps.settle()
    expect(app.seen).toHaveLength(2)
    expect((await history(String(read(1).historyId))).body.history).toHaveLength(1)
    // Another label is not watched
    ahead += 2000
    await arrives({ spam: true })
    await apps.settle()
    expect(app.seen).toHaveLength(2)
    ahead += 7 * 86_400_000
    await arrives()
    await apps.settle()
    expect(app.seen).toHaveLength(2)
    mia = await asPerson('mia', 'gmail.modify')
    await post('/watch', { topicName: topic })
    await post('/stop')
    ahead += 2000
    await arrives()
    await apps.settle()
    expect(app.seen).toHaveLength(3)
  })

  it('comes again until the app says yes, and twice or badly signed when a test wants it', async () => {
    const { topic } = await apps.do('google', 'topic', { name: 'mail', push_to: `${app.url}/google`, audience: 'https://agents.example.test' })
    let bad = 2
    app.answers = () => new Response(null, { status: bad-- > 0 ? 503 : 204 })
    await post('/watch', { topicName: topic })
    for (const times of [1, 2, 3, 3]) {
      await apps.settle()
      expect(app.seen).toHaveLength(times)
    }
    expect(new Set(app.seen.map(s => s.body.message.messageId)).size).toBe(1)
    expect(readJwt(app.seen[0]!.headers.get('authorization')!.slice(7))!.claims.aud).toBe('https://agents.example.test')
    app.seen.length = 0
    ahead += 2000
    apps.fault({ fault: 'sent_twice', service: 'google' })
    await arrives()
    await apps.settle()
    expect(app.seen.map(s => s.body.message.messageId)).toEqual([app.seen[0]!.body.message.messageId, app.seen[0]!.body.message.messageId])
  })

  it('waits in Pub/Sub for a company that cannot be reached from outside', async () => {
    const own = await asService(null, 'pubsub')
    const at = `pubsub.googleapis.com/v1/projects/${DEV_GOOGLE.project}`
    const topicName = `projects/${DEV_GOOGLE.project}/topics/inbox`
    expect(await refusal(post('/watch', { topicName }))).toEqual([404, 'notFound'])
    expect((await call(own, 'PUT', `${at}/topics/inbox`, {})).body).toEqual({ name: topicName })
    expect(await refusal(call(own, 'PUT', `${at}/topics/inbox`, {}))).toEqual([409, 'ALREADY_EXISTS'])
    expect((await call(own, 'PUT', `${at}/subscriptions/inbox`, { topic: topicName, ackDeadlineSeconds: 20 })).body).toMatchObject({ ackDeadlineSeconds: 20, pushConfig: {} })
    // Gmail has to be allowed to write there
    expect(await refusal(post('/watch', { topicName }))).toEqual([403, 'forbidden'])
    await call(own, 'POST', `${at}/topics/inbox:setIamPolicy`, { policy: { bindings: [{ role: 'roles/pubsub.publisher', members: ['serviceAccount:gmail-api-push@system.gserviceaccount.com'] }] } })
    expect((await post('/watch', { topicName })).status).toBe(200)
    await apps.settle()
    const pull = (maxMessages = 10) => call(own, 'POST', `${at}/subscriptions/inbox:pull`, { maxMessages })
    const [first] = (await pull()).body.receivedMessages
    expect(JSON.parse(Buffer.from(first.message.data, 'base64').toString()).emailAddress).toBe('member@acme.test')
    expect((await pull()).body).toEqual({})
    // Not acknowledged within its deadline: it comes again
    ahead += 21_000
    const [again] = (await pull()).body.receivedMessages
    expect(again.message.messageId).toBe(first.message.messageId)
    expect(again.ackId).not.toBe(first.ackId)
    expect((await call(own, 'POST', `${at}/subscriptions/inbox:acknowledge`, { ackIds: [again.ackId] })).status).toBe(200)
    ahead += 21_000
    expect((await pull()).body).toEqual({})
    expect(await refusal(pull(0))).toEqual([400, 'INVALID_ARGUMENT'])
    // A person has no right in the project, and neither has the service account while it acts for somebody
    expect(await refusal(call(await asPerson('mia', 'pubsub'), 'POST', `${at}/subscriptions/inbox:pull`, { maxMessages: 1 }))).toEqual([403, 'PERMISSION_DENIED'])
    expect(await refusal(call(own, 'GET', `${at}/subscriptions/other`))).toEqual([404, 'NOT_FOUND'])
    await call(own, 'POST', `${at}/subscriptions/inbox:modifyPushConfig`, { pushConfig: { pushEndpoint: `${app.url}/x` } })
    expect(await refusal(pull())).toEqual([400, 'FAILED_PRECONDITION'])
    expect(await refusal(call(own, 'POST', `${at}/subscriptions/inbox:modifyPushConfig`, { pushConfig: { pushEndpoint: 'https://example.test/x' } }))).toEqual([400, 'INVALID_ARGUMENT'])
  })
})

describe('what all interfaces of Google share', () => {
  it('takes up to a hundred calls in one, and each has an answer of its own', async () => {
    const { id } = await arrives({ subject: 'One' })
    const batch = (calls: readonly string[]) => call(mia, 'POST', 'gmail.googleapis.com/batch/gmail/v1', `${calls.map((c, i) => `--b\r\nContent-Type: application/http\r\nContent-ID: <item${i}>\r\n\r\n${c}\r\n`).join('')}--b--`, { 'content-type': 'multipart/mixed; boundary=b' })
    const got = await batch([`GET /gmail/v1/users/me/messages/${id}?format=minimal`, 'GET /gmail/v1/users/me/messages/19ffffffffffffff', `POST /gmail/v1/users/me/messages/${id}/modify\r\nContent-Type: application/json\r\n\r\n{"addLabelIds":["STARRED"]}`])
    expect(got.status).toBe(200)
    expect([...got.text.matchAll(/HTTP\/1\.1 (\d+)/g)].map(m => m[1])).toEqual(['200', '404', '200'])
    expect(got.text).toContain('Content-ID: <response-item2>')
    expect(await ids('is:starred')).toEqual([id])
    expect(await refusal(batch(Array(101).fill('GET /gmail/v1/users/me/profile')))).toEqual([400, 'badRequest'])
  })

  it('takes a file in pieces, and goes on after a line that broke', async () => {
    const mail = Buffer.from(`To: otto@northwind.test\r\nSubject: Large\r\n\r\n${'x'.repeat(600_000)}`)
    const start = await call(mia, 'POST', 'gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=resumable', {}, { 'x-upload-content-type': 'message/rfc822', 'x-upload-content-length': String(mail.byteLength) })
    const to = start.headers.get('location')!
    const put = (from: number, until: number) => ask(to, 'PUT', mail.subarray(from, until), { 'content-range': `bytes ${from}-${until - 1}/${mail.byteLength}` })
    expect((await put(0, 262_144)).headers.get('range')).toBe('bytes=0-262143')
    expect((await put(262_144, 262_244)).status).toBe(400)
    const ask1 = await ask(to, 'PUT', undefined, { 'content-range': `bytes */${mail.byteLength}` })
    expect([ask1.status, ask1.headers.get('range')]).toEqual([308, 'bytes=0-262143'])
    // Sent again because the answer got lost: it goes on where it was
    expect((await put(0, 524_288)).headers.get('range')).toBe('bytes=0-524287')
    const done = await put(524_288, mail.byteLength)
    expect(done.body.labelIds).toEqual(['SENT'])
    expect((await put(524_288, mail.byteLength)).body.id).toBe(done.body.id)
    expect(state().mail_to_outside).toHaveLength(1)
    ahead = 8 * 86_400_000
    expect((await put(524_288, mail.byteLength)).status).toBe(404)
  })

  it('answers faults in the words of Google', async () => {
    const met = async (fault: 'error_500' | 'limit_429' | 'token_ended') => {
      apps.fault({ fault, service: 'google' })
      return refusal(get('/profile'))
    }
    expect(await met('error_500')).toEqual([500, 'backendError'])
    expect(await met('limit_429')).toEqual([403, 'userRateLimitExceeded'])
    expect(await met('token_ended')).toEqual([401, 'authError'])
    expect(await refusal(get('/profile'))).toEqual([401, 'authError'])
    mia = await asPerson('mia', 'gmail.modify')
    apps.fault({ fault: 'twice', service: 'google' })
    await post('/messages/send', { raw: letter('otto@northwind.test', 'x') })
    expect(state().mail_to_outside).toHaveLength(2)
    expect(await refusal(get('/profile?user=x'))).toEqual([400, 'invalidArgument'])
    expect(await refusal(get('/nothing'))).toEqual([404, 'notFound'])
  })
})

describe('what is wrong in a call', () => {
  const row = (what: string, path: string, body: unknown, says: string, status = 400): Wrong => [what, () => post(path, body), status, says]

  it('is named for a label', async () => {
    const own = (await post('/labels', { name: 'Own' })).body.id
    expect(await notRefused([
      row('without a name', '/labels', {}, 'Invalid label name'),
      row('a name of spaces', '/labels', { name: '  ' }, 'Invalid label name'),
      row('a name of 226 signs', '/labels', { name: 'x'.repeat(226) }, 'Invalid label name'),
      row('mails that it neither shows nor hides', '/labels', { name: 'x', messageListVisibility: 'maybe' }, 'messageListVisibility'),
      row('a place that is not there', '/labels', { name: 'x', labelListVisibility: 'show' }, 'labelListVisibility'),
      ['a change of a label of Gmail', () => call(mia, 'PATCH', `${BOX}/labels/INBOX`, { name: 'x' }), 400, 'Invalid update request'],
      ['a change of a label that is not there', () => call(mia, 'PATCH', `${BOX}/labels/Label_none`, { name: 'x' }), 404, 'not found'],
    ])).toEqual([])
    // 10,000 of them, a hundred in one call
    apps.limits(false)
    for (let i = 1; i < 10_000; i += 100) {
      const calls = Array.from({ length: Math.min(100, 10_000 - i) }, (_, n) => `--b\r\nContent-Type: application/http\r\n\r\nPOST /gmail/v1/users/me/labels\r\nContent-Type: application/json\r\n\r\n{"name":"l${i + n}"}\r\n`)
      await call(mia, 'POST', 'gmail.googleapis.com/batch/gmail/v1', `${calls.join('')}--b--`, { 'content-type': 'multipart/mixed; boundary=b' })
    }
    expect(await notRefused([row('one more than 10,000', '/labels', { name: 'too much' }, 'at most 10,000')])).toEqual([])
    expect((await call(mia, 'DELETE', `${BOX}/labels/${own}`)).status).toBe(204)
    expect((await post('/labels', { name: 'again' })).status).toBe(200)
  })

  it('is named for a mail, a draft and a conversation', async () => {
    const id = (await arrives()).id
    const all = await asPerson('mia', 'https://mail.google.com/')
    const to = (count: number) => letter(Array.from({ length: count }, (_, i) => `p${i}@northwind.test`).join(', '), 'x')
    const large = raw(['To: otto@northwind.test'], 'x'.repeat(36 * 1024 * 1024))
    apps.limits(false)
    expect(await notRefused([
      row('labels that are a text', `/messages/${id}/modify`, { addLabelIds: 'STARRED' }, 'addLabelIds'),
      row('a label that is a number', `/messages/${id}/modify`, { removeLabelIds: [1] }, 'removeLabelIds'),
      row('a conversation in words', '/messages/send', { raw: letter('otto@northwind.test', 'x'), threadId: 'the last one' }, 'Invalid thread_id value'),
      row('a mail that is no base64', '/messages/send', { raw: 'To: otto@northwind.test' }, 'Base64 decoding failed'),
      row('a mail above 35 MB', '/messages/send', { raw: large }, 'Request is too large', 413),
      row('501 people', '/messages/send', { raw: to(501) }, 'Too many recipients'),
      ['a mail of another type', () => call(mia, 'POST', 'gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media', 'To: otto@northwind.test', { 'content-type': 'text/plain' }), 400, 'message/rfc822'],
      row('a draft without a mail', '/drafts', {}, 'Missing draft message'),
      row('many mails without their ids', '/messages/batchModify', { addLabelIds: ['STARRED'] }, 'No message ids'),
      ['to delete many without their ids', () => post('/messages/batchDelete', { ids: [] }, all), 400, '1 to 1000'],
      ['to delete 1001', () => post('/messages/batchDelete', { ids: Array.from({ length: 1001 }, () => id) }, all), 400, '1 to 1000'],
      ['a conversation whose id is none', () => get('/threads/last'), 400, 'Invalid id value'],
      ['a conversation that is not there', () => get('/threads/19ffffffffffffff'), 404, 'not found'],
      ['the address of somebody else', () => get('/settings/sendAs/editor%40acme.test'), 404, 'not found'],
    ])).toEqual([])
    expect((await post('/messages/send', { raw: to(500) })).status).toBe(200)
    expect((await get(`/messages/${id}`)).body.labelIds).not.toContain('STARRED')
  })

  it('is named for a watch, and for Pub/Sub', async () => {
    const own = await asService(null, 'pubsub')
    const project = `projects/${DEV_GOOGLE.project}`
    const at = `pubsub.googleapis.com/v1/${project}`
    const sub = `${at}/subscriptions/inbox`
    const topicName = `${project}/topics/inbox`
    const bus = (what: string, method: string, address: string, body: unknown, says: string, status = 400): Wrong => [what, () => call(own, method, address, body), status, says]
    for (const name of ['inbox', 'other']) {
      await call(own, 'PUT', `${at}/topics/${name}`, {})
      await call(own, 'POST', `${at}/topics/${name}:setIamPolicy`, { policy: { bindings: [{ role: 'roles/pubsub.publisher', members: ['serviceAccount:gmail-api-push@system.gserviceaccount.com'] }] } })
    }
    expect((await call(own, 'PUT', sub, { topic: topicName })).status).toBe(200)
    expect((await post('/watch', { topicName })).status).toBe(200)
    expect(await notRefused([
      row('a watch without a topic', '/watch', {}, 'Invalid topicName'),
      row('a topic without its project', '/watch', { topicName: 'inbox' }, 'Invalid topicName'),
      row('labels neither with nor without', '/watch', { topicName, labelFilterBehavior: 'maybe' }, 'labelFilterBehavior'),
      row('labels that are a text', '/watch', { topicName, labelIds: 'INBOX' }, 'labelIds'),
      row('a second topic beside the first', '/watch', { topicName: `${project}/topics/other` }, 'Only one user push notification client'),
      bus('a topic that is not there', 'GET', `${at}/topics/none`, undefined, 'none', 404),
      bus('a name that is too short', 'PUT', `${at}/topics/ab`, {}, 'Invalid resource name'),
      bus('a name that Google keeps', 'PUT', `${at}/subscriptions/google-inbox`, { topic: topicName }, 'Invalid resource name'),
      bus('rights without a list', 'POST', `${at}/topics/inbox:setIamPolicy`, { policy: {} }, 'bindings'),
      bus('no messages', 'POST', `${at}/topics/inbox:publish`, { messages: [] }, 'message_count'),
      bus('an empty message', 'POST', `${at}/topics/inbox:publish`, { messages: [{ data: 'eA==' }, {}] }, 'is empty'),
      bus('the same subscription again', 'PUT', sub, { topic: topicName }, 'ALREADY_EXISTS', 409),
      bus('a subscription without a topic', 'PUT', `${at}/subscriptions/second`, {}, 'topic is required'),
      bus('a subscription to a topic that is not there', 'PUT', `${at}/subscriptions/second`, { topic: `${project}/topics/none` }, 'none', 404),
      bus('a deadline of 5 seconds', 'PUT', `${at}/subscriptions/second`, { topic: topicName, ackDeadlineSeconds: 5 }, 'between 10 and 600'),
      bus('an address that is no record', 'PUT', `${at}/subscriptions/second`, { topic: topicName, pushConfig: 'here' }, 'pushConfig'),
      bus('a token for nobody', 'PUT', `${at}/subscriptions/second`, { topic: topicName, pushConfig: { pushEndpoint: `${app.url}/x`, oidcToken: {} } }, 'serviceAccountEmail'),
      bus('a yes to nothing', 'POST', `${sub}:acknowledge`, { ackIds: [] }, 'No ack ids'),
      bus('a yes to 2501', 'POST', `${sub}:acknowledge`, { ackIds: Array.from({ length: 2501 }, () => 'x') }, 'Too many ack ids'),
      bus('more time than ten minutes', 'POST', `${sub}:modifyAckDeadline`, { ackIds: ['x'], ackDeadlineSeconds: 601 }, 'between 0 and 600'),
    ])).toEqual([])
    // After stop another topic may be named
    expect((await post('/stop')).status).toBe(204)
    expect((await post('/watch', { topicName: `${project}/topics/other` })).status).toBe(200)
  })
})
