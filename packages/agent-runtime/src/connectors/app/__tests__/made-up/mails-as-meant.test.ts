/**
 * What an agent writes in Markdown goes out as a mail, an answer or a message with a form, and the same words without signs stand beside it. A text that nobody
 * called Markdown stays as it was typed.
 */
import { describe, expect, test } from 'bun:test'
import { DEV_ENTRA, DEV_SLACK_APP, PEOPLE, slackUser } from '../../../../../../../infra/dev/fake-apps.ts'
import { idOf } from '../../../../../../../infra/dev/fake-apps/core.ts'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import { DEV_DYNAMICS } from '../../../../../../../infra/dev/fake-apps/dynamics.ts'
import { instantlyKey } from '../../../../../../../infra/dev/fake-apps/instantly.ts'
import { DEV_SALESFORCE } from '../../../../../../../infra/dev/fake-apps/salesforce.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { EDDIE, googleWorld } from './google-world.ts'
import { microsoftWorld, OTTO } from './microsoft-world.ts'
import { madeUpWorld } from './world.ts'

const MARKED = '## Your order\n\nIt **leaves** today, $x^2$ times.\n\n- 2 chairs\n- 1 table\n\n| Part | Price |\n| --- | ---: |\n| Chair | 5 < 6 |\n\nSee [acme.test](https://elsewhere.test/a).'
const WORDS = 'Your order\n\nIt leaves today, x² times.\n\n• 2 chairs\n• 1 table\n\nPart | Price\nChair | 5 < 6\n\nSee acme.test (https://elsewhere.test/a).'
/** Nobody has said that it is Markdown, so it is none. */
const TYPED = 'Dear Kim,\n**5 * 4** = 20 & <b>more</b>\n- yours'

/** The form without what says how it looks. */
const bare = (html: string): string => html.replace(/<(\/?[a-z0-9]+)(?: (?:dir|style)="[^"]*")+>/g, '<$1>')
const FORM = '<h2>Your order</h2><p>It <strong>leaves</strong> today, x<sup>2</sup> times.</p><ul><li>2 chairs</li><li>1 table</li></ul><table><tbody><tr><th>Part</th><th>Price</th></tr>'
  + '<tr><td>Chair</td><td>5 &lt; 6</td></tr></tbody></table><p>See <a href="https://elsewhere.test/a">acme.test</a> (elsewhere.test).</p>'

describe('Gmail', () => {
  const w = googleWorld()
  const mailbox = async (mail: string): Promise<any[]> => {
    const token = await w.google.asService(mail, 'gmail.modify')
    const { messages = [] } = (await w.google.call(token, 'GET', 'gmail.googleapis.com/gmail/v1/users/me/messages')).body as { messages?: Array<{ id: string }> }
    return Promise.all(messages.map(async ({ id }) => (await w.google.call(token, 'GET', `gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`)).body))
  }
  const textIn = (part: any): string => Buffer.from(part.body.data, 'base64url').toString().replaceAll('\r\n', '\n')
  test('a mail has both, and the words come first', async () => {
    await w.out('send-mail', { to: [EDDIE], subject: 'Order', text: MARKED, marked: true })
    const [{ payload }] = await mailbox(EDDIE)
    expect([payload.mimeType, ...payload.parts.map((one: any) => one.mimeType)]).toEqual(['multipart/alternative', 'text/plain', 'text/html'])
    expect(textIn(payload.parts[0])).toBe(WORDS)
    expect(bare(textIn(payload.parts[1]))).toBe(`<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>${FORM}</body></html>`)
  })
  test('beside files, in an answer and in a draft', async () => {
    const files = [w.file('a.pdf', '%PDF-1.4')]
    await w.tell('mail', { to: 'mia', from: 'eddie', subject: 'Order', text: 'When?' })
    const [{ id }] = await mailbox('member@acme.test')
    await w.out('answer-mail', { mail: id, to: [EDDIE], text: MARKED, marked: true, files })
    const [{ payload }] = await mailbox(EDDIE)
    expect(payload.mimeType).toBe('multipart/mixed')
    expect(payload.parts.map((one: any) => one.mimeType)).toEqual(['multipart/alternative', 'application/pdf'])
    expect(payload.parts[0].parts.map(textIn)[0]).toBe(WORDS)
    expect(Buffer.from(textIn(payload.parts[0].parts[1])).toString()).toContain('<strong>leaves</strong>')
    await w.out('draft-mail', { to: [EDDIE], subject: 'Later', text: '**Later**', marked: true })
    expect((await mailbox('member@acme.test')).find((one) => one.labelIds.includes('DRAFT')).payload.mimeType).toBe('multipart/alternative')
  })
  test('without the word, and in the version before, each sign stays', async () => {
    await w.out('send-mail', { to: [EDDIE], subject: 'Order', text: TYPED })
    await w.out('send-mail', { to: [EDDIE], subject: 'Order', text: TYPED, marked: false })
    await w.out('send-mail', { to: [EDDIE], subject: 'Order', text: TYPED }, { operation: { app: 'google-workspace', action: 'send-mail', version: '1' } })
    const all = await mailbox(EDDIE)
    expect(all.map(({ payload }) => [payload.mimeType, textIn(payload).trimEnd()])).toEqual(Array(3).fill(['text/plain', TYPED]))
  })
  test('an empty text, and one that is only signs, are mails too', async () => {
    for (const text of ['', '   ', '***', '#', '|']) expect((await w.ask('send-mail', { to: [EDDIE], subject: 'x', text, marked: true })).kind).toBe('done')
  })
})

describe('Outlook', () => {
  const w = microsoftWorld()
  /** What our side has given as the text of a mail. */
  const given = (): Array<{ contentType: string; content: string }> => {
    const all: Array<{ contentType: string; content: string }> = []
    w.onTheWay(async ([, , { body }], send) => {
      const said = typeof body === 'string' && body.startsWith('{') ? JSON.parse(body) : {}
      for (const one of [said.body, said.message?.body]) if (one) all.push(one)
      return send()
    })
    return all
  }
  const mailTo = async (fields: JsonObject = {}): Promise<{ id: string }> => w.tell('mail', { to: 'mia', from: 'otto', subject: 'Order', text: 'When?', ...fields })
  test('a mail, a draft and the answers', async () => {
    const all = given()
    const { id } = await mailTo()
    for (const [action, input] of [['send-mail', { subject: 'Order', to: [OTTO] }], ['draft-mail', { subject: 'Order', to: [OTTO] }], ['answer-mail', { mail: id, to: [OTTO] }], ['answer-all', { mail: id, to: [OTTO] }]] as Array<[string, JsonObject]>) {
      all.length = 0
      await w.out(action, { ...input, text: MARKED, marked: true })
      expect(all.map(({ contentType, content }) => [contentType, bare(content)])).toEqual([['html', FORM]])
      all.length = 0
      await w.out(action, { ...input, text: TYPED })
      expect(all).toEqual([{ contentType: 'text', content: TYPED }])
    }
  })
  test.each([
    ['words', { text: 'Old\n<b>5 < 6</b>' }, /Old<br>&lt;b&gt;5 &lt; 6&lt;\/b&gt;/],
    ['a page', { html: '<html><body class="x"><p>Old <b>one</b></p></body></html>' }, /<p>Old <b>one<\/b><\/p>/],
  ] as Array<[string, JsonObject, RegExp]>)('handed on above %s', async (_, old, stays) => {
    const { id } = await mailTo(old)
    const all = given()
    await w.out('forward-mail', { mail: id, to: [EDDIE], text: MARKED, marked: true })
    const { contentType, content } = all.at(-1)!
    expect(contentType).toBe('html')
    expect(bare(content)).toContain(`<div>${FORM}</div>`)
    expect(content).toMatch(stays)
    expect(content.indexOf('leaves')).toBeLessThan(content.indexOf('Old'))
    all.length = 0
    await w.out('forward-mail', { mail: id, to: [EDDIE], text: TYPED })
    expect(all.at(-1)!.content).toContain(all.at(-1)!.contentType === 'html' ? '**5 * 4** = 20 &amp; &lt;b&gt;more&lt;/b&gt;' : TYPED)
  })
})

/** A system may write a list with its numbers or without them, and each line on one of its own or not. */
const LONG_AGO = 'Two\n\n- of **them**\n- are\n\n1. the\n2. same'
type Call = (state: any) => [string, JsonObject]
type System = [string, Record<string, unknown>, { answer: Call; note: Call; sent(state: any): any; noted(state: any): string }]
const SYSTEMS: System[] = [
  ['freshdesk', { fields: { site: 'acme' } }, {
    answer: (s) => ['answer-customer', { ticket: String(s.tickets[0].id) }], note: (s) => ['write-note', { ticket: String(s.tickets[0].id) }],
    sent: (s) => s.tickets[0].messages.at(-1).html, noted: (s) => s.tickets[0].messages.at(-1).html,
  }],
  ['hubspot', {}, {
    answer: (s) => ['answer-customer', { ticket: String(s.tickets[0].id) }], note: (s) => ['write-note-on-ticket', { ticket: String(s.tickets[0].id) }],
    sent: (s) => s.mails.at(-1).html, noted: (s) => s.notes.at(-1).hs_note_body,
  }],
  ['dynamics', { fields: { environment: DEV_DYNAMICS.environment, tenant: DEV_DYNAMICS.tenant }, signIn: { area: { client_id: DEV_ENTRA.connections.clientId } } }, {
    answer: (s) => ['answer-case', { case: s.cases[0].id, from: s.queues.Support }], note: (s) => ['write-note', { record: s.cases[0].id }],
    sent: (s) => s.mails.at(-1).text, noted: (s) => s.notes.at(-1).notetext,
  }],
]
describe.each(SYSTEMS)('%s', (app, more, { answer, note, sent, noted }) => {
  let token = ''
  const w = madeUpWorld({ app, service: app as never, secretOf: () => (app === 'dynamics' ? token : deskToken(app as never, 'mia')), person: 'mia', ...more })
  const ready = async () => {
    if (app === 'dynamics') token = (await w.apps.do('dynamics', 'token', { person: 'mia' }) as any).access_token
    w.as('mia')
  }
  test('an answer to the customer, and a note', async () => {
    await ready()
    const [action, input] = answer(w.state())
    await w.done(action, { ...input, text: MARKED, marked: true })
    expect(bare(sent(w.state()))).toBe(FORM)
    const [write, place] = note(w.state())
    await w.done(write, { ...place, text: MARKED, marked: true })
    expect(bare(noted(w.state()))).toBe(FORM)
    await w.done(write, { ...place, text: TYPED })
    expect(noted(w.state())).toContain('**5 * 4** = 20 &amp; &lt;b&gt;more&lt;/b&gt;')
  })
  test('each is found again when the answer to it was lost, and another one is not taken for it', async () => {
    await ready()
    for (const [action, input] of [answer(w.state()), note(w.state())]) {
      w.later(20 * 60_000)
      // Dynamics writes each of them under a number of ours, and looks for nothing
      if (app === 'dynamics') continue
      const wants = w.call(action, { ...input, text: LONG_AGO, marked: true })
      w.later(1_000)
      await w.done(action, { ...input, text: 'Two of them are another', marked: true })
      expect(((await w.connector.findWrite!(wants)) as any)?.kind).not.toBe('found')
      expect((await w.lost(action, { ...input, text: LONG_AGO, marked: true }, { method: 'POST' })).found.kind).toBe('found')
    }
  })
})

describe('Intercom', () => {
  const w = madeUpWorld({ app: 'intercom', service: 'intercom', secretOf: () => deskToken('intercom', 'mia'), person: 'mia', fields: { region: 'api' } })
  const talk = () => w.state().conversations[0]
  test('a note has its form. An answer has the words without signs, because nothing says that the customer sees a form', async () => {
    const conversation = talk().id
    await w.done('answer-customer', { conversation, text: MARKED, marked: true })
    expect(w.state().sent.at(-1).text).toBe(WORDS)
    await w.done('write-note', { conversation, text: MARKED, marked: true })
    expect(talk().messages.at(-1)).toMatchObject({ isPublic: false })
    expect(talk().messages.at(-1).text).toContain('leaves today')
    expect(talk().messages.at(-1).text).not.toContain('**')
    await w.done('answer-customer', { conversation, text: TYPED })
    expect(w.state().sent.at(-1).text).toBe(TYPED)
  })
  test.each(['answer-customer', 'write-note'])('%s is found again when the answer to it was lost', async (action) => {
    expect((await w.lost(action, { conversation: talk().id, text: LONG_AGO, marked: true }, { method: 'POST' })).found.kind).toBe('found')
    const other = w.call(action, { conversation: talk().id, text: 'Two of them are another', marked: true })
    expect(((await w.connector.findWrite!(other)) as any)?.kind).not.toBe('found')
  })
})

describe('Salesforce', () => {
  const w = madeUpWorld({ app: 'salesforce', service: 'salesforce', secretOf: () => deskToken('salesforce', 'mia'), person: 'mia', fields: { site: DEV_SALESFORCE.site }, signIn: { area: { client_id: DEV_SALESFORCE.clientId } } })
  const it = () => w.state().cases[0].Id
  test('an answer is a page when it is marked, and a text when it is not', async () => {
    await w.done('answer-case', { case: it(), text: MARKED, marked: true })
    expect(w.state().mails.at(-1).html).toBe(true)
    expect(bare(w.state().mails.at(-1).text)).toBe(`<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>${FORM}</body></html>`)
    // and it is read without what stands there only for programs
    const { messages } = await w.read('read-case-messages', { case: it() })
    expect(messages.map(({ text }: any) => text).find((text: string) => text.includes('leaves today'))).toStartWith('Your order\nIt leaves today')
    await w.done('answer-case', { case: it(), text: TYPED })
    expect(w.state().mails.at(-1)).toMatchObject({ text: TYPED })
    expect(w.state().mails.at(-1).html).toBeUndefined()
  })
  test('it is found again when the answer to it was lost', async () => {
    expect((await w.lost('answer-case', { case: it(), text: LONG_AGO, marked: true }, { method: 'POST' })).found.kind).toBe('found')
    const other = w.call('answer-case', { case: it(), text: 'Two of them are another', marked: true })
    expect(((await w.connector.findWrite!(other)) as any)?.kind).not.toBe('found')
  })
})

describe('Instantly', () => {
  const w = madeUpWorld({ app: 'instantly', service: 'instantly', secretOf: (team) => instantlyKey(team as 'fabrikam'), person: 'fabrikam' })
  const mails = () => (w.state() as any)[0].mails
  const asked = () => mails().find(({ type }: any) => type === 2).id
  test('an answer has both', async () => {
    await w.done('answer-mail', { mail: asked(), text: MARKED, marked: true })
    const sent = mails().at(-1)
    expect([sent.text, bare(sent.html)]).toEqual([WORDS, FORM])
    await w.done('answer-mail', { mail: asked(), text: TYPED })
    expect(mails().at(-1).text).toBe(TYPED)
  })
  test('after a lost answer it is sent once', async () => {
    const before = mails().length
    const wants = w.call('answer-mail', { mail: asked(), text: LONG_AGO, marked: true })
    w.apps.fault({ fault: 'lost_answer', service: 'instantly', method: 'POST', path: '/api/v2/emails/reply' })
    expect((await w.connector.write(wants)).kind).toBe('not_known')
    w.later(60_000)
    expect((await w.connector.write(wants)).kind).toBe('done')
    expect(mails().length).toBe(before + 1)
  })
})

describe('Zendesk, which reads Markdown itself', () => {
  const w = madeUpWorld({ app: 'zendesk', service: 'zendesk', secretOf: () => deskToken('zendesk', 'mia'), person: 'mia', fields: { site: 'acme' } })
  test('what it does not know is written in words, a link says where it leads, and the rest stays letter for letter', async () => {
    const ticket = String(w.state().tickets[0].id)
    for (const [text, sent] of [
      ['It is $x^2$.<br>• one\n• <b>two</b>', 'It is x².\n\n- one\n- **two**'],
      ['See [acme.test](https://elsewhere.test/a).', 'See [acme.test](https://elsewhere.test/a) (elsewhere.test).'],
      ['* __one__\n* two\n\n| a |\n|---|\n| [b](https://acme.test) |', '* __one__\n* two\n\n| a |\n|---|\n| [b](https://acme.test) |'],
      ['Dear Kim,\n\nit costs $5 to $7.\n\nYours', 'Dear Kim,\n\nit costs $5 to $7.\n\nYours'],
    ] as const) {
      await w.done('answer-customer', { ticket, text })
      expect(w.state().mails.at(-1).text).toBe(sent)
      await w.done('write-note', { ticket, text })
      expect(w.state().tickets[0].comments.at(-1).body).toBe(sent)
    }
    const { ticket: made } = await w.done('make-ticket', { subject: 'New', text: 'It is $x^2$.', customer: 'kim@kunde.test' })
    expect(w.state().tickets.find(({ id }: any) => String(id) === made).comments[0].body).toBe('It is x².')
  })
})

describe('Slack', () => {
  const [GENERAL] = [idOf('C0', 'general')]
  const user = (key: string) => slackUser(PEOPLE.find((one) => one.key === key)!)
  const w = madeUpWorld({
    app: 'slack', service: 'slack', secretOf: () => DEV_SLACK_APP.botToken, person: 'bot', changesSay: 'nexgile_attempt',
    only: { 'send-message': { channel: [GENERAL] }, 'answer-in-thread': { channel: [GENERAL] }, 'message-person': { person: [user('mia')] } },
  })
  const last = () => w.state().channels.find(({ id }: any) => id === GENERAL).messages.at(-1)
  const without = (blocks: any[]) => blocks.map(({ block_id: _, ...block }) => block)
  const SENT = MARKED.replace('$x^2$', 'x²').replace('/a)', '/a) (elsewhere.test)').replace('---:', '--:')
  test('Slack gets the Markdown itself, and the words for the notice', async () => {
    const { message } = await w.done('send-message', { channel: GENERAL, text: MARKED, marked: true })
    expect(without(last().blocks)).toEqual([{ type: 'markdown', text: SENT }])
    expect(last().text).toBe(WORDS.replace('<', '&lt;'))
    // it is read as people see it
    expect((await w.read('read-messages', { channel: GENERAL }))[0]).toMatchObject({ message, text: WORDS })
    await w.done('answer-in-thread', { channel: GENERAL, thread: message, text: '**Yes**', marked: true })
    await w.done('message-person', { person: user('mia'), text: '**Yes**', marked: true })
  })
  test('nobody is called but those whom the input names, and they stand above the text', async () => {
    await w.done('send-message', { channel: GENERAL, text: '**Look** <!channel> <@U012ABCDEF>', marked: true, call: [user('mia')] })
    expect(without(last().blocks)).toEqual([{ type: 'section', text: { type: 'mrkdwn', text: `<@${user('mia')}>` } }, { type: 'markdown', text: expect.stringContaining('**Look**') }])
    expect(JSON.stringify(last().blocks[1])).not.toMatch(/<[!@]/)
    expect(last().text).toBe(`<@${user('mia')}> Look &lt;!channel&gt; &lt;@U012ABCDEF&gt;`)
  })
  test('a text that is too long for a form is said so, and nothing is sent', async () => {
    await w.notDone('send-message', { channel: GENERAL, text: 'word '.repeat(2_500), marked: true }, /12000 characters/)
    await w.done('send-message', { channel: GENERAL, text: 'word '.repeat(2_500) })
    expect(last().blocks ?? null).toBeNull()
  })
  test('it is found again when the answer to it was lost', async () => {
    expect((await w.lost('send-message', { channel: GENERAL, text: LONG_AGO, marked: true })).found.kind).toBe('found')
  })
})
