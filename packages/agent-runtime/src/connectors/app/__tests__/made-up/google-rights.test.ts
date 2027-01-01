/** Every action with exactly the right that its description names, without it, and with a sign-in that has ended, at the made-up Google Workspace. */
import { APPS } from '@nexgile/agent-connectors/all'
import { rightsOf } from '@nexgile/agent-connectors/schema'
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { docsInputs } from './google-docs-inputs.ts'
import { docsWorld } from './google-docs-world.ts'
import { ADAM, APP, EDDIE, MIA } from './google-world.ts'

const w = docsWorld()
const app = APPS[APP]!
const mail = async (): Promise<any> => w.tell('mail', { to: 'mia', from: 'otto', subject: 'Invoice', text: 'Please pay.' })
const file = async (more: JsonObject = {}): Promise<string> => (await w.tell('file', { in: 'mia', name: 'Offer', ...(more.type === undefined && { text: 'x' }), ...more })).id
const event = async (): Promise<string> => (await w.tell('event', { person: 'mia', summary: 'Plan', start: '2027-03-23T09:00:00', end: '2027-03-23T10:00:00', zone: 'UTC', guests: ['eddie'] })).id
const sheet = async (): Promise<string> => {
  const id = await file({ type: 'spreadsheet' })
  await w.tell('sheet', { file: id, range: 'A1', values: [['Name'], ['Kim']] })
  return id
}
const DAY = { from: '2027-03-23T00:00:00Z', until: '2027-03-24T00:00:00Z' }
/** What each one needs, put there by a person. */
const INPUT: Record<string, () => Promise<JsonObject>> = {
  'find-mails': async () => ({}), 'read-mail': async () => ({ mail: (await mail()).id }), 'read-conversation': async () => ({ conversation: (await mail()).threadId ?? (await mail()).thread }),
  'draft-mail': async () => ({ mail: (await mail()).id, text: 'Hi' }), 'delete-draft': async () => ({ draft: await draft() }), 'send-mail': async () => ({ to: [EDDIE], subject: 'Hi', text: 'Hi' }), 'answer-mail': async () => ({ mail: (await mail()).id, to: ['otto@northwind.test'], text: 'Hi' }),
  'find-labels': async () => ({}), 'add-labels': async () => ({ mail: (await mail()).id, labels: ['STARRED'] }), 'take-labels-off': async () => ({ mail: (await mail()).id, labels: ['INBOX'] }),
  'find-free-times': async () => ({ people: [MIA, EDDIE], minutes: 60, zone: 'UTC', ...DAY }), 'find-events': async () => DAY, 'read-event': async () => ({ event: await event() }), 'make-event': async () => ({ title: 'Plan', ...DAY, guests: [EDDIE] }),
  'change-event': async () => ({ event: await event(), title: 'Other', addGuests: [ADAM] }), 'cancel-event': async () => ({ event: await event() }), 'find-people': async () => ({ words: 'ed' }),
  'find-files': async () => ({}), 'find-drives': async () => ({}), 'read-file-facts': async () => ({ file: await file() }), 'read-file': async () => ({ file: await file({ type: 'document' }) }), 'make-folder': async () => ({ name: 'New' }),
  'put-file': async () => ({ content: w.file('a.txt', 'x') }), 'share-file': async () => ({ file: await file(), mail: EDDIE, may: 'read' }), 'share-file-with-company': async () => ({ file: await file(), domain: 'acme.test', may: 'read' }),
  'unshare-file': async () => {
    const id = await file()
    await w.tell('share_file', { file: id, with: 'eddie' })
    return { file: id, mail: EDDIE }
  },
  'trash-file': async () => ({ file: await file() }), 'restore-file': async () => ({ file: await file() }),
  'list-tabs': async () => ({ file: await sheet() }), 'read-rows': async () => ({ file: await sheet() }), 'add-rows': async () => ({ file: await sheet(), rows: [{ cells: [{ column: 'Name', text: 'x' }] }] }), 'change-cells': async () => ({ file: await sheet(), cells: [{ row: 2, column: 'Name', text: 'x' }] }),
  'put-cells-back': async () => ({ file: await sheet(), cells: [{ row: 2, column: 'A', text: 'x' }] }), 'find-places': async () => ({ template: await file({ type: 'document', text: '{{a}}' }) }), 'fill-template': async () => ({ template: await file({ type: 'document', text: '{{a}}' }), name: 'New', values: [{ place: 'a', value: 'b' }] }),
  ...docsInputs(w),
}
const draft = async (): Promise<string> => (await w.google.call(await w.google.asPerson('mia', 'gmail.modify'), 'POST', 'gmail.googleapis.com/gmail/v1/users/me/drafts', { message: { raw: Buffer.from('Subject: x\r\n\r\nx').toString('base64url') } })).body.id
const shorts = (rights: readonly string[]): string[] => rights.map((one) => one.replace('https://www.googleapis.com/auth/', ''))
const ONLY = { 'share-file': { mail: ['acme.test'] }, 'share-file-with-company': { domain: ['acme.test'] } }

test('the list here has every action', () => expect(Object.keys(INPUT).sort()).toEqual(Object.keys(app.actions).sort()))
describe.each(Object.entries(app.actions))('%s', (id, action) => {
  test('works for a person who gave exactly the right that it names', async () => {
    const input = await INPUT[id]!()
    w.settings.only = ONLY
    await w.signIn('mia', ...shorts(rightsOf(action)))
    expect(await w.ask(id, input)).toMatchObject({ kind: 'done' })
  })
  test('is refused without that right, before anything is asked, and says which one is missing', async () => {
    const input = await INPUT[id]!()
    w.settings.only = ONLY
    await w.signIn('mia', /mail|label|conversation|draft/.test(id) ? 'calendar.freebusy' : 'gmail.modify')
    w.asked.length = 0
    const outcome = (await w.ask(id, input)) as any
    expect([outcome.kind, outcome.code, w.asked]).toEqual(['not_sent', 'right_missing', []])
    expect(rightsOf(action).some((one) => outcome.message.includes(app.rights[one]!.title.en))).toBeTrue()
  })
})

describe('a sign-in that has ended', () => {
  const taken = async (what: () => Promise<unknown>) => {
    await w.signIn('mia', 'gmail.modify')
    await w.done('find-mails')
    await what()
    return w.ask('find-mails')
  }
  test('because the person took it back, or it is too old, is asked for again', async () => {
    expect(await taken(() => w.tell('take_back', { person: 'mia' }))).toMatchObject({ kind: 'refused', code: 'sign_in_needed' })
    expect(await taken(() => w.apps.do('google', 'expire_tokens'))).toMatchObject({ kind: 'refused', code: 'sign_in_needed' })
  })
  test('because the company forbids the app, or took the list of the service account away', async () => {
    await w.done('find-mails')
    await w.tell('service_account', { delegated_scopes: [] })
    w.later(2 * 3_600_000)
    expect(await w.ask('find-mails')).toMatchObject({ kind: 'not_sent', code: 'right_missing', message: expect.stringContaining('https://admin.google.com/ac/owl/domainwidedelegation') })
    await w.tell('service_account', { disabled: true })
    expect((await w.ask('find-mails')).kind).not.toBe('done')
  })
  test('because the person has left', async () => {
    await w.done('find-mails', { person: EDDIE })
    await w.tell('leave', { person: 'eddie' })
    w.later(2 * 3_600_000)
    expect(await w.ask('find-mails', { person: EDDIE })).not.toMatchObject({ kind: 'done' })
    expect((await w.ask('find-mails')).kind).toBe('done')
  })
  test('is never one for somebody who is not on the list', async () => {
    w.asked.length = 0
    for (const person of ['owner@acme.test', 'OWNER@ACME.TEST', 'otto@northwind.test']) expect(await w.ask('find-mails', { person })).toMatchObject({ kind: 'not_sent' })
    expect(w.asked).toEqual([])
  })
})
test('a person who signs in for themselves cannot work as somebody else', async () => {
  await w.signIn('mia', 'gmail.modify')
  expect(await w.ask('find-mails', { person: MIA })).toMatchObject({ kind: 'done' })
  expect(await w.ask('find-mails', { person: EDDIE })).toMatchObject({ kind: 'not_sent' })
})

describe('who else has written into a document', () => {
  const text = 'The price is 5 EUR.\n\nThe end.'
  /** A paragraph that stands elsewhere by now, because Eddie has written above it. */
  const changed = async (): Promise<any> => {
    const document = await w.shared(text)
    const block = await w.mark(document, 'The price')
    return { document, change: async () => { await w.tell('type_in_document', { document, text: 'New.\n', at: 'start', by: 'eddie' }); return (await w.ask('replace-text', { document, block, find: '5 EUR', text: '6 EUR' })) as any } }
  }
  test('is said by name where the connection reads files anyway', async () => {
    Object.assign(w.settings, { actions: ['read-document', 'replace-text', 'read-file'], starts: [] })
    expect((await (await changed()).change()).output).toMatchObject({ count: 1, changedBy: 'Eddie Editor', changedAt: expect.any(String) })
  })
  test('is left out where it does not, and nobody hears of a right that is missing: the change is the same', async () => {
    Object.assign(w.settings, { actions: ['read-document', 'replace-text'], starts: [] })
    const { kind, output, notes } = await (await changed()).change()
    expect([kind, output.count, output.moved.length, output.changedBy, output.changedAt]).toEqual(['done', 1, 1, undefined, undefined])
    expect(JSON.stringify(notes ?? [])).not.toContain('right')
  })
  test.each([[['documents', 'drive.readonly'], 'Eddie Editor'], [['documents'], undefined]] as Array<[string[], string | undefined]>)('and with the account of a person who gave %p', async (scopes, name) => {
    const one = await changed()
    await w.signIn('mia', ...scopes)
    expect((await one.change()).output.changedBy).toBe(name)
  })
})
