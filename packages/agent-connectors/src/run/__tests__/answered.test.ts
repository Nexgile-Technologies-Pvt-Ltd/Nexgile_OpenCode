/** Whether a colleague has answered the customer already: what counts in each system, and what does not. */
import { describe, expect, test } from 'bun:test'
import { APPS } from '../../all/index.ts'
import type { Json, JsonObject } from '../../json.ts'
import { attemptOf } from '../../testing/index.ts'
import { ANSWERED, type AnsweredThere, type WrittenByUs } from '../index.ts'
import type { RecordKind } from '../fields.ts'
import { type Answers, answering } from './answering.ts'

const SINCE = '2027-03-30T10:00:00.000Z'
const [BEFORE, AFTER, LATER] = ['2027-03-30T09:59:00Z', '2027-03-30T11:00:00Z', '2027-03-30T11:30:00Z']
const seconds = (at: string): number => Date.parse(at) / 1000
const ATTEMPT = attemptOf(1, '2027-03-30T10:59:30.000Z')
const ours = (more: Partial<WrittenByUs> = {}): WrittenByUs => ({ attempt: ATTEMPT, uuid: 'a5b1c9d0-0000-5000-8000-000000000001', at: '2027-03-30T10:59:30.000Z', input: { text: 'Your refund is on its way.' }, output: {}, ...more })

const kindOf = (kind: string, names: readonly string[], number?: string): RecordKind => ({ kind, title: kind, ...(number && { number }), fields: names.map((name) => ({ name, title: name, type: 'text' })) }) as RecordKind
const KINDS: Readonly<Record<string, RecordKind>> = {
  EmailMessage: kindOf('EmailMessage', ['Id', 'Subject', 'TextBody', 'FromAddress', 'FromName', 'ToAddress', 'CcAddress', 'Incoming', 'HasAttachment', 'MessageDate', 'CreatedDate', 'Status']),
  CaseComment: kindOf('CaseComment', ['Id', 'CommentBody', 'IsPublished', 'CreatedDate']),
  Case: kindOf('Case', ['Id', 'Subject', 'SuppliedEmail']),
  Contact: kindOf('Contact', ['Email']),
  emails: kindOf('emails', ['description', 'sender', 'torecipients', 'senton', 'createdon'], 'activityid'),
  contacts: kindOf('contacts', ['emailaddress1', 'donotemail'], 'contactid'),
}
async function look(system: string, input: JsonObject, answers: Answers, { by = [], name = 'answered-since', since = SINCE }: { by?: WrittenByUs[]; name?: string; since?: string } = {}): Promise<AnsweredThere & { asked: string[] }> {
  const parts = answering(input, answers, { at: '2027-03-30T12:00:00.000Z', fields: async (kind) => KINDS[kind]!, me: async () => '17841400000000000', since, ours: by } as Parameters<typeof answering>[2])
  const found = await ANSWERED[system]![name]!(parts as never)
  return { ...found, asked: parts.asked.map(({ method, path }) => `${method} ${path}`) }
}
const who = ({ answers }: AnsweredThere): Array<[string, string | null, string]> => answers.map(({ message, by, text }) => [message, by, text])

describe('Zendesk', () => {
  const comment = (id: number, by: number, more: JsonObject = {}): JsonObject => ({ id, author_id: by, public: true, plain_body: `Words ${id}`, created_at: AFTER, audit_id: id + 1000, via: { channel: 'web' }, ...more })
  const users = [{ id: 1, name: 'Kim Example', role: 'end-user' }, { id: 7, name: 'Anna Agent', role: 'agent' }]
  const answers = (comments: JsonObject[], more: Answers = {}): Answers => ({ '/tickets/{ticket}/comments': { comments, users, meta: { has_more: false } }, '/tickets/{ticket}/audits': { audits: [{ id: 1002, created_at: AFTER, metadata: { custom: { nexgile_attempt: ATTEMPT } } }, { id: 1003, created_at: AFTER, metadata: { custom: { nexgile_attempt: 'of another run' } } }], meta: { has_more: false } }, ...more })

  test('a colleague who has written since counts, and nothing else', async () => {
    const found = await look('zendesk', { ticket: '42', text: 'x' }, answers([
      comment(1, 7), comment(2, 1), comment(3, 7, { public: false }), comment(4, 7, { created_at: BEFORE }), comment(5, 7, { via: { channel: 'rule' } }), comment(6, 7, { created_at: LATER }),
    ]))
    expect(found.conversation).toBe('42')
    expect(who(found)).toEqual([['6', 'Anna Agent', 'Words 6'], ['1', 'Anna Agent', 'Words 1']])
    expect(found.answers[0]!.at).toBe('2027-03-30T11:30:00.000Z')
    // what nobody has to know is not asked for
    expect(found.asked).toEqual(['GET /tickets/{ticket}/comments'])
  })
  test('our own answer is known by its number, also one that a macro has written, and that of another run counts', async () => {
    const found = await look('zendesk', { ticket: '42', text: 'x' }, answers([comment(2, 7), comment(3, 7)]), { by: [ours({ input: { ticket: '42', macro: '9' } })] })
    expect(who(found)).toEqual([['3', 'Anna Agent', 'Words 3']])
  })
  test('without the people beside the comments, whoever has asked or stands in copy is no colleague', async () => {
    const found = await look('zendesk', { ticket: '42' }, answers([comment(1, 7), comment(2, 1), comment(3, 5)], {
      '/tickets/{ticket}/comments': { comments: [comment(1, 7), comment(2, 1), comment(3, 5)], meta: { has_more: false } }, '/tickets/{ticket}': { ticket: { requester_id: 1, email_cc_ids: [5] } },
    }))
    expect(who(found)).toEqual([['1', null, 'Words 1']])
  })
  test('goes back only as far as it has to', async () => {
    let pages = 0
    const found = await look('zendesk', { ticket: '42' }, answers([], { '/tickets/{ticket}/comments': ({ query }) => { pages++; return query['page[after]'] === undefined ? { comments: [comment(9, 7, { created_at: LATER })], users, meta: { has_more: true, after_cursor: 'two' } } : { comments: [comment(8, 7), comment(7, 7, { created_at: BEFORE })], users, meta: { has_more: true, after_cursor: 'three' } } } }))
    expect([pages, who(found).map(([id]) => id)]).toEqual([2, ['9', '8']])
  })
})

describe('Freshdesk', () => {
  const message = (id: number, more: JsonObject = {}): JsonObject => ({ id, body_text: `Words ${id}`, created_at: AFTER, private: false, incoming: false, user_id: 7, source: 0, ...more })
  const answers = (all: JsonObject[]): Answers => ({ '/tickets/{ticket}/conversations': all, '/agents/{agent}': { contact: { name: 'Anna Agent' } } })
  test('a public answer of a colleague counts, and no note, no customer, and no mail that was passed on', async () => {
    const found = await look('freshdesk', { ticket: '42', text: 'x' }, answers([message(1, { created_at: BEFORE }), message(2, { private: true }), message(3, { incoming: true }), message(4, { source: 8 }), message(5)]))
    expect(who(found)).toEqual([['5', 'Anna Agent', 'Words 5']])
  })
  test('our own is known by the number that we got for it, or by its words', async () => {
    const all = answers([message(5), message(6, { body_text: 'Your  refund is on its way.\n\nSent from support' }), message(7)])
    expect(who(await look('freshdesk', { ticket: '42' }, all, { by: [ours({ output: { message: '5' }, input: {} }), ours()] }))).toEqual([['7', 'Anna Agent', 'Words 7']])
    // the same words long before our answer are those of somebody else
    expect(who(await look('freshdesk', { ticket: '42' }, all, { by: [ours({ at: '2027-03-30T11:20:00.000Z' })] })).map(([id]) => id)).toContain('6')
  })
  test('nothing new asks nobody for a name', async () => {
    expect((await look('freshdesk', { ticket: '42' }, answers([message(1, { created_at: BEFORE })]))).asked).toEqual(['GET /tickets/{ticket}/conversations'])
  })
})

describe('Intercom', () => {
  const part = (id: string, type: string, more: JsonObject = {}): JsonObject => ({ id, part_type: 'comment', body: `<p>Words ${id}</p>`, created_at: seconds(AFTER), author: { type, id: '7', name: 'Anna Agent' }, ...more })
  const all = [
    part('a', 'admin'), part('b', 'user'), part('c', 'admin', { part_type: 'note' }), part('d', 'admin', { part_type: 'note_and_reopen' }), part('e', 'admin', { created_at: seconds(BEFORE) }), part('f', 'bot'),
    part('g', 'bot', { author: { type: 'bot', id: '9', name: 'Helper', is_ai_answer: true }, created_at: seconds(LATER) }), part('h', 'admin', { part_type: 'assignment', body: null }),
  ]
  test('a colleague and its own agent have answered, a note and a word of its bot are none', async () => {
    const found = await look('intercom', { conversation: '99', text: 'x' }, { '/conversations/{conversation}': { conversation_parts: { conversation_parts: all } } })
    expect([found.conversation, who(found)]).toEqual(['99', [['g', 'Helper', 'Words g'], ['a', 'Anna Agent', 'Words a']]])
  })
  test('the same on a ticket', async () => {
    const found = await look('intercom', { ticket: '12', text: 'x' }, { '/tickets/{ticket}': { ticket_parts: { ticket_parts: all.slice(0, 3) } } }, { name: 'ticket-answered-since' })
    expect([found.conversation, who(found)]).toEqual(['12', [['a', 'Anna Agent', 'Words a']]])
  })
})

describe('HubSpot', () => {
  const message = (id: string, more: JsonObject = {}): JsonObject => ({ id, conversationsThreadId: '5', type: 'MESSAGE', createdAt: AFTER, text: `Words ${id}`, direction: 'OUTGOING', senders: [{ actorId: 'A-7', name: 'Anna Agent' }], ...more })
  const answers = (results: JsonObject[]): Answers => ({ '/conversations/conversations/2026-09/threads': { results: [{ id: '5' }, { id: '6', spam: true }] }, '/conversations/conversations/2026-09/threads/{thread}/messages': { results } })
  test('an outgoing message counts, whoever has sent it, and a welcome of HubSpot, a comment and one that did not go out do not', async () => {
    const found = await look('hubspot', { ticket: '42', text: 'x' }, answers([
      message('1'), message('2', { direction: 'INCOMING' }), message('3', { type: 'COMMENT' }), message('4', { senders: [{ actorId: 'S-hubspot', name: 'HubSpot' }] }), message('5', { status: { statusType: 'FAILED' } }),
      message('6', { senders: [{ actorId: 'I-77' }], createdAt: LATER }), message('7', { createdAt: BEFORE }), message('8', { text: 'Your refund is on its way.' }),
    ]), { by: [ours()] })
    expect(who(found)).toEqual([['6', null, 'Words 6'], ['1', 'Anna Agent', 'Words 1']])
  })
})

describe('Salesforce', () => {
  const CASE = '500000000000001AAA'
  const mail = (Id: string, more: JsonObject = {}): JsonObject => ({ Id, TextBody: `Words ${Id}`, ToAddress: 'kim@northwind.test', CcAddress: null, Incoming: false, CreatedDate: AFTER, MessageDate: AFTER, FromName: 'Support', Status: '3', CreatedBy: { Name: 'Anna Agent' }, ...more })
  const answers = (mails: JsonObject[], comments: JsonObject[] = [], asked: string[] = []): Answers => ({
    '/query': ({ query }) => {
      const question = String(query.q)
      asked.push(question)
      return { records: question.includes('FROM EmailMessage') ? mails : question.includes('FROM CaseComment') ? comments : [{ Id: CASE, Subject: 'Invoice', SuppliedEmail: 'Kim@Northwind.test' }] }
    },
  })
  test('a mail to the customer counts, and a draft and a mail to somebody else do not', async () => {
    const asked: string[] = []
    const found = await look('salesforce', { case: CASE, text: 'x' }, answers([
      mail('1'), mail('2', { Status: '5' }), mail('3', { ToAddress: 'partner@other.test' }), mail('4', { ToAddress: 'x@other.test', CcAddress: 'a@other.test; KIM@northwind.test' }), mail('5', { TextBody: 'Your refund is on its way.\n\nref:_00D_:ref' }),
      // begun before, and sent since; and one that was sent before, which somebody has only opened since
      mail('6', { CreatedDate: BEFORE, MessageDate: LATER }), mail('7', { CreatedDate: BEFORE, MessageDate: BEFORE }),
    ], [{ Id: '8', CommentBody: 'Done.', CreatedDate: AFTER, CreatedBy: { Name: 'Ben Desk' } }], asked), { by: [ours()] })
    expect(who(found)).toEqual([['6', 'Anna Agent', 'Words 6'], ['1', 'Anna Agent', 'Words 1'], ['4', 'Anna Agent', 'Words 4'], ['8', 'Ben Desk', 'Done.']])
    expect(asked.find((one) => one.includes('EmailMessage'))).toContain('LastModifiedDate >= 2027-03-30T10:00:00Z')
    expect(asked.find((one) => one.includes('CaseComment'))).toContain("IsPublished = true AND CreatedBy.UserType = 'Standard'")
  })
})

describe('Dynamics 365', () => {
  const [CASE, KIM] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
  const WORDS = '@OData.Community.Display.V1.FormattedValue'
  const mail = (id: string, more: JsonObject = {}): JsonObject => ({ activityid: id, description: `<p>Words ${id}</p>`, torecipients: 'kim@northwind.test;', createdon: AFTER, [`_createdby_value${WORDS}`]: 'Anna Agent', ...more })
  test('a mail that has gone out to the customer counts', async () => {
    let filter = ''
    const found = await look('dynamics', { case: CASE, text: 'x' }, {
      '/incidents({id})': { title: 'Invoice', _customerid_value: KIM, '_customerid_value@Microsoft.Dynamics.CRM.lookuplogicalname': 'contact' }, '/{set}({id})': { emailaddress1: 'kim@northwind.test' },
      '/{set}': ({ query }) => { filter = String(query.$filter); return { value: [mail('1'), mail('2', { torecipients: 'other@partner.test;' }), mail('3', { createdon: BEFORE, senton: LATER }), mail('4', { createdon: BEFORE }), mail('5', { description: 'Your refund is on its way.' })] } },
    }, { by: [ours()] })
    expect(who(found)).toEqual([['3', 'Anna Agent', 'Words 3'], ['1', 'Anna Agent', 'Words 1']])
    expect(filter).toContain('statecode eq 1 and directioncode eq true and modifiedon ge 2027-03-30T10:00:00Z')
  })
})

describe('Gmail', () => {
  const head = (lines: Record<string, string>) => ({ headers: Object.entries(lines).map(([name, value]) => ({ name, value })) })
  const mail = (id: string, from: string, to: string, { at = AFTER, labels = ['INBOX'], more = {} }: { at?: string; labels?: string[]; more?: Record<string, string> } = {}): JsonObject =>
    ({ id, threadId: 't1', labelIds: labels, snippet: `Words ${id}`, internalDate: String(Date.parse(at)), payload: head({ From: from, To: to, ...more }) })
  const SENT = { labels: ['SENT'] }
  const answers = (messages: JsonObject[], own = 'support@acme.test'): Answers => ({ '/users/me/messages/{id}': { id: 'm1', threadId: 't1' }, '/users/me/threads/{thread}': { messages }, '/users/me/profile': { emailAddress: own } })
  const INPUT = { mail: 'm1', to: ['Kim@northwind.test'], text: 'x' }
  test('what this mailbox has sent counts, and a colleague who has answered from an own address', async () => {
    const found = await look('google-workspace', INPUT, answers([
      mail('m1', 'Kim <kim@northwind.test>', 'support@acme.test', { at: BEFORE }), mail('m2', 'Support <support@acme.test>', 'kim@northwind.test', SENT), mail('m3', 'Anna Agent <anna@acme.test>', 'Kim <KIM@northwind.test>', { at: LATER }),
      mail('m4', 'anna@acme.test', 'ben@acme.test'), mail('m5', 'bob@northwind.test', 'kim@northwind.test'), mail('m6', 'partner@other.test', 'kim@northwind.test'), mail('m7', 'kim@northwind.test', 'support@acme.test'),
      mail('m8', 'support@acme.test', 'kim@northwind.test', { labels: ['DRAFT'] }),
      // somebody who is away has answered by a program
      mail('m9', 'support@acme.test', 'kim@northwind.test', { ...SENT, more: { 'Auto-Submitted': 'auto-replied' } }),
    ]))
    expect([found.conversation, who(found)]).toEqual(['t1', [['m3', 'Anna Agent', 'Words m3'], ['m2', 'Support', 'Words m2']]])
  })
  test('our own is known by its number in the head, and that of another run counts', async () => {
    const found = await look('google-workspace', INPUT, answers([mail('m2', 'support@acme.test', 'kim@northwind.test', { ...SENT, more: { 'X-Nexgile-Call': ours().uuid } }), mail('m3', 'support@acme.test', 'kim@northwind.test', { ...SENT, more: { 'X-Nexgile-Call': 'another' } })]), { by: [ours()] })
    expect(who(found).map(([id]) => id)).toEqual(['m3'])
  })
  test('an address that everybody can have names no company, and neither does one that the customer has too', async () => {
    const other = mail('m3', 'somebody@gmail.com', 'kim@northwind.test')
    expect(who(await look('google-workspace', INPUT, answers([other], 'shop@gmail.com')))).toEqual([])
    expect(who(await look('google-workspace', { ...INPUT, to: ['kim@acme.test'] }, answers([mail('m3', 'ben@acme.test', 'kim@acme.test')])))).toEqual([])
  })
  test('nobody asks for the own address when nothing depends on it', async () => {
    expect((await look('google-workspace', INPUT, answers([mail('m2', 'support@acme.test', 'kim@northwind.test', SENT)]))).asked).toEqual(['GET /users/me/messages/{id}', 'GET /users/me/threads/{thread}'])
  })
})

describe('Outlook', () => {
  const some = (address: string, name?: string) => ({ emailAddress: { address, ...(name && { name }) } })
  const mail = (id: string, from: [string, string?], to: string, more: JsonObject = {}): JsonObject => ({ id, conversationId: 'talk', from: some(...from), toRecipients: [some(to)], receivedDateTime: AFTER, parentFolderId: 'inbox-1', bodyPreview: `Words  ${id}`, isDraft: false, ...more })
  const answers = (value: JsonObject[]): Answers => ({ '/me/messages/{mail}': { conversationId: 'talk' }, '/me/messages': { value }, '/me/mailFolders/sentitems': { id: 'sent-1' }, '/me': { mail: 'support@acme.test' } })
  const INPUT = { mail: 'm1', to: ['kim@northwind.test'], text: 'x' }
  test('what stands among the sent mails counts, and a colleague with an own address', async () => {
    const found = await look('microsoft-365', INPUT, answers([
      mail('m2', ['support@acme.test', 'Support'], 'kim@northwind.test', { parentFolderId: 'sent-1' }), mail('m3', ['anna@acme.test', 'Anna Agent'], 'kim@northwind.test', { receivedDateTime: LATER }), mail('m4', ['support@acme.test'], 'kim@northwind.test', { isDraft: true }),
      mail('m5', ['kim@northwind.test'], 'support@acme.test'), mail('m6', ['support@acme.test'], 'kim@northwind.test', { parentFolderId: 'sent-1', receivedDateTime: BEFORE }), mail('m7', ['anna@acme.test'], 'kim@northwind.test', { internetMessageHeaders: [{ name: 'Auto-Submitted', value: 'auto-replied' }] }),
    ]))
    expect([found.conversation, who(found)]).toEqual(['talk', [['m3', 'Anna Agent', 'Words m3'], ['m2', 'Support', 'Words m2']]])
  })
  test('our own mail keeps the number of its draft', async () => {
    const found = await look('microsoft-365', INPUT, answers([mail('m2', ['support@acme.test'], 'kim@northwind.test', { parentFolderId: 'sent-1' })]), { by: [ours({ output: { mail: 'm2', conversation: 'talk' }, input: {} })] })
    expect(found.answers).toEqual([])
  })
  test('with nothing new, nobody asks for a folder', async () => {
    expect((await look('microsoft-365', INPUT, answers([mail('m1', ['kim@northwind.test'], 'support@acme.test', { receivedDateTime: BEFORE })]))).asked).toEqual(['GET /me/messages/{mail}', 'GET /me/messages'])
  })
})

describe('Instagram and Instantly', () => {
  test('a message that somebody has written in the app of Instagram counts', async () => {
    const own = '17841400000000000'
    const talk = { id: 'talk', participants: { data: [{ id: own, username: 'acme' }, { id: '987654321', username: 'kim' }] }, messages: { data: [
      { id: '1', message: 'By hand', from: { id: own }, created_time: '2027-03-30T11:00:00+0000' }, { id: '2', message: 'Hello?', from: { id: '987654321' }, created_time: '2027-03-30T11:10:00+0000' }, { id: '3', message: 'Old', from: { id: own }, created_time: '2027-03-30T09:00:00+0000' },
    ] } }
    expect(who(await look('instagram', { person: '987654321', text: 'x' }, { '/{of}/conversations': { data: [talk] } }))).toEqual([['1', null, 'By hand']])
  })
  test('a mail that somebody has written by hand in the same talk counts, and one of a campaign does not', async () => {
    const mail = (id: string, more: JsonObject = {}): JsonObject => ({ id, thread_id: 'talk', ue_type: 3, from_address_email: 'anna@acme.test', eaccount: 'anna@acme.test', body: { text: `Words ${id}` }, timestamp_email: AFTER, timestamp_created: AFTER, ...more })
    let asked: JsonObject = {}
    const found = await look('instantly', { mail: 'm1', text: 'x' }, { '/emails/{id}': mail('m1', { ue_type: 2, from_address_email: 'kim@northwind.test' }), '/emails': ({ query }) => { asked = query; return { items: [mail('m2'), mail('m3', { ue_type: 1 }), mail('m4', { is_auto_reply: 1 })] } } })
    expect([found.conversation, who(found)]).toEqual(['talk', [['m2', 'anna@acme.test', 'Words m2']]])
    expect(asked).toMatchObject({ search: 'thread:talk', email_type: 'manual' })
  })
})

describe('everywhere', () => {
  test('a long answer is shown as it begins, and of many only the newest ten', async () => {
    const all: JsonObject[] = Array.from({ length: 14 }, (_, at) => ({ id: at, body_text: '😀'.repeat(900), created_at: new Date(Date.parse(AFTER) + at * 60_000).toISOString(), private: false, incoming: false, user_id: null }))
    const { answers } = await look('freshdesk', { ticket: '42' }, { '/tickets/{ticket}/conversations': all as Json })
    expect([answers.length, answers[0]!.message, answers.at(-1)!.message]).toEqual([10, '13', '4'])
    expect(answers[0]!.text.length).toBeLessThanOrEqual(501)
    expect(answers[0]!.text.isWellFormed()).toBe(true)
  })
  test('our own answer with a form is known by its words, however the system writes them, and also by a beginning of them', async () => {
    const text = '## Your refund\n\n**129 euros** are on their way:\n\n1. Look at [your account](https://shop.test/me)\n2. Write when nothing has come by Friday, and we ask the bank for it at once.'
    const plain = 'Your refund 129 euros are on their way: Look at your account Write when nothing has come by Friday, and we ask the bank for it at once.'
    const found = (words: string, more: JsonObject) => look('freshdesk', { ticket: '42' }, { '/tickets/{ticket}/conversations': [{ id: 1, body_text: words, created_at: AFTER, private: false, incoming: false, user_id: null }] }, { by: [ours({ input: { text, ...more } })] })
    for (const words of [`${plain}\n-- \nFabrikam`, plain.slice(0, 130)]) expect((await found(words, { marked: true })).answers).toEqual([])
    // somebody else has said nearly the same
    expect((await found(plain.replace('129', '192'), { marked: true })).answers).toHaveLength(1)
    // without a form every sign has gone out, so this is not ours
    expect((await found(plain, {})).answers).toHaveLength(1)
    expect((await found(text, {})).answers).toEqual([])
  })
  test('an action says it in each of its versions, so that it holds for a release of before too', () => {
    const all = Object.values(APPS).flatMap((app) => Object.entries(app.actions).filter(([, { answered }]) => answered).map(([id, { answered }]) => ({ app: app.id, id, answered, older: (app.older?.[id] ?? []).map((one) => one.answered) })))
    expect(new Set(all.map(({ app }) => app)).size).toBe(10)
    for (const { app, id, answered, older } of all) expect({ app, id, older }).toEqual({ app, id, older: older.map(() => answered) })
    expect(all.flatMap(({ older }) => older).length).toBeGreaterThan(8)
  })
  test('what came at the very moment of the beginning has begun it, and is none', async () => {
    expect((await look('freshdesk', { ticket: '42' }, { '/tickets/{ticket}/conversations': [{ id: 1, body_text: 'x', created_at: SINCE, private: false, incoming: false, user_id: null }] })).answers).toEqual([])
  })
})
