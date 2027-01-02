/**
 * What the company has below each of its emails (docs/agents/below-emails.md), in every system that lets a program write it there: under the text, in words and on a page, in the same call when it
 * is tried again, and not where nobody has asked for it.
 */
import { describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { DEV_ENTRA } from '../../../../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import { DEV_DYNAMICS } from '../../../../../../../infra/dev/fake-apps/dynamics.ts'
import { instantlyKey } from '../../../../../../../infra/dev/fake-apps/instantly.ts'
import { DEV_SALESFORCE } from '../../../../../../../infra/dev/fake-apps/salesforce.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { EDDIE, googleWorld } from './google-world.ts'
import { microsoftWorld, OTTO } from './microsoft-world.ts'
import { madeUpWorld } from './world.ts'

const BELOW = 'Example GmbH & Co. KG\nSitz: Musterstadt, HRA 12345\n\nGeschäftsführung: Erika "Eri" Beispiel'
const BELOW_WORDS = `\n\n-- \n${BELOW}`
/** What stands on the page, without how it looks. */
const BELOW_PAGE = '<div>Example GmbH &amp; Co. KG<br>Sitz: Musterstadt, HRA 12345<br><br>Geschäftsführung: Erika &quot;Eri&quot; Beispiel</div>'
const bare = (html: string): string => html.replace(/<(\/?[a-z0-9]+)(?: (?:dir|style)="[^"]*")+>/g, '<$1>')
const TEXT = 'Your **order** leaves today.'
const below = { below: BELOW }

test('each action that answers or writes to a customer by email says where its text stands, in all of its versions, or it is here with its reason', () => {
  const all = Object.values(APPS).flatMap((app) => [...Object.entries(app.actions).map(([name, one]) => ({ app: app.id, name, one })), ...Object.entries(app.older ?? {}).flatMap(([name, those]) => those.map((one) => ({ app: app.id, name, one })))])
  const names = (those: typeof all) => [...new Set(those.map(({ app, name }) => `${app}/${name}`))].sort()
  const isThere = all.filter(({ one }) => one.below !== undefined)
  expect(names(isThere)).toEqual([
    'dynamics/answer-case', 'google-workspace/answer-mail', 'google-workspace/draft-mail', 'google-workspace/send-mail', 'instantly/answer-mail', 'microsoft-365/answer-all', 'microsoft-365/answer-mail', 'microsoft-365/draft-mail',
    'microsoft-365/forward-mail', 'microsoft-365/send-mail', 'salesforce/answer-case', 'salesforce/send-email',
  ])
  expect(all.filter(({ app, name, one }) => one.below === undefined && names(isThere).includes(`${app}/${name}`))).toEqual([])
  // what comes back as undeliverable is a letter too
  expect(names(all.filter(({ one }) => one.came_back !== undefined && one.below === undefined))).toEqual([
    'docusign/send-for-signing', 'docusign/send-template', // Docusign writes its mails itself
    'hubspot/answer-customer', // the same action answers in a chat
    'salesforce/send-email-from-template', // the company has written the whole letter
  ])
})

describe('Gmail', () => {
  const w = googleWorld()
  const mailbox = async (mail: string): Promise<any[]> => {
    const token = await w.google.asService(mail, 'gmail.modify')
    const { messages = [] } = (await w.google.call(token, 'GET', 'gmail.googleapis.com/gmail/v1/users/me/messages')).body as { messages?: Array<{ id: string }> }
    return Promise.all(messages.map(async ({ id }) => (await w.google.call(token, 'GET', `gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`)).body))
  }
  const textIn = (part: any): string => Buffer.from(part.body.data, 'base64url').toString().replaceAll('\r\n', '\n').trimEnd()

  test('a mail, an answer and a draft, in words and on a page', async () => {
    await w.out('send-mail', { to: [EDDIE], subject: 'Order', text: 'It leaves today.\n' }, below)
    expect(textIn((await mailbox(EDDIE))[0].payload)).toBe(`It leaves today.${BELOW_WORDS}`)
    await w.tell('mail', { to: 'mia', from: 'eddie', subject: 'Order', text: 'When?' })
    const { id } = (await mailbox('member@acme.test')).find(({ labelIds }) => labelIds.includes('INBOX'))
    await w.out('answer-mail', { mail: id, to: [EDDIE], text: TEXT, marked: true }, below)
    const answer = (await mailbox(EDDIE)).map(({ payload }) => payload).find(({ mimeType }) => mimeType === 'multipart/alternative')
    expect(answer.parts.map(textIn).map(bare)).toEqual([`Your order leaves today.${BELOW_WORDS}`, `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body><p>Your <strong>order</strong> leaves today.</p>${BELOW_PAGE}</body></html>`])
    await w.out('draft-mail', { to: [EDDIE], subject: 'Later', text: 'Later.' }, below)
    expect(textIn((await mailbox('member@acme.test')).find(({ labelIds }) => labelIds.includes('DRAFT')).payload)).toBe(`Later.${BELOW_WORDS}`)
  })

  test('the version before has it too, and without it each sign stays', async () => {
    const old = { operation: { app: 'google-workspace', action: 'send-mail', version: '1' } }
    expect(await w.ask('send-mail', { to: [EDDIE], subject: 'Order', text: TEXT }, { ...old, ...below })).toMatchObject({ kind: 'done' })
    expect(((await w.ask('send-mail', { to: [EDDIE], subject: 'Order', text: TEXT }, old)) as any).notes).toEqual([])
    expect((await mailbox(EDDIE)).map(({ payload }) => textIn(payload)).sort()).toEqual([TEXT, `${TEXT}${BELOW_WORDS}`].sort())
  })

  test('a text with nothing in it is only what stands below', async () => {
    await w.out('send-mail', { to: [EDDIE], subject: 'Order', text: ' ' }, below)
    expect(textIn((await mailbox(EDDIE))[0].payload)).toBe(`-- \n${BELOW}`)
  })
})

describe('Outlook', () => {
  const w = microsoftWorld()
  const given = (): Array<{ contentType: string; content: string }> => {
    const all: Array<{ contentType: string; content: string }> = []
    w.onTheWay(async ([, , { body }], send) => {
      const said = typeof body === 'string' && body.startsWith('{') ? JSON.parse(body) : {}
      for (const one of [said.body, said.message?.body]) if (one) all.push(one)
      return send()
    })
    return all
  }
  test('a mail, a draft and both answers, in words and on a page', async () => {
    const all = given()
    const { id } = await w.tell('mail', { to: 'mia', from: 'otto', subject: 'Order', text: 'When?' })
    for (const [action, input] of [['send-mail', { subject: 'Order', to: [OTTO] }], ['draft-mail', { subject: 'Order', to: [OTTO] }], ['answer-mail', { mail: id, to: [OTTO] }], ['answer-all', { mail: id, to: [OTTO] }]] as Array<[string, JsonObject]>) {
      all.length = 0
      await w.out(action, { ...input, text: TEXT, marked: true }, below)
      await w.out(action, { ...input, text: TEXT }, below)
      expect([action, all.map(({ contentType, content }) => [contentType, bare(content)])]).toEqual([action, [['html', `<p>Your <strong>order</strong> leaves today.</p>${BELOW_PAGE}`], ['text', `${TEXT}${BELOW_WORDS}`]]])
    }
  })
  test('in a mail that is handed on it stands between our text and the old one, also when we say nothing', async () => {
    const { id } = await w.tell('mail', { to: 'mia', from: 'otto', subject: 'Order', html: '<html><body><p>Old <b>one</b></p></body></html>' })
    const all = given()
    await w.out('forward-mail', { mail: id, to: [EDDIE], text: TEXT, marked: true }, below)
    const page = bare(all.at(-1)!.content)
    expect(page).toContain(`<p>Your <strong>order</strong> leaves today.</p>${BELOW_PAGE}</div>`)
    expect(page.indexOf('HRA 12345')).toBeLessThan(page.indexOf('<p>Old'))
    await w.out('forward-mail', { mail: id, to: [EDDIE] }, below)
    expect(all.at(-1)!.content).toContain('HRA 12345')
  })
})

describe('Salesforce', () => {
  const w = madeUpWorld({ app: 'salesforce', service: 'salesforce', secretOf: () => deskToken('salesforce', 'mia'), person: 'mia', fields: { site: DEV_SALESFORCE.site }, signIn: { area: { client_id: DEV_SALESFORCE.clientId } } })
  test('the answer to a case, which is found again when the answer to it was lost', async () => {
    const it = w.state().cases[0].Id
    await w.done('answer-case', { case: it, text: TEXT }, below)
    expect(w.state().mails.at(-1).text).toBe(`${TEXT}${BELOW_WORDS}`)
    await w.done('answer-case', { case: it, text: TEXT, marked: true }, below)
    expect(bare(w.state().mails.at(-1).text)).toContain(`<p>Your <strong>order</strong> leaves today.</p>${BELOW_PAGE}</body>`)
    for (const marked of [true, false]) expect((await w.lost('answer-case', { case: it, text: 'Two are the same', marked }, { method: 'POST' }, below)).found.kind).toBe('found')
  })
  test('a mail to several people', async () => {
    const people = w.state().contacts.filter(({ Email, HasOptedOutOfEmail: no, EmailBouncedDate: back }: any) => Email && !no && !back).slice(0, 2).map(({ Id }: any) => Id)
    const before = w.state().mails.length
    await w.done('send-email', { to: people, subject: 'News', text: TEXT, marked: true }, below)
    await w.done('send-email', { to: people, subject: 'News', text: TEXT }, below)
    const mails = w.state().mails.slice(before).map(({ text }: any) => bare(text))
    expect(mails.length).toBe(2 * people.length)
    expect(mails.filter((text: string) => text.includes(BELOW_PAGE)).length).toBe(people.length)
    expect(mails.filter((text: string) => text === `${TEXT}${BELOW_WORDS}`).length).toBe(people.length)
  })
})

describe('Dynamics', () => {
  let token = ''
  const w = madeUpWorld({ app: 'dynamics', service: 'dynamics', secretOf: () => token, person: 'mia', fields: { environment: DEV_DYNAMICS.environment, tenant: DEV_DYNAMICS.tenant }, signIn: { area: { client_id: DEV_ENTRA.connections.clientId } } })
  test('each mail is a page', async () => {
    token = ((await w.apps.do('dynamics', 'token', { person: 'mia' })) as any).access_token
    w.as('mia')
    const { cases: [it], queues } = w.state()
    for (const marked of [true, false]) {
      await w.done('answer-case', { case: it.id, from: queues.Support, text: TEXT, marked }, below)
      expect(bare(w.state().mails.at(-1).text)).toBe(`${marked ? '<p>Your <strong>order</strong> leaves today.</p>' : TEXT}${BELOW_PAGE}`)
    }
  })
})

describe('Instantly', () => {
  const w = madeUpWorld({ app: 'instantly', service: 'instantly', secretOf: (team) => instantlyKey(team as 'fabrikam'), person: 'fabrikam' })
  const mails = () => (w.state() as any)[0].mails
  const asked = () => mails().find(({ type }: any) => type === 2).id
  test('an answer, in words and on a page', async () => {
    await w.done('answer-mail', { mail: asked(), text: TEXT, marked: true }, below)
    expect([mails().at(-1).text, bare(mails().at(-1).html)]).toEqual([`Your order leaves today.${BELOW_WORDS}`, `<p>Your <strong>order</strong> leaves today.</p>${BELOW_PAGE}`])
    await w.done('answer-mail', { mail: asked(), text: TEXT }, below)
    expect([mails().at(-1).text, bare(mails().at(-1).html)]).toEqual([`${TEXT}${BELOW_WORDS}`, `${TEXT}${BELOW_PAGE}`])
  })
  test('after a lost answer it is sent once', async () => {
    const before = mails().length
    const wants = w.call('answer-mail', { mail: asked(), text: TEXT, marked: true }, below)
    w.apps.fault({ fault: 'lost_answer', service: 'instantly', method: 'POST', path: '/api/v2/emails/reply' })
    expect((await w.connector.write(wants)).kind).toBe('not_known')
    w.later(60_000)
    expect((await w.connector.write(wants)).kind).toBe('done')
    expect(mails().length).toBe(before + 1)
  })
})

describe('which email an action makes, for whoever asks before it goes', () => {
  const w = googleWorld()
  const email = (action: string, input: JsonObject, more: JsonObject = {}) => w.connector.emailOf!({ operation: { app: 'google-workspace', action, version: action === 'delete-draft' ? '1' : '2', ...more }, input })
  test('its text, and who gets it, by the names of the system', () => {
    expect(email('send-mail', { to: [EDDIE], cc: ['a@b.test'], subject: 'x', text: TEXT })).toEqual({ text: TEXT, to: [[EDDIE], ['a@b.test']] })
    expect(email('draft-mail', { text: TEXT })).toEqual({ text: TEXT, to: [] })
    expect(email('delete-draft', { draft: 'x' })).toBeNull()
    // a package can call them as it likes
    expect(email('send-mail', { who: EDDIE, what: 'x', words: TEXT }, { values: { to: ['${input.who}'], subject: '${input.what}', text: '${input.words}' } })).toEqual({ text: TEXT, to: [[EDDIE]] })
  })
})
