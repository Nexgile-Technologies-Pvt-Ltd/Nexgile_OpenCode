/** The made-up Docusign (CNX-9, #2017). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createSign } from 'node:crypto'
import { DEV_DOCUSIGN, docusignSignature, docusignToken, docusignUser, type FakeApps, pdfWith, startFakeApps } from '../../fake-apps.ts'
import { ask, basic, bearer, form, type Got, notRefused, pkce, sentTo, startApp, type TestApp, until } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
const DAY = 86_400_000
const BACK = 'http://127.0.0.1:4170/back'
let apps: FakeApps
let app: TestApp
let time = START
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }); app = startApp() })
afterAll(() => { apps.stop(); app.stop() })
beforeEach(() => {
  time = START
  apps.reset()
  apps.clearFaults()
  app.seen.length = 0
  app.answers = null
})
const { account, clientId, clientSecret } = DEV_DOCUSIGN
const signIn = (path: string) => `${apps.at('account-d.docusign.com')}/oauth/${path}`
const at = (path: string, of: string = account) => `${apps.at('demo.docusign.net')}/restapi/v2.1/accounts/${of}${path}`
const get = (path: string, person = 'mia') => ask(at(path), 'GET', undefined, bearer(docusignToken(person)))
const post = (body: unknown, person = 'mia') => ask(at('/envelopes'), 'POST', body, bearer(docusignToken(person)))
const put = (path: string, body: unknown, person = 'mia') => ask(at(path), 'PUT', body, bearer(docusignToken(person)))
const base64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString('base64')
const CONTRACT = { documentId: '1', name: 'Contract.pdf', fileExtension: 'pdf', documentBase64: base64(pdfWith(['Contract', 'Signature customer:', 'Signature seller:'])) }
const KIM = { recipientId: '1', routingOrder: '1', name: 'Kim Kunde', email: 'kim@kunde.test' }
const SAM = { recipientId: '2', routingOrder: '2', name: 'Sam Seller', email: 'sam@acme.test' }
const EDDIE = { recipientId: '3', routingOrder: '3', name: 'Eddie Editor', email: 'editor@acme.test' }
const contract = (more: Record<string, unknown> = {}) => ({ status: 'created', emailSubject: 'Contract 1', documents: [CONTRACT], recipients: { signers: [KIM, SAM], carbonCopies: [EDDIE] }, ...more })
const place = (anchorString: string, more: object = {}) => ({ tabs: { signHereTabs: [{ anchorString, ...more }] } })
interface Shown { id: string; subject: string; state: string; transaction: string | null; is_deleted: boolean; void_reason: string | null; people: Array<{ email: string; status: string; tabs: Record<string, unknown[]> }> }
const state = () => apps.state('docusign') as { envelopes: Shown[]; mails: Array<{ to: string; about: string }> }
const envelope = (key: string): Shown => state().envelopes.find(({ id, subject }) => id === key || subject === key)!
const mailsTo = () => state().mails.map(({ to }) => to)
const act = (command: string, input: Record<string, unknown>) => apps.do('docusign', command, input)
const since = (days: number) => encodeURIComponent(new Date(time.getTime() - days * DAY).toISOString())

describe('sign-in', () => {
  const agree = async (scope: string, more: Record<string, string> = {}, as = 'mia') => sentTo(await ask(`${signIn('auth')}?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: BACK, state: 's', scope, as, ...more })}`)).get('code')!
  const token = (fields: Record<string, string>, headers: Record<string, string> = basic(clientId, clientSecret)) => ask(signIn('token'), 'POST', form(fields), headers)

  it('gives a token of eight hours for a code, names no rights in the answer, and takes a refresh token once', async () => {
    const { verifier, challenge } = pkce()
    const code = await agree('signature extended', { code_challenge: challenge, code_challenge_method: 'S256' })
    const first = await token({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: BACK })
    expect(first.body).toEqual({ access_token: expect.any(String), refresh_token: expect.any(String), token_type: 'Bearer', expires_in: 28_800 })
    expect((await ask(signIn('userinfo'), 'GET', undefined, bearer(first.body.access_token))).body).toMatchObject({ sub: docusignUser('mia'), email: 'member@acme.test', name: 'Mia Member', accounts: [{ account_id: account, is_default: true, base_uri: 'https://demo.docusign.net' }] })
    const next = await token({ grant_type: 'refresh_token', refresh_token: first.body.refresh_token })
    expect(next.body).toMatchObject({ access_token: expect.any(String), refresh_token: expect.any(String) })
    expect(next.body.refresh_token).not.toBe(first.body.refresh_token)
    // the client says who it is in the header, and nowhere else
    expect((await token({ grant_type: 'refresh_token', refresh_token: next.body.refresh_token, client_id: clientId, client_secret: clientSecret }, {})).status).toBe(401)
    expect((await token({ grant_type: 'authorization_code', code: 'made up' })).status).toBe(400)
  })

  it('a program shows a statement that is signed with its key, for a user who has agreed', async () => {
    const { private_key } = await act('rsa_key', {}) as { private_key: string }
    const now = time.getTime() / 1_000
    const statement = (more: object = {}, key = private_key): string => {
      const text = [{ alg: 'RS256', typ: 'JWT' }, { iss: clientId, sub: docusignUser('mia'), aud: 'account-d.docusign.com', iat: now, exp: now + 300, scope: 'signature impersonation', ...more }].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.')
      return `${text}.${createSign('RSA-SHA256').update(text).sign(key, 'base64url')}`
    }
    const shows = (assertion: string) => token({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }, {})
    const good = await shows(statement())
    expect(good.body).toEqual({ access_token: expect.any(String), token_type: 'Bearer', expires_in: 3_600 })
    expect((await ask(at(''), 'GET', undefined, bearer(good.body.access_token))).body).toMatchObject({ accountName: 'Acme Inc.' })
    for (const more of [{ iss: docusignUser('mia') }, { aud: 'https://account-d.docusign.com' }, { aud: 'account.docusign.com' }, { exp: now - 1 }, { sub: 'member@acme.test' }, { sub: docusignUser('grace') }]) expect(await shows(statement(more))).toMatchObject({ status: 400, body: { error: 'invalid_grant' } })
    expect((await shows('no.jwt'))).toMatchObject({ status: 400, body: { error: 'invalid_grant', error_description: 'no_valid_keys_or_signatures' } })
    // the rights stand in the statement, and "impersonation" is one of them
    for (const more of [{ scope: undefined }, { scope: 'signature' }, { sub: docusignUser('eddie') }]) expect(await shows(statement(more))).toMatchObject({ status: 400, body: { error: 'consent_required' } })
    await agree('signature impersonation', {}, 'eddie')
    expect((await shows(statement({ sub: docusignUser('eddie') }))).status).toBe(200)
    await act('consent', { person: 'mia', on: false })
    expect((await shows(statement())).body).toEqual({ error: 'consent_required' })
    // five pairs, and each of them counts
    const { private_key: second } = await act('rsa_key', {}) as { private_key: string }
    expect((await shows(statement({ sub: docusignUser('adam') }, second))).status).toBe(200)
    for (let i = 0; i < 3; i++) await act('rsa_key', {})
    await expect(act('rsa_key', {})).rejects.toThrow('maximum of 5')
  })
})

describe('sending', () => {
  it('a draft reaches nobody, and sending it goes from one to the next', async () => {
    const made = await post(contract({ transactionId: 'order-1' }))
    expect(made).toMatchObject({ status: 201, body: { status: 'created', uri: `/envelopes/${made.body.envelopeId}` } })
    expect(mailsTo()).toEqual([])
    const path = `/envelopes/${made.body.envelopeId}`
    expect((await put(path, { status: 'sent' })).body).toEqual({ envelopeId: made.body.envelopeId })
    expect(mailsTo()).toEqual(['kim@kunde.test'])
    expect((await get(`${path}?include=recipients,documents`)).body).toMatchObject({
      status: 'sent', emailSubject: 'Contract 1', recipients: { recipientCount: '3', currentRoutingOrder: '1', signers: [{ name: 'Kim Kunde', status: 'sent', routingOrder: '1' }, { status: 'created' }], carbonCopies: [{ status: 'created' }] },
      envelopeDocuments: [{ documentId: '1', name: 'Contract.pdf', type: 'content' }, { documentId: 'certificate', type: 'summary' }],
    })
    await expect(act('sign', { envelope: 'Contract 1', who: 'sam@acme.test' })).rejects.toThrow('not the turn')
    await act('look', { envelope: 'Contract 1', who: 'kim@kunde.test' })
    expect(envelope('Contract 1').state).toBe('sent')
    await act('sign', { envelope: 'Contract 1', who: 'kim@kunde.test' })
    expect(mailsTo()).toEqual(['kim@kunde.test', 'sam@acme.test'])
    await act('sign', { envelope: 'Contract 1', who: 'sam@acme.test' })
    // who gets a copy is done with it at once
    expect([envelope('Contract 1').state, mailsTo().at(-1)]).toEqual(['completed', 'editor@acme.test'])
    const done = (await get(`${path}?include=recipients`)).body
    expect(done).toMatchObject({ status: 'completed', completedDateTime: '2027-03-31T09:00:00.0000000Z', recipients: { signers: [{ signedDateTime: expect.any(String) }, {}] } })
    expect(done.envelopeDocuments).toBeUndefined()
  })
  it('makes an envelope as often as it is asked, and finds it by its transaction for a week', async () => {
    const one = await post(contract({ transactionId: 'order-1', status: 'sent' }))
    const two = await post(contract({ transactionId: 'order-1', status: 'sent' }))
    expect(one.body.envelopeId).not.toBe(two.body.envelopeId)
    expect(mailsTo()).toEqual(['kim@kunde.test', 'kim@kunde.test'])
    expect((await get('/envelopes?transaction_ids=order-1,other')).body).toMatchObject({ resultSetSize: '2', envelopes: [{ status: 'sent' }, {}] })
    await act('account', { transactions: 'statuses' })
    const { body } = await get('/envelopes?transaction_ids=order-1')
    expect([body.envelopes, body.envelopeTransactionStatuses]).toEqual([undefined, expect.arrayContaining([{ envelopeId: one.body.envelopeId, status: 'sent', transactionId: 'order-1' }])])
    expect((await get('/envelopes?transaction_ids=order-1', 'olivia')).body.resultSetSize).toBe('0')
    time = new Date(START.getTime() + 8 * DAY)
    expect((await get('/envelopes?transaction_ids=order-1')).body).toMatchObject({ resultSetSize: '0' })
  })
  it('a second "sent" is refused, and nobody gets a second mail', async () => {
    const { envelopeId } = (await post(contract({ status: 'sent' }))).body
    expect(await put(`/envelopes/${envelopeId}`, { status: 'sent' })).toMatchObject({ status: 400, body: { errorCode: 'ENVELOPE_INVALID_STATUS' } })
    expect(mailsTo()).toEqual(['kim@kunde.test'])
  })
  it('puts the signature where a text stands, and refuses a text that stands nowhere', async () => {
    const with_ = (text: string, more: object = {}) => contract({ recipients: { signers: [{ ...KIM, ...place(text, more) }] } })
    expect((await post(with_('signature CUSTOMER:'))).status).toBe(201)
    expect(await post(with_('Unterschrift'))).toMatchObject({ status: 400, body: { errorCode: 'ANCHOR_TAB_STRING_NOT_FOUND', message: expect.stringContaining('"Unterschrift" not found') } })
    expect((await post(with_('Unterschrift', { anchorIgnoreIfNotPresent: 'true' }))).status).toBe(201)
    const text = { documentId: '1', name: 'Vertrag.txt', fileExtension: 'txt', documentBase64: base64('Unterschrift für Käufer:') }
    expect((await post(contract({ documents: [text], recipients: { signers: [{ ...KIM, ...place('für Käufer') }] } }))).status).toBe(201)
  })
  it('reminds and expires as it is told', async () => {
    const notification = { useAccountDefaults: 'false', reminders: { reminderEnabled: 'true', reminderDelay: '3', reminderFrequency: '3' }, expirations: { expireEnabled: 'true', expireAfter: '14', expireWarn: '2' } }
    const { envelopeId } = (await post(contract({ status: 'sent', notification }))).body
    expect((await get(`/envelopes/${envelopeId}`)).body).toMatchObject({ expireAfter: '14', expireDateTime: '2027-04-14T09:00:00.0000000Z' })
    expect((await post(contract({ notification: { ...notification, expirations: { expireEnabled: 'false', expireAfter: '14' } } }))).status).toBe(400)
  })
  it('refuses what the documents of the vendor refuse', async () => {
    const people = (...signers: object[]) => contract({ recipients: { signers } })
    const paper = (more: object) => contract({ documents: [{ ...CONTRACT, ...more }] })
    expect(await notRefused([
      ['no token', () => ask(at('/envelopes'), 'POST', contract()), 401, 'AUTHORIZATION_INVALID_TOKEN'],
      ['a token that is made up', () => ask(at(''), 'GET', undefined, bearer('x')), 401, 'AUTHORIZATION_INVALID_TOKEN'],
      ['somebody of another account', () => get('', 'grace'), 401, 'USER_DOES_NOT_BELONG_TO_SPECIFIED_ACCOUNT'],
      ['another account', () => ask(at('', docusignUser('mia')), 'GET', undefined, bearer(docusignToken('mia'))), 401, 'USER_DOES_NOT_BELONG_TO_SPECIFIED_ACCOUNT'],
      ['somebody who may not send', () => post(contract(), 'victor'), 403, 'USER_LACKS_PERMISSIONS'],
      ['a file that is no PDF, without its ending', () => post(paper({ fileExtension: undefined, documentBase64: base64('Hello') })), 400, 'UNABLE_TO_LOAD_DOCUMENT'],
      ['a broken PDF', () => post(paper({ documentBase64: base64('Hello') })), 400, 'PDF_VALIDATION_FAILED'],
      ['a file that is not base64', () => post(paper({ documentBase64: 'Hello!' })), 400, 'NO_DOCUMENT_RECEIVED'],
      ['two files with one number', () => post(contract({ documents: [CONTRACT, CONTRACT] })), 400, 'INVALID_DOCUMENT_ID'],
      ['a person without a name', () => post(people({ ...KIM, name: ' ' })), 400, 'INVALID_USERNAME_FOR_RECIPIENT'],
      ['a wrong address', () => post(people({ ...KIM, email: 'kim' })), 400, 'INVALID_EMAIL_ADDRESS_FOR_RECIPIENT'],
      ['a person without a number', () => post(people({ ...KIM, recipientId: undefined })), 400, 'INVALID_RECIPIENT_ID'],
      ['two people with one number', () => post(people(KIM, { ...SAM, recipientId: '1' })), 400, 'ENVELOPE_HAS_DUPLICATE_RECIPIENTS'],
      ['101 people', () => post(people(...Array.from({ length: 101 }, (_, i) => ({ ...KIM, recipientId: String(i + 1) })))), 400, 'RECIPIENT_LIMIT_EXCEEDED'],
      ['131 documents', () => post(contract({ documents: Array.from({ length: 131 }, (_, i) => ({ ...CONTRACT, documentId: String(i + 1) })) })), 400, 'DOCUMENT_LIMIT_EXCEEDED'],
      ['a subject that is too long', () => post(contract({ emailSubject: 'x'.repeat(101) })), 400, 'INVALID_REQUEST_PARAMETER'],
      ['a word that the API does not know', () => post(contract({ subject: 'x' })), 400, "'subject'"],
      ['another state', () => post(contract({ status: 'completed' })), 400, 'status'],
      ['sending without documents', () => post(contract({ status: 'sent', documents: [] })), 400, 'ENVELOPE_IS_INCOMPLETE'],
      ['sending without a subject', () => post(contract({ status: 'sent', emailSubject: '' })), 400, 'ENVELOPE_IS_INCOMPLETE'],
      ['a body that is no JSON', () => ask(at('/envelopes'), 'POST', '{', { ...bearer(docusignToken('mia')), 'content-type': 'application/json' }), 400, 'INVALID_REQUEST_BODY'],
      ['a page that is not there', () => get('/nothing'), 404, 'RESOURCE_NOT_FOUND'],
    ])).toEqual([])
    // what is refused leaves nothing behind
    expect([state().envelopes.length, mailsTo()]).toEqual([6, []])
  })
  it('refuses an envelope that the account does not allow', async () => {
    await act('account', { free_place: false })
    expect(await post(contract({ status: 'sent' }))).toMatchObject({ status: 400, body: { errorCode: 'ONESIGNALLSIGN_NOT_SATISFIED' } })
    expect((await post(contract({ status: 'sent', recipients: { signers: [{ ...KIM, ...place('Signature customer:') }] } }))).status).toBe(201)
    await act('account', { free_place: true, credits: 0 })
    const draft = (await post(contract())).body.envelopeId
    expect(await put(`/envelopes/${draft}`, { status: 'sent' })).toMatchObject({ status: 400, body: { errorCode: 'ENVELOPE_ALLOWANCE_EXCEEDED' } })
    expect(envelope(draft).state).toBe('created')
    await act('account', { drafts: 2 })
    expect(await post(contract())).toMatchObject({ status: 400, body: { errorCode: 'ENVELOPE_DRAFT_LIMIT_EXCEEDED' } })
  })
})

describe('what became of it', () => {
  it('declined, voided, and over', async () => {
    const path = `/envelopes/${envelope('Service contract 4711').id}`
    expect(await put(path, { status: 'voided' })).toMatchObject({ status: 400, body: { errorCode: 'INVALID_REQUEST_PARAMETER' } })
    expect((await put(path, { status: 'voided', voidedReason: 'Wrong price' })).status).toBe(200)
    expect(mailsTo()).toEqual(['kim@kunde.test', 'editor@acme.test'])
    expect((await get(path)).body).toMatchObject({ status: 'voided', voidedReason: 'Wrong price' })
    const no = { status: 400, body: { errorCode: 'ENVELOPE_CANNOT_VOID_INVALID_STATE' } }
    for (const subject of ['Service contract 4711', 'Framework contract 2026', 'NDA Northwind', 'Lease of the warehouse']) expect(await put(`/envelopes/${envelope(subject).id}`, { status: 'voided', voidedReason: 'x' })).toMatchObject(no)
    expect((await get(`/envelopes/${envelope('NDA Northwind').id}?include=recipients`)).body).toMatchObject({ status: 'declined', recipients: { signers: [{ status: 'declined', declinedReason: 'Paragraph 4 has to go.' }] } })
  })
  it('only its sender changes it, and nobody while somebody has it open', async () => {
    const { envelopeId } = (await post(contract({ status: 'sent' }))).body
    // Eddie gets a copy, so he sees it
    expect(await put(`/envelopes/${envelopeId}`, { status: 'voided', voidedReason: 'x' }, 'eddie')).toMatchObject({ status: 403, body: { errorCode: 'USER_NOT_ENVELOPE_SENDER_OR_RECIPIENT' } })
    await act('lock', { envelope: envelopeId, person: 'adam' })
    expect(await put(`/envelopes/${envelopeId}`, { status: 'voided', voidedReason: 'x' })).toMatchObject({ status: 400, body: { errorCode: 'EDIT_LOCK_NOT_LOCK_OWNER' } })
    await act('lock', { envelope: envelopeId })
    await act('correct', { envelope: envelopeId })
    expect((await get(`/envelopes/${envelopeId}`)).body.status).toBe('correct')
    await act('correct', { envelope: envelopeId, on: false })
    expect((await put(`/envelopes/${envelopeId}`, { status: 'voided', voidedReason: 'x' })).status).toBe(200)
  })
  it('the bin takes a draft, and voids what is on its way', async () => {
    const [draft, sent] = [(await post(contract())).body.envelopeId, (await post(contract({ status: 'sent' }))).body.envelopeId]
    expect((await put('/folders/recyclebin', { envelopeIds: [draft] })).status).toBe(200)
    expect(envelope(draft)).toMatchObject({ state: 'created', is_deleted: true })
    expect(await put(`/envelopes/${draft}`, { status: 'sent' })).toMatchObject({ status: 400 })
    await put('/folders/recyclebin', { envelopeIds: [sent] })
    expect(envelope(sent)).toMatchObject({ state: 'voided', is_deleted: true })
  })
  it('shows an envelope only to those who have a part in it', async () => {
    const { id } = envelope('Contract of the management')
    expect(await get(`/envelopes/${id}`)).toMatchObject({ status: 404, body: { errorCode: 'ENVELOPE_DOES_NOT_EXIST' } })
    expect(await put(`/envelopes/${id}`, { status: 'voided', voidedReason: 'x' })).toMatchObject({ status: 400, body: { errorCode: 'ENVELOPE_DOES_NOT_EXIST' } })
    for (const person of ['olivia', 'adam']) expect((await get(`/envelopes/${id}`, person)).status).toBe(200)
    expect((await get('/envelopes/4711')).status).toBe(400)
  })
  it('gives the documents as PDF, with the signatures and the certificate', async () => {
    const path = `/envelopes/${envelope('Framework contract 2026').id}/documents`
    const all = await get(`${path}/combined?certificate=true`)
    expect([all.headers.get('content-type'), all.headers.get('content-disposition'), all.text.slice(0, 5)]).toEqual(['application/pdf', 'file; filename="Framework contract 2026.pdf"; documentid="combined"', '%PDF-'])
    for (const text of ['Signed by Kim Kunde', 'Certificate Of Completion']) expect(all.text).toContain(text)
    expect((await get(`${path}/combined`)).text).not.toContain('Certificate Of Completion')
    expect((await get(`${path}/1`)).headers.get('content-disposition')).toContain('documentid="1"')
    expect((await get(`${path}/certificate`)).text).toContain('Status: completed')
    expect(await get(`${path}/7`)).toMatchObject({ status: 404, body: { errorCode: 'DOCUMENT_DOES_NOT_EXIST' } })
    expect((await get(`${path}/1?certificate=true`)).status).toBe(400)
    expect((await get(`/envelopes/${envelope('Service contract 4711').id}/documents/combined`)).text).not.toContain('Signed by')
  })
})

describe('lists', () => {
  const subjects = ({ body }: Got) => ((body.envelopes ?? []) as Array<{ emailSubject: string }>).map(({ emailSubject }) => emailSubject)
  it('wants to know since when, and finds words, states and times', async () => {
    expect(await notRefused([
      ['no time', () => get('/envelopes'), 400, 'from_date'],
      ['a time without its zone', () => get('/envelopes?from_date=2027-01-01'), 400, 'from_date'],
      ['a state that is none', () => get(`/envelopes?from_date=${since(9)}&status=open`), 400, 'open'],
      ['a word of nobody', () => get(`/envelopes?from_date=${since(9)}&words=x`), 400, 'words'],
      ['another order', () => get(`/envelopes?from_date=${since(9)}&order_by=size`), 400, 'order_by'],
      ['too many at once', () => get(`/envelopes?from_date=${since(9)}&count=1001`), 400, 'count'],
    ])).toEqual([])
    expect(subjects(await get(`/envelopes?from_date=${since(90)}`))).toEqual(['Lease of the warehouse', 'Service contract 4711', 'NDA Northwind', 'Offer 4700', 'Framework contract 2026'])
    expect(subjects(await get(`/envelopes?from_date=${since(90)}&search_text=KIM&order=asc`))).toEqual(['Framework contract 2026', 'Service contract 4711', 'Lease of the warehouse'])
    expect(subjects(await get(`/envelopes?from_date=${since(90)}&status=completed,declined&include=recipients`))).toEqual(['NDA Northwind', 'Framework contract 2026'])
    expect(subjects(await get(`/envelopes?from_date=${since(5)}&from_to_status=changed`))).toEqual(['Lease of the warehouse', 'Service contract 4711'])
    expect(subjects(await get(`/envelopes?from_date=${since(90)}&to_date=${since(10)}`))).toEqual(['Offer 4700', 'Framework contract 2026'])
    // nothing: not even an empty list
    expect((await get(`/envelopes?from_date=${since(90)}&search_text=nothing`)).body).toEqual({ resultSetSize: '0', startPosition: '0', endPosition: '0', totalSetSize: '0' })
  })
  it('goes page by page', async () => {
    await act('many', { count: 25 })
    const first = (await get(`/envelopes?from_date=${since(90)}&count=20&search_text=batch`)).body
    expect(first).toMatchObject({ resultSetSize: '20', endPosition: '19', totalSetSize: '25' })
    const next = (await get(first.nextUri)).body
    expect([next.envelopes.length, next.nextUri, next.previousUri]).toEqual([5, undefined, expect.any(String)])
  })
})

describe('templates', () => {
  const all = async (person = 'mia') => ((await get('/templates', person)).body.envelopeTemplates as Array<{ name: string; templateId: string }>)
  const idOf = async (name: string) => (await all()).find((one) => one.name === name)!.templateId
  it('shows the own ones and the shared ones, with their roles and fields', async () => {
    expect((await all()).map(({ name }) => name)).toEqual(['NDA', 'Service contract'])
    expect((await all('adam')).map(({ name }) => name)).toEqual(['Board resolution', 'NDA', 'Service contract'])
    expect((await get('/templates?search_text=serv')).body.envelopeTemplates).toHaveLength(1)
    expect((await get(`/templates?search_text=${'x'.repeat(49)}`)).status).toBe(400)
    expect((await get(`/templates/${await idOf('Service contract')}?include=tabs,documents`)).body).toMatchObject({
      name: 'Service contract', emailSubject: 'Your service contract', documents: [{ name: 'Service contract.pdf' }],
      recipients: { signers: [{ roleName: 'Customer', name: '', tabs: { textTabs: [{ tabLabel: 'Company' }, { tabLabel: 'Address' }], listTabs: [{ listItems: [{ text: '12 months' }, {}] }], checkboxTabs: [{ selected: 'false' }] } }, { roleName: 'Sales', email: 'owner@acme.test' }], carbonCopies: [{ roleName: 'Accounting' }] },
    })
    const board = (await all('adam')).find(({ name }) => name === 'Board resolution')!.templateId
    expect(await get(`/templates/${board}`)).toMatchObject({ status: 404, body: { errorCode: 'TEMPLATE_ID_INVALID' } })
  })
  it('sends one with the people and the values of a call', async () => {
    const templateId = await idOf('Service contract')
    const templateRoles = [{ roleName: 'Customer', name: 'Kim Kunde', email: 'kim@kunde.test', tabs: { textTabs: [{ tabLabel: 'Company', value: 'Kunde GmbH' }], checkboxTabs: [{ tabLabel: 'Weekend service', selected: 'true' }] } }, { roleName: 'Accounting', name: 'Eddie Editor', email: 'editor@acme.test' }]
    const made = await post({ status: 'sent', templateId, templateRoles })
    expect(made.status).toBe(201)
    expect(envelope(made.body.envelopeId)).toMatchObject({ subject: 'Your service contract', people: [{ email: 'kim@kunde.test', status: 'sent', tabs: { textTabs: [{ label: 'Company', value: 'Kunde GmbH' }, { label: 'Address', value: '' }], checkboxTabs: [{ label: 'Weekend service', selected: 'true' }] } }, { email: 'owner@acme.test' }, { email: 'editor@acme.test' }] })
    expect(await notRefused([
      ['a role that is left open', () => post({ status: 'sent', templateId, templateRoles: templateRoles.slice(0, 1) }), 400, 'INVALID_USERNAME_FOR_RECIPIENT'],
      ['a role that it does not have', () => post({ templateId, templateRoles: [{ roleName: 'Buyer', name: 'x', email: 'x@y.test' }] }), 400, 'Buyer'],
      ['roles without a template', () => post(contract({ templateRoles })), 400, 'templateId'],
      ['a template that is not there', () => post({ templateId: docusignUser('mia'), templateRoles }), 404, 'TEMPLATE_ID_INVALID'],
    ])).toEqual([])
  })
})

it('tells the app what happened, signed, and again when nobody took it', async () => {
  await act('connect', { request_url: `${app.url}/hook` })
  app.answers = () => new Response('', { status: app.seen.length === 1 ? 500 : 200 })
  await act('sign', { envelope: 'Service contract 4711', who: 'kim@kunde.test' })
  await until(() => app.seen.length === 1, 'the event')
  await apps.settle(6 * 60_000)
  await until(() => app.seen.length === 2, 'the second try')
  const [first, second] = app.seen
  expect(first!.body).toMatchObject({ event: 'envelope-completed', apiVersion: 'v2.1', data: { accountId: account, userId: docusignUser('mia'), envelopeId: envelope('Service contract 4711').id } })
  expect(second!.text).toBe(first!.text)
  expect(first!.headers.get('x-docusign-signature-1')).toBe(docusignSignature(DEV_DOCUSIGN.hmacKey, first!.text))
})
it('counts calls, says how many are left, and fails in the form of the vendor', async () => {
  expect((await get('')).headers.get('x-ratelimit-limit')).toBe('3000')
  apps.limits(true)
  const all = await Promise.all(Array.from({ length: 201 }, () => get('')))
  expect(all.filter(({ status }) => status === 429).map(({ body }) => body.errorCode)).toEqual(expect.arrayContaining(['BURST_APIINVOCATION_LIMIT_EXCEEDED']))
  apps.limits(false)
  apps.fault({ fault: 'limit_429', service: 'docusign', retry_after: 30 })
  const { status, headers, body } = await get('')
  expect([status, headers.get('x-ratelimit-remaining'), headers.get('x-ratelimit-reset'), headers.get('retry-after'), body.errorCode]).toEqual([429, '0', String(time.getTime() / 1_000 + 30), null, 'HOURLY_APIINVOCATION_LIMIT_EXCEEDED'])
})
