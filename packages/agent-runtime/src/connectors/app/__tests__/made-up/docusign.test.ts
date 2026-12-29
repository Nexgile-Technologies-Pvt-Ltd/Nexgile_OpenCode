/** Envelopes at the made-up Docusign: found and read as far as the account sees them, sent once although answers get lost, and voided while it is time. */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DEV_DOCUSIGN, docusignUser, pdfWith } from '../../../../../../../infra/dev/fake-apps.ts'
import type { EventFound, JsonObject, WaitingStart } from '../../../../contracts/index.ts'
import { AppEvents } from '../../index.ts'
import { ADAM, docusignWorld, EDDIE, FIELDS, GRACE, KIM, MIA, OLIVIA, VICTOR } from './docusign-world.ts'

// a line that breaks is tried again after a pause
setDefaultTimeout(30_000)
const w = docusignWorld()
const DAY = 86_400_000
const [OPEN, DONE, NO, VOID, DRAFT, HIDDEN] = ['Service contract 4711', 'Framework contract 2026', 'NDA Northwind', 'Offer 4700', 'Lease of the warehouse', 'Contract of the management']
const refused = (message: string, code?: string) => ({ kind: 'refused', message: expect.stringContaining(message), ...(code && { code }) })
const notSent = (message: string) => ({ kind: 'not_sent', message: expect.stringContaining(message) })
const contract = (name = 'Contract.pdf') => w.file(name, pdfWith(['Contract', 'Signature customer:', 'Signature seller:']))
const order = (more: JsonObject = {}): JsonObject => ({ files: [contract()], signers: [KIM], subject: 'Contract 1', ...more })
const textOf = (outcome: any): string => new TextDecoder().decode(outcome.files[0].bytes)
const id = (subject: string) => w.at(subject).id

describe('signing in', () => {
  const about = async () => { const { test: _, account } = await w.connector.tested({ areaId: 'office', connection: 'desk', forPerson: null }); return account }
  test('says whose account it is, and finds a wrong host or a wrong number of the account', async () => {
    expect(await about()).toMatchObject({ ok: true, name: MIA, id: docusignUser('mia') })
    w.settings.fields = { ...FIELDS, account: docusignUser('mia') }
    w.as(MIA)
    expect(await about()).toMatchObject({ ok: false, message: expect.stringContaining('not a member of the specified Account') })
    w.settings.fields = { ...FIELDS }
    w.as(GRACE)
    expect(await about()).toMatchObject({ ok: false, code: 'not_allowed' })
  })
  test('a program works with its key as one user who has agreed, and the rights stand in what it signs', async () => {
    const { private_key: key } = await w.tell('rsa_key')
    w.asProgram(MIA, key)
    expect(await about()).toMatchObject({ ok: true, name: MIA })
    const { envelope } = await w.out('send-for-signing', order())
    expect(w.at(envelope)).toMatchObject({ by: MIA, state: 'sent' })
    // Eddie has not agreed yet
    w.asProgram(EDDIE, key)
    expect(await about()).toMatchObject({ ok: false, code: 'sign_in_needed', message: expect.stringContaining('has not agreed over there that this client works in its name') })
    await w.tell('consent', { person: 'eddie' })
    w.asProgram(EDDIE, key)
    expect(await about()).toMatchObject({ ok: true, name: EDDIE })
  })
})

describe('finding', () => {
  const subjects = async (input: JsonObject = {}) => (await w.out('find-envelopes', input)).map((one: any) => one.subject)
  test('gives the ones of the last 90 days, the last changed first, and only those that the account sees', async () => {
    expect(await subjects()).toEqual([DRAFT, OPEN, NO, VOID, DONE])
    w.as(ADAM)
    expect(await subjects()).toContain(HIDDEN)
    w.later(60 * DAY)
    expect(await subjects()).not.toContain(DONE)
    expect(await subjects({ since: '2027-01-01T00:00:00Z' })).toContain(DONE)
  })
  test('by a word, a name, an address or a state', async () => {
    expect([await subjects({ words: 'contract' }), await subjects({ words: 'Kim  Kunde' }), await subjects({ words: "una.o'neill@oneill.test" }), await subjects({ words: 'nothing like it' })]).toEqual([[OPEN, DONE], [DRAFT, OPEN, DONE], [VOID], []])
    const by = Object.fromEntries(await Promise.all(['draft', 'open', 'completed', 'declined', 'voided'].map(async (state) => [state, await subjects({ state })])))
    expect(by).toEqual({ draft: [DRAFT], open: [OPEN], completed: [DONE], declined: [NO], voided: [VOID] })
    await w.tell('correct', { envelope: OPEN })
    expect(await w.out('find-envelopes', { state: 'open' })).toMatchObject([{ subject: OPEN, state: 'correcting' }])
    expect(await subjects({ words: '100% & "ß" ü,?#' })).toEqual([])
    expect(await w.ask('find-envelopes', { since: 'yesterday' })).toMatchObject({ kind: 'refused' })
  })
  test('says why it is over, and when', async () => {
    const [no] = await w.out('find-envelopes', { state: 'declined' })
    expect(no).toEqual({ envelope: id(NO), subject: NO, state: 'declined', senderMail: MIA, sentAt: '2027-03-16T09:00:00Z', changedAt: '2027-03-16T10:00:00Z', completedAt: null, reason: 'Paragraph 4 has to go.' })
    expect((await w.out('find-envelopes', { state: 'voided' }))[0].reason).toBe('Wrong price')
    expect((await w.out('find-envelopes', { state: 'completed' }))[0]).toMatchObject({ completedAt: '2027-02-10T10:00:00Z', reason: null })
  })
  test('goes through all pages, and each one comes once', async () => {
    await w.tell('many', { count: 1_050 })
    const { operation } = w.callOf('find-envelopes', {}).call
    const found = await w.done('find-envelopes', { words: 'Batch' }, { operation: { ...operation, limit: 1_000 } as never })
    expect([new Set((found.output as any[]).map((one) => one.envelope)).size, found.more]).toEqual([1_000, true])
    const few = await w.done('find-envelopes', { words: 'Batch' }, { operation: { ...operation, limit: 7 } as never })
    expect([(few.output as any[]).length, few.more]).toEqual([7, true])
    // whoever changes one in the meantime moves the others one place down
    let isMoved = false
    w.onTheWay(async ([, url], send) => {
      if (!isMoved && Number(url.searchParams.get('start_position')) > 0) { isMoved = true; await w.tell('look', { envelope: 'Batch 900', who: KIM.mail }) }
      return send()
    })
    const all = await w.done('find-envelopes', { words: 'Batch' }, { operation: { ...operation, limit: 300 } as never })
    expect(new Set((all.output as any[]).map((one) => one.envelope)).size).toBe(300)
  }, 60_000)
  test('leaves out what is in a state that nobody has described, and takes no other answer for a list', async () => {
    w.onTheWay(async (_, send) => { const value = await (await send()).json() as any; value.envelopes[0].status = 'archived'; return Response.json(value) })
    expect(await subjects()).toEqual([OPEN, NO, VOID, DONE])
    for (const body of [[], { envelopes: [] }, { resultSetSize: '1', envelopes: {} }, null, 'x']) {
      w.onTheWay(async () => Response.json(body))
      expect(await w.ask('find-envelopes')).toMatchObject({ kind: 'refused', code: 'bad_answer' })
    }
  })
})

describe('reading', () => {
  test('says who has signed, who is next, and what lies in it', async () => {
    const { envelope } = await w.out('send-for-signing', order({ files: [contract('A.pdf'), w.file('B.txt', 'Annex', 'text/plain')], signers: [{ ...KIM, turn: 1 }, { name: 'Olivia Owner', mail: OLIVIA, turn: 2 }], copies: [{ name: 'Eddie Editor', mail: EDDIE }], message: 'Please sign.\nThank you', expiresAfterDays: 14 }))
    const read = () => w.out('read-envelope', { envelope })
    const people = async () => (await read()).people.map((one: any) => [one.name, one.does, one.turn, one.state])
    expect(await read()).toMatchObject({ state: 'sent', message: 'Please sign.\nThank you', expiresAt: '2027-04-05T09:00:00Z', documents: [{ document: '1', name: 'A.pdf' }, { document: '2', name: 'B.txt' }] })
    expect(await people()).toEqual([['Kim Kunde', 'signs', 1, 'asked'], ['Olivia Owner', 'signs', 2, 'waits'], ['Eddie Editor', 'gets_a_copy', 3, 'waits']])
    await w.tell('look', { envelope, who: KIM.mail })
    await w.tell('sign', { envelope, who: KIM.mail })
    expect(await people()).toEqual([['Kim Kunde', 'signs', 1, 'done'], ['Olivia Owner', 'signs', 2, 'asked'], ['Eddie Editor', 'gets_a_copy', 3, 'waits']])
    await w.tell('bounce', { envelope, who: OLIVIA, reason: 'no such mailbox' })
    expect((await people())[1]).toEqual(['Olivia Owner', 'signs', 2, 'mail_came_back'])
  })
  test('says when somebody signed, and why somebody did not want to', async () => {
    expect((await w.out('read-envelope', { envelope: id(DONE) }))).toMatchObject({ state: 'completed', expiresAt: null, people: [{ state: 'done', doneAt: '2027-02-10T10:00:00Z', reason: null }, {}, { does: 'gets_a_copy', state: 'done' }] })
    expect(await w.out('read-envelope', { envelope: id(NO) })).toMatchObject({ reason: 'Paragraph 4 has to go.', people: [{ name: 'Otto Outside', state: 'declined', doneAt: null, reason: 'Paragraph 4 has to go.' }] })
  })
  test('takes a number in any form and the address of the browser, and nothing else', async () => {
    const number = id(OPEN)
    for (const envelope of [number.toUpperCase(), `{${number}}`, ` ${number} `, `https://apps.docusign.com/send/documents/details/${number}?view=1`, `https://apps-d.docusign.com/send/documents/details/${number}`]) expect(await w.out('read-envelope', { envelope })).toMatchObject({ subject: OPEN })
    for (const envelope of ['4711', `${number}0`, `https://docusign.com.evil.test/details/${number}`, `https://apps.docusign.com.evil.test/details/${number}`, `http://apps.docusign.com/details/${number}`, `https://apps.docusign.com/send/templates/details/${number}`, 'https://apps.docusign.com/send/home', `../${number}`]) expect([envelope, await w.ask('read-envelope', { envelope })]).toMatchObject([envelope, refused('is no number of an envelope')])
    expect(await w.ask('read-envelope', { envelope: id(HIDDEN) })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
  test('loads all documents as one PDF, one of them, or the certificate', async () => {
    const all = await w.done('load-documents', { envelope: id(DONE), withCertificate: true }) as any
    expect([all.output.state, all.files[0].name, all.files[0].mediaType, all.notes ?? []]).toEqual(['completed', `${DONE}.pdf`, 'application/pdf', []])
    for (const text of ['Signed by Kim Kunde', 'Certificate Of Completion']) expect(textOf(all)).toContain(text)
    expect(textOf(await w.done('load-documents', { envelope: id(DONE) }))).not.toContain('Certificate Of Completion')
    expect(textOf(await w.done('load-documents', { envelope: id(DONE), document: 'certificate' }))).toContain('Certificate Of Completion')
    expect((await w.done('load-documents', { envelope: id(DONE), document: '1' }) as any).files[0].name).toBe(`${DONE}.pdf`)
    expect(await w.ask('load-documents', { envelope: id(DONE), document: '7' })).toMatchObject({ kind: 'refused', code: 'not_found' })
    for (const document of ['../certificate', 'one', '1/2']) expect(await w.ask('load-documents', { envelope: id(DONE), document })).toMatchObject(refused('is no number of a document'))
    expect(await w.ask('load-documents', { envelope: id(DONE), document: '1', withCertificate: true })).toMatchObject(refused('only behind all documents'))
  })
  test('says when not everybody has signed what it loads', async () => {
    const got = await w.done('load-documents', { envelope: id(OPEN) }) as any
    expect([got.output.state, got.notes.join()]).toEqual(['seen', expect.stringContaining('Not everybody has signed: the state of this envelope is "seen".')])
  })
  test('takes nothing for a PDF that is none', async () => {
    w.onTheWay(async ([, url], send) => (url.pathname.includes('/documents/') ? new Response('<html>', { headers: { 'content-type': 'application/pdf' } }) : send()))
    expect(await w.ask('load-documents', { envelope: id(DONE) })).toMatchObject({ kind: 'refused', code: 'bad_answer' })
  })
})

describe('sending', () => {
  test('one after the other, with places for the signatures, a copy at the end, and times', async () => {
    const copies = [{ name: 'Eddie Editor', mail: EDDIE }]
    const { envelope } = await w.out('send-for-signing', order({ signers: [{ ...KIM, turn: 1, signsAt: 'Signature customer:' }, { name: 'Olivia Owner', mail: OLIVIA, turn: 2, signsAt: 'Signature seller:' }], copies, remindAfterDays: 3 }))
    expect(w.at(envelope)).toMatchObject({
      state: 'sent', by: MIA, documents: [{ name: 'Contract.pdf', type: 'pdf' }], notification: { reminders: { reminderEnabled: 'true', reminderDelay: '3', reminderFrequency: '3' } },
      people: [{ order: 1, tabs: { signHereTabs: [{ at: 'Signature customer:' }] } }, { order: 2, tabs: { signHereTabs: [{ at: 'Signature seller:' }] } }, { kind: 'carbonCopies', order: 3 }],
    })
    expect(w.mails('Contract 1')).toEqual([KIM.mail])
    for (const who of [KIM.mail, OLIVIA]) await w.tell('sign', { envelope, who })
    expect([w.mails('Contract 1'), w.at(envelope).state]).toEqual([[KIM.mail, OLIVIA, EDDIE], 'completed'])
  })
  test('to all at the same time, when nobody comes first', async () => {
    await w.out('send-for-signing', order({ signers: [KIM, { name: 'Olivia Owner', mail: OLIVIA }] }))
    expect(w.mails('Contract 1')).toEqual([KIM.mail, OLIVIA])
  })
  test('with any signs in the names, the subject and the message', async () => {
    const name = `Žofie “O'Neill” <b> & 你好 👩🏽‍💻`
    const { envelope } = await w.out('send-for-signing', order({ files: [w.file(`Größe ${'${input.x}'} "1".txt`, 'Unterschrift für Käufer:', 'text/plain')], signers: [{ name, mail: "zofie.o'neill+x@kunde.test", signsAt: 'für Käufer' }], subject: ' Contract:\n ${run.uuid} 100% ', message: '<b>{name}</b>' }))
    expect(w.at(envelope)).toMatchObject({ subject: 'Contract: ${run.uuid} 100%', text: '<b>{name}</b>', documents: [{ name: 'Größe ${input.x} "1".txt', type: 'txt' }], people: [{ name, email: "zofie.o'neill+x@kunde.test" }] })
  })
  test('refuses what cannot go before anything is made', async () => {
    const before = w.state().envelopes.length
    const wrong: Array<[JsonObject, string]> = [
      [{ files: [w.file('Contract', 'x', 'text/plain')] }, 'needs an ending'], [{ files: [w.file('Empty.pdf', '')] }, 'is empty'],
      [{ files: [w.file('A.pdf', new Uint8Array(13 * 1024 * 1024)), w.file('B.pdf', new Uint8Array(13 * 1024 * 1024))] }, 'at most 25 MB'],
      [{ signers: [{ name: '  ', mail: KIM.mail }] }, 'needs a name'], [{ signers: [KIM, { ...KIM, mail: 'KIM@kunde.test' }] }, 'stands there twice'], [{ copies: [KIM, KIM] }, 'stands there twice'], [{ subject: ' ' }, 'needs a subject'],
    ]
    for (const [more, message] of wrong) expect([more, await w.ask('send-for-signing', order(more))]).toMatchObject([more, notSent(message)])
    expect([w.state().envelopes.length, w.asked.filter((one) => !one.startsWith('GET'))]).toEqual([before, []])
    // a scan without an ending is a PDF all the same
    expect(await w.ask('send-for-signing', order({ files: [w.file('Scan', pdfWith(['x']))] }))).toMatchObject({ kind: 'done' })
  })
  test('gives the words of Docusign when it says no, and leaves no draft behind', async () => {
    const left = () => w.all('Contract 1').filter((one) => !one.is_deleted)
    expect(await w.ask('send-for-signing', order({ signers: [{ ...KIM, signsAt: 'Unterschrift' }] }))).toMatchObject(refused('"Unterschrift" not found', 'server_refused'))
    expect(await w.ask('send-for-signing', order({ files: [w.file('Broken.pdf', 'x')] }))).toMatchObject(refused('PDF file failed', 'server_refused'))
    await w.tell('account', { free_place: false })
    expect(await w.ask('send-for-signing', order())).toMatchObject(refused('Freeform signing is not allowed', 'server_refused'))
    await w.tell('account', { free_place: true, credits: 0 })
    expect(await w.ask('send-for-signing', order())).toMatchObject(refused('out of credits', 'server_refused'))
    expect([left(), w.mails('Contract 1')]).toEqual([[], []])
    w.as(VICTOR)
    expect(await w.ask('send-for-signing', order())).toMatchObject({ code: 'not_allowed' })
  })
  test('goes only to domains that the settings allow', async () => {
    w.settings.only = { 'send-for-signing': { signers: ['kunde.test'], copies: ['acme.test'] }, 'send-template': { template: ['Service contract'], people: ['kunde.test'] } }
    w.as(MIA)
    expect(await w.ask('send-for-signing', order({ copies: [{ name: 'Eddie', mail: EDDIE }] }))).toMatchObject({ kind: 'done' })
    for (const more of [{ signers: [{ ...KIM }, { name: 'Otto', mail: 'otto@northwind.test' }] }, { copies: [KIM] }, { signers: [{ name: 'otto@northwind.test', mail: 'kim@kunde.test' }] }] as JsonObject[]) expect(await w.ask('send-for-signing', order(more))).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
    expect(await w.ask('send-for-signing', order({ signers: [{ name: 'Kim', mail: 'kim@kunde.test,otto@northwind.test' }] }))).toMatchObject(notSent('"signers[0].mail" has to be one mail address'))
    expect(await w.ask('send-template', { template: 'NDA', people: [{ role: 'Partner', ...KIM }] })).toMatchObject({ code: 'value_not_allowed' })
    expect(await w.ask('send-template', { template: 'Service contract', people: [{ role: 'Customer', name: 'Otto', mail: 'otto@northwind.test' }] })).toMatchObject({ code: 'value_not_allowed' })
  })
})

describe('sent once, whatever happens to the line', () => {
  for (const transactions of ['envelopes', 'statuses']) {
    test(`at each request, when Docusign gives a transaction as "${transactions}"`, async () => {
      const runs = await w.broken('send-for-signing', async () => { await w.tell('account', { transactions }); return order() }, ({ envelope }, where) => {
        expect([where, w.at(envelope).state, w.mails('Contract 1')]).toEqual([where, 'sent', [KIM.mail]])
        expect([where, w.all('Contract 1').filter((one) => !one.is_deleted).length]).toEqual([where, 1])
      })
      // the draft and the sending, each before and after
      expect(runs).toBe(4)
    })
  }
  test('a template too', async () => {
    const people = [{ role: 'Customer', ...KIM }, { role: 'Accounting', name: 'Eddie Editor', mail: EDDIE }]
    await w.broken('send-template', async () => ({ template: 'Service contract', people }), ({ envelope }, where) => {
      expect([where, w.at(envelope).state, w.mails('Your service contract')]).toEqual([where, 'sent', [KIM.mail]])
      expect([where, w.all('Your service contract').filter((one) => !one.is_deleted).length]).toEqual([where, 1])
    })
  })
  /** The line breaks at the sending, and the same call comes again. `then` sees what is on its way in the second try. */
  async function again(isDone: boolean, meanwhile: () => Promise<unknown>, then: (path: string) => Promise<unknown> = async () => {}) {
    const { call, written } = w.callOf('send-for-signing', order())
    w.onTheWay(async ([method, url], send) => {
      if (method !== 'PUT' || !url.pathname.includes('/envelopes/')) return send()
      if (isDone) await send()
      throw new TypeError('The line broke.')
    })
    expect((await w.connector.write(call)).kind).toBe('not_known')
    await meanwhile()
    w.onTheWay(async ([method, url], send) => { await then(`${method} ${url.pathname.split('/').at(-1)}`); return send() })
    return w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })
  }
  test('a draft whose answer was lost does not stay among the drafts', async () => {
    w.onTheWay(async ([method], send) => { const answer = await send(); if (method === 'POST') throw new TypeError('The line broke.'); return answer })
    const { call, written } = w.callOf('send-for-signing', order())
    expect((await w.connector.write(call)).kind).not.toBe('done')
    const [first] = w.all('Contract 1')
    expect([first!.is_deleted, written()]).toMatchObject([true, { gone: [first!.id] }])
  })
  test('somebody signs before the next try: it is not sent again', async () => {
    const paths: string[] = []
    expect(await again(true, () => w.tell('sign', { envelope: 'Contract 1', who: KIM.mail }), async (path) => { paths.push(path) })).toMatchObject({ kind: 'done' })
    expect(paths).toEqual([`GET ${w.at('Contract 1').id}`])
    expect([w.at('Contract 1').state, w.mails('Contract 1')]).toEqual(['completed', [KIM.mail]])
  })
  test('somebody voids it before the next try: it is not sent again', async () => {
    expect(await again(true, () => w.tell('void', { envelope: 'Contract 1', reason: 'By hand' }))).toMatchObject({ kind: 'done' })
    expect([w.at('Contract 1').state, w.mails('Contract 1')]).toEqual(['voided', [KIM.mail]])
  })
  test('the sending of the first try arrives between the look and the second one', async () => {
    const outcome = await again(false, async () => {}, async (path) => { if (path.startsWith('PUT')) await w.tell('send', { envelope: 'Contract 1' }) })
    expect([outcome.kind, w.mails('Contract 1'), w.at('Contract 1').is_deleted]).toEqual(['done', [KIM.mail], false])
  })
  test('the draft is gone at the next try: it is no second envelope, and the answer says it', async () => {
    const { call, written } = w.callOf('send-for-signing', order())
    w.onTheWay(async ([method, url], send) => { if (method === 'PUT' && url.pathname.includes('/envelopes/')) throw new TypeError('The line broke.'); return send() })
    await w.connector.write(call)
    w.onTheWay(async ([method], send) => (method === 'GET' ? Response.json({ errorCode: 'ENVELOPE_DOES_NOT_EXIST', message: 'It is not there.' }, { status: 404 }) : send()))
    const outcome = await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } }) as any
    expect([outcome.kind, outcome.notes.join(), w.mails('Contract 1'), w.all('Contract 1').length]).toEqual(['done', expect.stringContaining('This envelope is gone'), [], 1])
  })
  test('a draft that was refused is not found again, also when the bin still shows it', async () => {
    await w.tell('account', { credits: 0 })
    const { call, written } = w.callOf('send-for-signing', order())
    expect((await w.connector.write(call)).kind).toBe('refused')
    const [first] = w.all('Contract 1')
    expect([first!.is_deleted, written()]).toMatchObject([true, { gone: [first!.id] }])
    await w.tell('account', { credits: 5 })
    w.onTheWay(async ([, url], send) => {
      if (!url.searchParams.has('transaction_ids')) return send()
      return Response.json({ resultSetSize: '1', envelopes: [{ envelopeId: first!.id, status: 'deleted' }] })
    })
    expect(await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })).toMatchObject({ kind: 'done' })
    expect([w.mails('Contract 1'), w.all('Contract 1').length]).toEqual([[KIM.mail], 2])
  })
  test('too many calls: the draft waits and is sent later', async () => {
    const { call, written } = w.callOf('send-for-signing', order())
    w.onTheWay(async ([method, url], send) => (method === 'PUT' && url.pathname.includes('/envelopes/') ? Response.json({ errorCode: 'HOURLY_APIINVOCATION_LIMIT_EXCEEDED', message: 'Too many.' }, { status: 400, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(w.now().getTime() / 1_000 + 60) } }) : send()))
    expect(await w.connector.write(call)).toMatchObject({ code: 'too_many_calls' })
    expect(w.at('Contract 1')).toMatchObject({ state: 'created', is_deleted: false })
    w.onTheWay((_, send) => send())
    // the pause is over
    w.as(MIA)
    expect(await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })).toMatchObject({ kind: 'done' })
    expect([w.mails('Contract 1'), w.all('Contract 1').length]).toEqual([[KIM.mail], 1])
  })
  test('one that a person has sent by hand counts before a second draft', async () => {
    const { call } = w.callOf('send-for-signing', order())
    // two drafts: the first one was made and the search did not show it yet
    await w.connector.write(call)
    const sentOne = w.at('Contract 1')
    w.onTheWay(async ([, url], send) => (url.searchParams.has('transaction_ids') ? Response.json({ resultSetSize: '2', envelopes: [{ envelopeId: id(DRAFT), status: 'created' }, { envelopeId: sentOne.id, status: 'sent' }] }) : send()))
    expect(await w.connector.write({ ...call, memory: { ...call.memory!, known: { begun: true } } })).toMatchObject({ kind: 'done', output: { envelope: sentOne.id } })
    expect([w.mails('Contract 1').length, w.at(DRAFT).state]).toEqual([1, 'created'])
  })
})

describe('templates', () => {
  const people: JsonObject[] = [{ role: 'customer', ...KIM }, { role: 'Accounting', name: 'Eddie Editor', mail: EDDIE }]
  const send = (more: JsonObject = {}) => w.ask('send-template', { template: 'Service contract', people, ...more })
  const choices = async () => { const found = await w.connector.choices('office', 'desk', null, { of: 'template', within: {} }) as any; return found.found }
  test('are found by a word, and only those that the account sees', async () => {
    expect((await w.out('find-templates')).map((one: any) => one.name)).toEqual(['NDA', 'Service contract'])
    expect(await w.out('find-templates', { words: 'service' })).toMatchObject([{ name: 'Service contract', about: 'With a customer', subject: 'Your service contract', changedAt: expect.any(String) }])
    expect(await w.out('find-templates', { words: 'x' })).toEqual([])
    expect(await choices()).toMatchObject([{ value: 'NDA', title: 'NDA' }, { value: 'Service contract', about: 'With a customer' }])
  })
  test('say which roles and fields they have', async () => {
    const template = await w.out('read-template', { template: 'service CONTRACT' })
    expect(template).toMatchObject({
      name: 'Service contract', message: 'Please sign the contract.', documents: ['Service contract.pdf'],
      roles: [{ role: 'Customer', does: 'signs', turn: 1, name: null, mail: null }, { role: 'Sales', turn: 2, name: 'Olivia Owner', mail: OLIVIA }, { role: 'Accounting', does: 'gets_a_copy', turn: 3 }],
    })
    expect(template.fields.map((one: any) => [one.field, one.kind, one.isNeeded, one.choices])).toEqual([['Company', 'text', true, []], ['Address', 'text', false, []], ['Monthly price', 'number', true, []], ['Term', 'choice', true, ['12 months', '24 months']], ['Weekend service', 'yes_no', true, []]])
    expect(await w.out('read-template', { template: template.template })).toEqual(template)
    expect(await w.ask('read-template', { template: 'Board resolution' })).toMatchObject(refused('There is no template "Board resolution"'))
  })
  test('are sent with the people and the values of the call', async () => {
    const fields: JsonObject[] = [{ field: 'company', value: 'Kunde GmbH' }, { field: 'Term', value: '24 months' }, { field: 'Weekend service', value: 'true' }, { field: 'Monthly price', value: '1200', role: 'Customer' }]
    const { output: { envelope } } = (await send({ fields, subject: 'Contract with Kunde', message: 'Hello', expiresAfterDays: 7 })) as any
    expect(w.at(envelope)).toMatchObject({
      state: 'sent', subject: 'Contract with Kunde', text: 'Hello', notification: { expirations: { expireAfter: '7' } }, people: [{ name: 'Kim Kunde', email: KIM.mail, role: 'Customer' }, { email: OLIVIA, role: 'Sales' }, { email: EDDIE, role: 'Accounting' }],
    })
    const { textTabs, numberTabs, listTabs, checkboxTabs } = w.at(envelope).people[0]!.tabs
    expect([textTabs![0], numberTabs![0].value, listTabs![0].value, checkboxTabs![0].selected]).toEqual([{ label: 'Company', value: 'Kunde GmbH' }, '1200', '24', 'true'])
    expect(w.mails('Contract with Kunde')).toEqual([KIM.mail])
  })
  test('that do not fit are refused before anything is made', async () => {
    const before = w.state().envelopes.length
    const wrong: Array<[JsonObject, string]> = [
      [{ people: people.slice(0, 1) }, 'Nobody has the role "Accounting"'], [{ people: [...people, { role: 'Buyer', ...KIM }] }, 'has no role "Buyer". It has "Customer", "Sales", "Accounting"'], [{ people: [...people, { role: 'Customer', name: 'Otto', mail: 'otto@northwind.test' }] }, 'can have one person'],
      [{ fields: [{ field: 'Price', value: '1' }] }, 'has no field "Price"'], [{ fields: [{ field: 'Company', value: 'x', role: 'Sales' }] }, 'of the role "Sales"'], [{ fields: [{ field: 'Term', value: '36 months' }] }, 'It has "12 months", "24 months"'],
      [{ fields: [{ field: 'Weekend service', value: 'maybe' }] }, '"true" or "false"'], [{ fields: [{ field: 'Company', value: 'a' }, { field: 'COMPANY', value: 'b' }] }, 'has two values'], [{ template: 'NDA', people: [{ role: 'Partner', ...KIM }] }, 'no subject'], [{ template: 'Contract' }, 'There is no template "Contract"'],
    ]
    for (const [more, message] of wrong) expect([more, await send(more)]).toMatchObject([more, notSent(message)])
    expect(w.state().envelopes.length).toBe(before)
    expect(await w.ask('send-template', { template: 'NDA', people: [{ role: 'Partner', ...KIM }], subject: 'NDA with Kunde' })).toMatchObject({ kind: 'done' })
  })
  test('two with the same name are told apart by their numbers', async () => {
    const all = w.state().templates.slice(0, 2)
    w.onTheWay(async () => Response.json({ resultSetSize: '2', envelopeTemplates: all.map((one) => ({ templateId: one.id, name: 'Same' })) }))
    expect(await w.ask('read-template', { template: 'Same' })).toMatchObject(refused('2 templates are called "Same"'))
    expect((await choices()).map((one: any) => /^[0-9a-f-]{36}$/.test(one.value))).toEqual([true, true])
    // the search finds a word anywhere in a name, and a name means the whole of it
    w.onTheWay(async ([, url], send) => (url.pathname.endsWith('/templates') ? Response.json({ resultSetSize: '2', envelopeTemplates: all.map((one, index) => ({ templateId: one.id, name: ['NDA for partners', 'nda'][index] })) }) : send()))
    expect(await w.out('read-template', { template: 'NDA' })).toMatchObject({ template: all[1]!.id })
    expect(await w.ask('read-template', { template: 'partners' })).toMatchObject({ kind: 'refused' })
  })
})

describe('voiding', () => {
  test('takes it back from everybody, with the reason', async () => {
    expect(await w.out('void-envelope', { envelope: id(OPEN), reason: 'Wrong price' })).toEqual({ envelope: id(OPEN) })
    expect(w.at(OPEN)).toMatchObject({ state: 'voided', void_reason: 'Wrong price' })
    const { envelope } = await w.out('send-for-signing', order())
    await w.out('void-envelope', { envelope })
    expect(w.at(envelope).void_reason).toBe('The sender has taken it back.')
  })
  test('is too late for what is over, and says it', async () => {
    for (const [subject, message] of [[DONE, 'All have signed'], [NO, 'has declined'], [VOID, 'was voided before'], [DRAFT, 'is a draft']] as const) expect(await w.ask('void-envelope', { envelope: id(subject) })).toMatchObject(notSent(message))
    // it can be over between the look and the voiding
    w.onTheWay(async ([method], send) => { if (method === 'PUT') await w.tell('sign', { envelope: OPEN, who: KIM.mail }); return send() })
    expect(await w.ask('void-envelope', { envelope: id(OPEN) })).toMatchObject({ message: expect.stringContaining('All have signed') })
    expect(w.at(OPEN).state).toBe('completed')
  })
  test('is done once, whatever happens to the line', async () => {
    await w.broken('void-envelope', async () => ({ envelope: id(OPEN), reason: 'Wrong price' }), (_, where) => expect([where, w.at(OPEN).state, w.mails(`Voided: ${OPEN}`)]).toEqual([where, 'voided', [KIM.mail, EDDIE]]))
  })
  test('is refused while somebody else has it open, and for whoever did not send it', async () => {
    await w.tell('lock', { envelope: OPEN, person: 'olivia' })
    expect(await w.ask('void-envelope', { envelope: id(OPEN) })).toMatchObject(refused('locked by another user', 'server_refused'))
    await w.tell('lock', { envelope: OPEN })
    w.as(EDDIE)
    expect(await w.ask('void-envelope', { envelope: id(OPEN) })).toMatchObject({ code: 'not_allowed' })
    expect(w.at(OPEN).state).toBe('delivered')
  })
})

describe('what is finished', () => {
  const MINUTE = 60_000
  const asked = async (chosen: JsonObject = {}, minutes = 20, before = 0): Promise<any[]> => {
    const found = await w.connector.happened({ areaId: 'office', connection: 'desk', app: 'docusign', start: 'envelope-finished', version: '1', since: new Date(w.now().getTime() - minutes * MINUTE), until: new Date(w.now().getTime() - before * MINUTE), chosen })
    if (!found.ok) throw new Error(`${found.code}: ${found.message}`)
    expect(found.unread).toBe(0)
    return found.entries.map(({ output }) => output)
  }
  const three = async () => {
    const all: string[] = []
    for (const subject of ['One', 'Two', 'Three', 'Four']) all.push((await w.out('send-for-signing', order({ subject }))).envelope)
    w.later(MINUTE)
    await w.tell('sign', { envelope: all[0]!, who: KIM.mail })
    await w.tell('decline', { envelope: all[1]!, who: KIM.mail, reason: 'Too expensive' })
    await w.tell('void', { envelope: all[2]!, reason: 'Envelope has expired.' })
    w.later(MINUTE)
    return all
  }
  test('starts once for each that is over, however it ended', async () => {
    const [one, two, three_] = await three()
    const at = '2027-03-22T09:01:00Z'
    expect((await asked()).toSorted((a, b) => a.state.localeCompare(b.state))).toMatchObject([{ envelope: one, subject: 'One', state: 'completed', at, reason: null }, { envelope: two, state: 'declined', at, reason: 'Too expensive' }, { envelope: three_, state: 'voided', at, reason: 'Envelope has expired.' }])
    expect((await asked({ state: 'declined' })).map((each) => each.subject)).toEqual(['Two'])
    // what was over before is old, and what is asked for again later is none
    expect(await asked({}, 0.5)).toEqual([])
    // what came after the time asked for is the next question's
    expect(await asked({}, 20, 1.5)).toEqual([])
    w.later(30 * MINUTE)
    expect(await asked()).toEqual([])
  })
  test('is told at once by an event that is signed, and by no other', async () => {
    const found: EventFound[] = []
    const events = new AppEvents({
      now: w.now, secretOf: () => Promise.reject(new Error('Not asked for')), eventSecretsOf: () => [() => Promise.resolve([DEV_DOCUSIGN.hmacKey])], accountOf: () => Promise.reject(new Error('Not asked for')), fetch,
      connectionsIn: async () => [{ name: 'desk', settings: w.allSettings(), secret: 'desk' }],
    })
    const waiting: WaitingStart[] = [{ trigger: 'p.w.signed', connection: 'desk', app: 'docusign', start: 'envelope-finished', version: '1', chosen: {} }]
    const server = Bun.serve({ port: 0, async fetch(request) {
      const body = new Uint8Array(await request.arrayBuffer())
      found.push(await events.read('office', 'desk', { headerOf: (name) => request.headers.get(name), body, address: 'http://127.0.0.1/x' }, waiting))
      return new Response(null, { status: found.at(-1)!.kind === 'proven' ? 200 : 401 })
    } })
    const comes = async (count: number) => { for (let i = 0; i < 150 && found.length < count; i++) await Bun.sleep(20); return found.slice(count - 1) }
    try {
      await w.tell('connect', { request_url: `http://127.0.0.1:${server.port}/hook` })
      // that somebody has looked at it is an event too, and starts nothing
      const { envelope } = await w.out('send-for-signing', order())
      expect(await comes(1)).toMatchObject([{ kind: 'proven', found: [] }])
      await w.tell('sign', { envelope, who: KIM.mail })
      expect((await comes(3)).at(-1)).toMatchObject({ kind: 'proven', found: [{ trigger: 'p.w.signed', entry: null }] })
      const before = found.length
      await w.tell('connect', { request_url: `http://127.0.0.1:${server.port}/hook`, key: 'the key of another account' })
      await w.tell('void', { envelope: OPEN, reason: 'x' })
      expect((await comes(before + 1)).at(-1)!.kind).not.toBe('proven')
    } finally {
      server.stop(true)
    }
  })
})

test('what Docusign says in its own words is understood', async () => {
  const says = async (status: number, errorCode: string) => { w.as(MIA); w.onTheWay(async () => Response.json({ errorCode, message: `About ${errorCode}` }, { status })); return ((await w.ask('read-envelope', { envelope: DEV_DOCUSIGN.account })) as any).code }
  expect([await says(401, 'AUTHORIZATION_INVALID_TOKEN'), await says(401, 'USER_DOES_NOT_BELONG_TO_SPECIFIED_ACCOUNT'), await says(400, 'USER_LACKS_PERMISSIONS'), await says(400, 'ENVELOPE_DOES_NOT_EXIST'), await says(400, 'BURST_APIINVOCATION_LIMIT_EXCEEDED'), await says(444, 'NONE'), await says(400, 'SOMETHING_NEW')])
    .toEqual(['sign_in_needed', 'not_allowed', 'not_allowed', 'not_found', 'too_many_calls', 'too_many_calls', 'server_refused'])
})
