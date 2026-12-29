/** A mail becomes an issue of the right type, and whoever wrote it gets an answer when the issue is done (CNX-7), with a whole program, the made-up Google and the made-up Jira. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { DEV_JIRA, jiraToken } from '../../../../infra/dev/fake-apps.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { MIA, officeKey, officeLine } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { deskFiles } from './mail-to-issue.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
let world: AccountsWorld
let otto: TestBrowser
beforeAll(async () => {
  world = await AccountsWorld.open(
    (_, apps) => `${officeLine(apps, [MIA])}\n      jira: ${JSON.stringify({
      kind: 'app', settings: { app: 'jira', sign_in: 'key', fields: { cloud: DEV_JIRA.cloud, site: DEV_JIRA.site }, made_up: apps.url }, secret: { env: 'JIRA_KEY' }, events: { secret: { env: 'JIRA_EVENTS' } }, test: true,
    })}`,
    async (apps) => ({ ...(await officeKey(apps)), JIRA_KEY: jiraToken('mia', true), JIRA_EVENTS: 'the secret of the events of Jira' }),
  )
  otto = (await world.openAs('otto', '/sign-in')).browser
  await world.apps.do('jira', 'webhook', { request_url: `${world.address}/api/v1/connection-events/finance.jira`, secret: 'the secret of the events of Jira' })
  const release = await installedRelease(world.program, { files: packageOf(deskFiles()) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const olivia = (await world.openAs('olivia', '/sign-in')).browser
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const workflow of ['open', 'close']) {
    const answer = await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/${workflow}`, { sponsor, until: day, connections: { office: 'office', jira: 'jira' } })
    expect([answer.status, answer.body.error]).toEqual([200, undefined])
  }
}, 60_000)
afterAll(() => world?.drop())

const issues = (): any[] => (world.apps.state('jira') as any).issues
/** What lies in the mailbox of the desk. */
const mails = (): any[] => (world.apps.state('google') as any).mailboxes.mia.messages
/** The runs that are done, by the names of their cases. */
const done = async (workflow: string): Promise<string[]> => ((await world.t.owner`select c.key from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.workflow = ${workflow} and r.state = 'done' order by c.key`) as Array<{ key: string }>).map(({ key }) => key)

test('something broken becomes a bug and a wish a task, and each writer gets one answer when it is done', async () => {
  await world.apps.do('google', 'mail', { to: 'mia', from: 'otto', subject: 'The cart is empty', text: 'I see an error since this morning.' })
  await Bun.sleep(1_100)
  await world.apps.do('google', 'mail', { to: 'mia', from: 'otto', subject: 'Ein Wunsch für Zoë 📦', text: 'Could you ship to Norway, too?' })
  await world.program.runtime.appAsker.hurryConnection('finance', 'office')
  await until('both are open', async () => (await done('open')).length === 2, 30_000)
  const made = issues().filter(({ title }) => ['The cart is empty', 'Ein Wunsch für Zoë 📦'].includes(title))
  expect(made.map(({ title, type }) => [title, type]).toSorted()).toEqual([['Ein Wunsch für Zoë 📦', 'Task'], ['The cart is empty', 'Bug']])
  for (const { key } of made) await world.apps.do('jira', 'change', { issue: key, state: 'Done', person: 'eddie' })
  await until('both have their answer', async () => (await done('close')).length === 2, 100_000)
  const answers = mails().filter(({ subject }) => /^Re: /.test(subject))
  expect(answers.map(({ subject, text }) => [subject, text.trim()]).toSorted()).toEqual(made.map(({ key, title }) => [`Re: ${title}`, `${key} is done.`]).toSorted())
}, 150_000)
