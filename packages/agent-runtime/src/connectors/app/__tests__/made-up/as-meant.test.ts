/**
 * What an agent writes without looking at the rules of Markdown stands in each system as it was meant: formulas as letters, notes at the end, points as a list,
 * and no tag that the system shows as such.
 */
import { describe, expect, test } from 'bun:test'
import { asanaToken, CLICKUP_WORKSPACE, clickupToken, DEV_ASANA, DEV_TELEGRAM_BOT, DEV_TRELLO, linearKey, NOTION_HANDBOOK, notionToken, PEOPLE, telegramUser, trelloToken } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { CONFLUENCES, confluenceWorld } from './confluence-world.ts'
import { docsWorld } from './google-docs-world.ts'
import { JIRAS, jiraWorld } from './jira-world.ts'
import { INVOICES_CHANNEL, teamsWorld } from './teams-world.ts'
import { madeUpWorld } from './world.ts'

const TYPED = 'Take $\\frac{a}{b}$ of H<sub>2</sub>O.[^1]\n\n• <b>One</b>\n• Two\n\n[^1]: Page 4.'

const telegram = madeUpWorld({ app: 'telegram', service: 'telegram', secretOf: () => DEV_TELEGRAM_BOT.token, person: 'mia', only: { 'send-message': { chat: [String(telegramUser(PEOPLE.find(({ key }) => key === 'mia')!))] } } })
const teams = teamsWorld()
const docs = docsWorld()
/** Where nothing stands above or below a line. */
const LETTERS = 'Take a/b of H₂O.¹\n\n- **One**\n- Two\n\n___\n\n¹ Page 4.'
const RAISED = 'Take a/b of H<sub>2</sub>O.<sup>1</sup>\n\n- **One**\n- Two\n\n___\n\n<sup>1</sup> Page 4.'
/** By the rules, and with signs that only a model means otherwise. */
const RIGHT = 'It costs $5 and a\\^b.\n\n* __fat__ and *light*\n* two\n\n```sh\necho $x^2$ [^1] <b>\n```'

describe.each(JIRAS)('$app', (kind) => {
  const w = jiraWorld(kind)
  test('an issue and a comment, also when the answer to it was lost', async () => {
    const { issue } = await w.done('make-issue', { project: 'PAY', kind: 'Task', title: 'New', text: TYPED })
    expect((await w.read('read-issue', { issue })).text).toBe(RAISED)
    expect((await w.lost('write-comment', { issue, text: TYPED })).found).toMatchObject({ kind: 'found' })
  })
})

describe.each(CONFLUENCES)('$app', (kind) => {
  const w = confluenceWorld(kind)
  test('a page, and a part behind it', async () => {
    const { page } = await w.done('make-page', { space: 'OPS', title: 'New', text: TYPED })
    expect((await w.read('read-page', { page })).text).toBe(RAISED)
    await w.done('change-page', { page, addText: 'So $x^2$.' })
    expect((await w.read('read-page', { page })).text).toBe(`${RAISED}\n\nSo x<sup>2</sup>.`)
  })
})

describe('Notion, Asana, ClickUp, Linear and Trello', () => {
  const worldOf = (app: string, secretOf: (person: string) => string, more: Partial<Parameters<typeof madeUpWorld>[0]> = {}) => madeUpWorld({ app, service: app as never, secretOf, person: 'eddie', ...more })
  const systems: Array<[string, ReturnType<typeof madeUpWorld>, JsonObject, [string, string, string]]> = [
    ['notion', worldOf('notion', notionToken), { parent: NOTION_HANDBOOK }, ['make-page', 'read-page', 'page']],
    ['asana', worldOf('asana', asanaToken, { fields: { workspace: DEV_ASANA.workspace } }), { project: 'Website' }, ['make-task', 'read-task', 'task']],
    ['clickup', worldOf('clickup', clickupToken, { fields: { workspace: CLICKUP_WORKSPACE } }), { list: 'Ideas' }, ['make-task', 'read-task', 'task']],
    ['linear', worldOf('linear', linearKey, { changesSay: 'mutation' }), { team: 'ENG' }, ['make-issue', 'read-issue', 'issue']],
    ['trello', worldOf('trello', trelloToken, { fields: { api_key: DEV_TRELLO.key } }), { board: 'Office move', list: 'Before' }, ['make-card', 'read-card', 'card']],
  ]
  test.each(systems)('%s: a text and a comment, also when the answer to it was lost', async (app, w, place, [make, read, name]) => {
    const made = await w.done(make, { ...place, title: 'New', text: TYPED })
    const it = { [name]: made[name] }
    expect((await w.read(read, it)).text.replaceAll('\n* ', '\n- ')).toBe(LETTERS)
    w.later(60_000)
    expect((await w.lost('write-comment', { ...it, text: TYPED }, app === 'linear' ? {} : { method: 'POST' })).found).toMatchObject({ kind: 'found' })
  })
  // these three read Markdown themselves
  test.each(systems.slice(2))('%s: a text by the rules goes there letter for letter', async (app, w, place, [make]) => {
    await w.done(make, { ...place, title: 'New', text: RIGHT })
    expect(JSON.stringify(w.state())).toContain(JSON.stringify(RIGHT).slice(1, -1))
  })
})

test('Telegram, when the text is said to be Markdown, and letter for letter when it is not', async () => {
  const MIA = String(telegramUser(PEOPLE.find(({ key }) => key === 'mia')!))
  await telegram.apps.do('telegram', 'say', { person: 'mia', text: 'Hello' })
  await telegram.done('send-message', { chat: MIA, text: TYPED, marked: true })
  await telegram.done('send-message', { chat: MIA, text: TYPED })
  expect(telegram.state().messages.slice(-2).map(({ text }: { text: string }) => text)).toEqual(['Take a/b of H₂O.¹\n\n• One\n• Two\n\n———\n\n¹ Page 4.', TYPED])
})

test('Teams', async () => {
  const { message } = await teams.out('post-in-channel', { channel: INVOICES_CHANNEL, subject: 'New', text: TYPED })
  expect((await teams.out('read-message', { channel: INVOICES_CHANNEL, message })).text).toBe(RAISED)
})

test('Google Docs', async () => {
  const { document } = await docs.out('make-document', { name: 'New', text: TYPED })
  expect((await docs.text(document)).replace(/\n+/g, '\n')).toBe(RAISED.replace(/\n+/g, '\n'))
})
