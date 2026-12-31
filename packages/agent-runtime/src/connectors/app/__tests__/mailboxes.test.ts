/**
 * Mailboxes that a connection may work in beside its own, or in place of one (CNX-4): only those of its settings, whatever Microsoft would allow. What
 * is done in them stands in `made-up/microsoft-mail.test.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { type AppDescription, AppDescriptionSchema } from '@nexgile/agent-connectors/schema'
import { readApp } from '@nexgile/agent-connectors/files'
import { settingsText } from '@nexgile/agent-connectors/settings'
import { DEV_ENTRA } from '../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../contracts/index.ts'
import { appSettingsProblem, openApp, rightsLackingIn } from '../index.ts'
import { DESK, EDDIE, INVOICES, MIA, microsoftWorld } from './made-up/microsoft-world.ts'

/** Mails, and beside them something that only a person can do and something that needs no mailbox. */
const OFFICE: AppDescription = (() => {
  const app = structuredClone(readApp('microsoft-365')) as any
  const title = (en: string) => ({ en, de: en })
  Object.assign(app.rights, { 'Files.Read': { title: title('Read the own files'), of_program: null }, 'User.ReadBasic.All': { title: title('Find people') }, 'Sites.Selected': { title: title('Use the opened sites') } })
  const like = { ...app.actions['find-folders'], right_with: undefined, output: { type: 'object', properties: { id: { type: 'string', title: 'Number' } } }, answer: undefined, code: undefined }
  app.actions['read-drive'] = { ...like, title: title('Read the drive'), right: 'Files.Read', right_with: { site: 'Sites.Selected' }, input: { type: 'object', properties: { site: { type: 'string', title: 'Number of the site' } } }, request: { method: 'GET', path: '/me/drive' } }
  app.actions['read-person'] = { ...like, title: title('Read a person'), right: 'User.ReadBasic.All', input: { type: 'object', properties: {} }, request: { method: 'GET', path: `/users/${EDDIE}` } }
  return AppDescriptionSchema.parse(JSON.parse(JSON.stringify(app)))
})()
const w = microsoftWorld(OFFICE)
const client = { client_id: DEV_ENTRA.connections.clientId }
const asked = () => w.asked.filter((one) => !one.endsWith('/v1.0/me'))
const tested = async () => (await w.connector.tested({ areaId: 'office', connection: 'desk', forPerson: null })).test.steps
/** Settings as somebody writes them, with what the area allows. */
const settings = (sign_in: unknown, actions?: string[]): JsonObject => ({ app: OFFICE.id, sign_in, fields: { tenant: DEV_ENTRA.tenantId }, ...(actions && { actions, starts: [] }) }) as JsonObject

describe('a program', () => {
  test('is itself: its name is the one of its client, and the secret is proved', async () => {
    await w.asProgram([INVOICES], 'Mail.Read')
    expect(await w.connector.account('office', 'desk', null)).toEqual({ ok: true, name: client.client_id, id: client.client_id, granted: null })
    w.use(w.connect({ program: { ...client, acts_for: [INVOICES] } }, () => 'wrong'))
    expect(await w.connector.account('office', 'desk', null)).toMatchObject({ ok: false, code: 'sign_in_needed' })
  })
  test('without a mailbox in its settings does what needs none, and nothing in a mailbox', async () => {
    await w.asProgram([], 'Mail.Read', 'User.ReadBasic.All')
    w.asked.length = 0
    expect(await w.ask('find-mails')).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed', message: expect.stringContaining('signs in as a program, which has no mailbox of its own') })
    expect(await w.ask('find-mails', { mailbox: INVOICES })).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
    expect(w.asked).toEqual([])
    expect((await w.ask('read-person')).kind).toBe('done')
  })
  test('hears before anything is asked that only a person can do this, and what would help', async () => {
    await w.asProgram([INVOICES], 'Mail.Read')
    w.asked.length = 0
    expect(await w.ask('read-drive')).toMatchObject({ kind: 'not_sent', code: 'person_needed', message: expect.stringMatching(/lets only a person do this, .* signs in as a program\. It works with a value for "Number of the site"\./) })
    expect(w.asked).toEqual([])
  })
  test('may have a right with which only a person can do this one thing, and nothing is asked for that', async () => {
    await w.asProgram([INVOICES], 'Tasks.ReadWrite.All')
    w.asked.length = 0
    for (const [action, input] of [['find-to-dos', {}], ['make-to-do', { title: 'x' }]] as const) {
      const outcome = await w.ask(action, input)
      expect(outcome).toMatchObject({ kind: 'not_sent', code: 'person_needed' })
      expect((outcome as { message: string }).message).not.toContain('It works with')
    }
    expect(w.asked).toEqual([])
  })
  test('is tested in each of its mailboxes, and one that it does not get into is named', async () => {
    // the connection allows everything that is not closed until an area names it, so each mailbox is asked for its mails and for its calendar
    delete w.settings.actions
    delete w.settings.starts
    await w.asProgram([INVOICES, DESK], 'Mail.Read', 'Calendars.Read')
    const good = await tested()
    expect(good.filter(({ state }) => state === 'no')).toEqual([])
    expect(JSON.stringify(good)).toContain('It gets into each of the 2 mailboxes of its settings.')
    // a mailbox that is open for one thing and not for the other says for which
    await w.asProgram([INVOICES, DESK], 'Mail.Read')
    expect((await tested()).find(({ state }) => state === 'no')).toMatchObject({ code: 'people_missing', message: expect.stringContaining(`it does not get into "${INVOICES}", "${DESK}" with Calendars.Read.`) })
    await w.asProgram([INVOICES, 'gone@fabrikam.test'], 'Mail.Read', 'Calendars.Read')
    expect((await tested()).find(({ state }) => state === 'no')).toMatchObject({ code: 'people_missing', message: expect.stringContaining('it does not get into "gone@fabrikam.test"') })
    for (const right of ['User.ReadBasic.All', 'Mail.Read', 'Calendars.Read']) {
      await w.asProgram([INVOICES], right)
      expect((await tested()).find(({ state }) => state === 'no'), right).toMatchObject({ message: expect.stringContaining(INVOICES) })
    }
  })
})

describe('a program with a secret, where SharePoint wants a certificate', () => {
  const AT_SHAREPOINT = Object.keys(OFFICE.actions).filter((id) => [OFFICE.actions[id]!.right].flat().some((right) => String(right).startsWith('SharePoint:')))
  test('works for everything else, and the test names what needs another way to sign in', async () => {
    await w.asProgram([INVOICES], 'Mail.Read', 'Calendars.Read')
    expect(await w.connector.account('office', 'desk', null)).toMatchObject({ ok: true, name: client.client_id })
    expect((await w.ask('find-mails', { mailbox: INVOICES })).kind).toBe('done')
    const said = (await tested()).find(({ state }) => state === 'no')
    expect(AT_SHAREPOINT.length).toBeGreaterThan(5)
    expect(said).toMatchObject({ code: 'not_with_this_sign_in', message: `The account works, but Microsoft 365 does not take a program with a secret for ${AT_SHAREPOINT.slice(0, 5).map((id) => `"${id}"`).join(', ')} and ${AT_SHAREPOINT.length - 5} more. They work with a certificate in place of the secret, or with the account of a person or of the area. Or take them out of the connection.` })
  })
  test('one action alone is named, and none when the area allows none of them', async () => {
    Object.assign(w.settings, { actions: ['find-mails', 'read-who-may-open'], starts: [] })
    await w.asProgram([INVOICES], 'Mail.Read')
    expect((await tested()).find(({ state }) => state === 'no')).toMatchObject({ code: 'not_with_this_sign_in', message: expect.stringContaining('a secret for "read-who-may-open". They work') })
    Object.assign(w.settings, { actions: ['find-mails'] })
    await w.asProgram([INVOICES], 'Mail.Read')
    expect((await tested()).filter(({ state }) => state === 'no')).toEqual([])
  })
})

describe('an account', () => {
  test('is tested in its shared mailboxes too', async () => {
    await w.signIn('mia', [INVOICES])
    expect((await tested()).filter(({ state }) => state === 'no')).toEqual([])
    await w.signIn('mia', [INVOICES, DESK])
    expect((await tested()).find(({ state }) => state === 'no')).toMatchObject({ code: 'people_missing', message: expect.stringContaining(`it does not get into "${DESK}"`) })
  })
  test('without a list works in its own mailbox, also by its name, and in no other', async () => {
    await w.signIn('mia')
    expect((await w.ask('find-mails', { mailbox: MIA.toUpperCase() })).kind).toBe('done')
    w.asked.length = 0
    expect(await w.ask('find-mails', { mailbox: INVOICES })).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed', message: expect.stringContaining('do not allow work in this mailbox') })
    expect(asked()).toEqual([])
  })
})

test('two hundred calls in two mailboxes at once never mix', async () => {
  await w.tell('mail', { to: 'mia', from: 'otto', subject: 'own', text: 'x' })
  await w.tell('mail', { to: INVOICES, from: 'otto', subject: 'shared', text: 'x' })
  const got = await Promise.all(Array.from({ length: 200 }, async (_, index) => (await w.out('find-mails', index % 2 === 0 ? {} : { mailbox: INVOICES })).map((one: any) => one.subject)))
  expect(got).toEqual(Array.from({ length: 200 }, (_, index) => [index % 2 === 0 ? 'own' : 'shared']))
}, 60_000)

test('the settings take a list for each way but a key, and never a pattern', () => {
  const problem = (sign_in: unknown) => appSettingsProblem(settings(sign_in), { [OFFICE.id]: OFFICE })
  for (const way of ['program', 'certificate', 'area', 'person']) expect([way, problem({ [way]: { ...client, acts_for: [INVOICES] } }), problem({ [way]: client })]).toEqual([way, null, null])
  for (const one of ['*', '@acme.test', 'acme.test', 'a@b@c', 'a@acme.test, b@acme.test']) expect(problem({ program: { ...client, acts_for: [one] } })).toContain('Write the address of a person or a mailbox')
  const todoist = readApp('todoist')
  expect(appSettingsProblem({ app: 'todoist', sign_in: { person: { ...client, acts_for: [INVOICES] } } }, { todoist })).toContain('acts_for')
  expect(settingsText(OFFICE, { name: 'desk', way: 'program' })).toContain('sign_in: { program: { client_id: the-id-of-your-program, acts_for: [service-desk@example.com] } }')
  expect(settingsText(OFFICE, { name: 'desk', way: 'person' })).toContain('sign_in: { person: { client_id: the-id-of-your-program } }')
})

test('a person agrees to rights for shared mailboxes only when the settings name one', () => {
  const lacking = (mailboxes: string[] | null, granted: string) => rightsLackingIn(openApp(settings({ area: { ...client, ...(mailboxes && { acts_for: mailboxes }) } }, ['find-mails', 'mark-mail']), { [OFFICE.id]: OFFICE })!, granted)?.rights.map(({ right }) => right) ?? []
  expect([lacking(null, 'User.Read Mail.ReadWrite'), lacking([INVOICES], 'User.Read Mail.ReadWrite'), lacking([INVOICES], 'Mail.ReadWrite Mail.ReadWrite.Shared')]).toEqual([[], ['Mail.ReadWrite.Shared'], []])
})
