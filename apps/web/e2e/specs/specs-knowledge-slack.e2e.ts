/**
 * SRC-13 (#916): threads that people save from Slack, on the local stack with its made-up Slack (`infra/dev/fake-documents.ts`) and
 * the real worker:
 *
 * - **Connecting**, at 320 px too: Slack is offered where the switch is on. The form has the text that the app is made from, and asks
 *   for the app's token and its signing secret. A refused token says so; neither secret is anywhere afterwards.
 * - **Saving**: an Editor chooses "Save to Specs" on a thread of twelve messages and picks the project in Slack's dialog. One file with
 *   twelve entries and the link is there. A message that is deleted in Slack is gone with the next sync. A Viewer cannot save one.
 * - **A private channel**: its members read the thread, and an Owner who is not in it does not learn that there is one.
 * axe on each step. What it shares with the other systems is tested by their files beside this one. Each test has an app and
 * channels of its own in the one workspace. The test hands Slack's signed messages to platform-api as Slack does.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { browserStorageText, en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const w = (key: string, values?: Record<string, string | number>) => en(`web.settings.connections.${key}`, values)
const JOBS_MS = 90_000

async function order<T = unknown>(command: 'slack' | 'slackchannel' | 'slackmessage' | 'slackaction', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** An app of this test alone, and channels that it is in. */
async function ownSlack() {
  const tag = randomUUID().slice(0, 8)
  const name = `specs-${tag}`
  const app = await order<{ token: string; signingSecret: string }>('slack', { app: name })
  const channel = async (title: string, people: string[], isPrivate = false) => {
    const channelName = `${title}-${tag}`
    await order('slackchannel', { channel: channelName, private: isPrivate, join: [...people, name] })
    return channelName
  }
  /** Brings Slack's message to platform-api, and answers what it says to Slack. */
  const bring = async (body: Record<string, unknown>) => {
    const sent = await order<{ headers: Record<string, string>; body: string }>('slackaction', { app: name, ...body })
    const answer = await fetch(`${stack.api}/api/v1/webhooks/slack`, { method: 'POST', headers: sent.headers, body: sent.body })
    expect(answer.status).toBe(200)
    return JSON.stringify(await answer.json())
  }
  const dialogOf = (by: string) => order<{ words: string; projects: string[] }>('slackaction', { by, dialog: true })
  return { tag, name, ...app, channel, bring, dialogOf }
}

async function switchOn(team: SpecsTeam): Promise<void> {
  await setFlag('specs.knowledge_threads', '--allow-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_threads'], { timeout: 30_000 }).toBe(true)
}

const field = (page: Page, name: string) => page.locator(`[data-connection-field="${name}"]`)
const file = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]').getByText(name, { exact: true }) })
const source = (page: Page) => page.locator('[data-knowledge-connected]')
const knowledge = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`

async function fits320(page: Page) {
  const before = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  for (const part of await page.locator('dialog[open] [data-dialog-body]').all()) expect(await part.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize(before)
}

test('an Owner connects a workspace of Slack with the token and the signing secret of the app', async ({ page, browser, browserName, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  // the refused token
  consoleGuard.allow(/status of 400/)
  const team = await specsTeam(browser, [])
  const slack = await ownSlack()
  const connect = page.locator('dialog[data-settings-dialog="connect"]')
  const open = async () => {
    await page.goto(`/o/${team.orgSlug}/settings/connections`)
    await page.getByRole('button', { name: w('connectTitle') }).click()
    await expect(page.locator('[data-choice="kind:notion"]')).toBeVisible()
  }
  await open()
  await expect(page.locator('[data-choice="kind:slack"]')).toHaveCount(0)
  await switchOn(team)
  await open()
  await page.locator('[data-choice="kind:slack"]').check()
  await expect(page.locator('[data-connection-rights="slack"] [data-connection-guide]')).toHaveAttribute('href', '/guides/connect-slack')
  // what the app is made from has the address of this Nexgile
  // only Chromium lets a test read the clipboard back
  if (browserName === 'chromium') await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.locator('[data-slack-app]').getByRole('button', { name: w('slack.manifestCopy') }).click()
  await expect(page.locator('[data-slack-app] [role="status"]')).toHaveText(en('web.common.valueCopied'))
  if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`${new URL(page.url()).origin}/api/v1/webhooks/slack`)
  await fits320(page)

  await field(page, 'name').fill('Our Slack')
  await field(page, 'token').fill('xoxb-made-up')
  const submit = connect.getByRole('button', { name: w('connect'), exact: true })
  await submit.click()
  await expect(field(page, 'signingSecret')).toHaveAttribute('aria-invalid', 'true')
  await expect(connect.getByText(w('slack.signingSecretMissing')).last()).toBeVisible()
  await field(page, 'signingSecret').fill(slack.signingSecret)
  await submit.click()
  await expect(field(page, 'token')).toHaveAttribute('aria-invalid', 'true')
  await expect(connect.getByText(w('slack.tokenRefused')).last()).toBeVisible()
  await fits320(page)
  await field(page, 'token').fill(slack.token)
  await submit.click()
  await expect(connect).toHaveCount(0)

  const card = page.locator('[data-connection]').filter({ has: page.getByRole('heading', { level: 2, name: 'Our Slack', exact: true }) })
  await expect(card).toHaveAttribute('data-connection-state', 'ok')
  await expect(card).toContainText(w('slack.sentIn'))
  await fits320(page)
  const stored = await browserStorageText(page)
  for (const secret of [slack.token, slack.signingSecret]) {
    expect(await page.content()).not.toContain(secret)
    expect(stored).not.toContain(secret)
  }
})

test('an Editor saves a thread of twelve messages; one that is deleted in Slack is gone here; a private one is for its members', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: 'Refunds', key: 'REF' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const slack = await ownSlack()
  await switchOn(team)
  await clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'slack', name: 'Our Slack', credential: { token: slack.token, signingSecret: slack.signingSecret } } }, { idempotencyKey: randomUUID() })
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const shop = await slack.channel('shop', ['Eddie Editor', 'Mia Member', 'Victor Viewer'])
  const leads = await slack.channel('leads', ['Eddie Editor'], true)
  const { ts } = await order<{ ts: string }>('slackmessage', { channel: shop, by: 'Eddie Editor', text: `Who approves a refund over 500, ${slack.tag}?` })
  await order('slackmessage', { channel: shop, by: 'Mia Member', text: 'The shop lead, says <https://fabrikam.test/rules|the rule>.', thread: ts, answers: 9 })
  const { ts: wrong } = await order<{ ts: string }>('slackmessage', { channel: shop, by: 'Mia Member', text: `Nobody at all, zebra${slack.tag}.`, thread: ts })
  const thread = `Who approves a refund over 500, ${slack.tag}?.md`
  const opened = editor.locator('[data-knowledge-text]')

  await test.step('a Viewer of the project is told that they cannot add files', async () => {
    await slack.bring({ by: 'Victor Viewer', channel: shop, ts })
    expect((await slack.dialogOf('Victor Viewer')).projects).toEqual([])
  })

  await test.step('the Editor picks the project, and one file with twelve entries and the link is there', async () => {
    expect(await slack.bring({ by: 'Eddie Editor', channel: shop, ts })).toBe('{}')
    expect((await slack.dialogOf('Eddie Editor')).projects).toEqual(['Refunds (REF)'])
    expect(await slack.bring({ by: 'Eddie Editor', project: 'Refunds' })).toContain('Saved in *Refunds*')
    await openShown(editor, team, knowledge(team, project.key), editor.locator('[data-knowledge-panel]'))
    // the page shows it without a reload
    await expect(file(editor, thread)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: JOBS_MS })
    await expect(file(editor, thread)).toContainText('Conversation')
    await expect(editor.locator('[data-knowledge-file]')).toHaveCount(1)
    await expectNoSeriousViolations(editor)
    await file(editor, thread).getByRole('link', { name: /^Read the text of/ }).click()
    await expect(opened).toContainText('12 messages')
    // eight of them are "Answer n", and nobody's name is in it
    for (const words of ['EE', 'MM', 'the rule', 'Answer 9', `zebra${slack.tag}`]) await expect(opened).toContainText(words)
    await expect(opened).not.toContainText('Eddie')
    await expect(editor.getByRole('link', { name: `Open the original of ${thread} in a new tab` })).toHaveAttribute('href', new RegExp(`^https://fabrikam\\.slack\\.com/archives/\\w+/p${ts.replace('.', '')}$`))
  })

  await test.step('a private channel: its member sees the thread, and the Owner does not', async () => {
    const { ts: secret } = await order<{ ts: string }>('slackmessage', { channel: leads, by: 'Eddie Editor', text: `Which margin, ${slack.tag}?`, answers: 1 })
    await slack.bring({ by: 'Eddie Editor', channel: leads, ts: secret })
    expect(await slack.bring({ by: 'Eddie Editor', project: 'Refunds' })).toContain('Saved in *Refunds*')
    await openShown(editor, team, knowledge(team, project.key), editor.locator('[data-knowledge-panel]'))
    await expect(file(editor, `Which margin, ${slack.tag}?.md`)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: JOBS_MS })
    for (const who of [page, viewer]) {
      await openShown(who, team, knowledge(team, project.key), who.locator('[data-knowledge-search]'))
      await who.locator('[data-knowledge-search]').fill(`margin ${slack.tag}`)
      await who.keyboard.press('Enter')
      await expect(who.locator('[data-knowledge-no-hits], [data-knowledge-hits]').first()).toBeVisible()
      await expect(who.getByText('Which margin')).toHaveCount(0)
    }
    // of the public channel the Viewer, who is in the workspace, reads the thread
    await expect(file(viewer, thread)).toBeVisible()
  })

  await test.step('a message that is deleted in Slack is gone here after the next sync', async () => {
    await order('slackmessage', { channel: shop, ts: wrong, delete: true })
    // the thread is sent once more, which reads it now and not in an hour
    await slack.bring({ by: 'Eddie Editor', channel: shop, ts })
    expect(await slack.bring({ by: 'Eddie Editor', project: 'Refunds' })).toContain('is read again now')
    await expect(async () => {
      await openShown(editor, team, knowledge(team, project.key), file(editor, thread))
      await file(editor, thread).getByRole('link', { name: /^Read the text of/ }).click()
      await expect(opened).toContainText('11 messages', { timeout: 5000 })
    }).toPass({ timeout: JOBS_MS })
    await expect(opened).not.toContainText(`zebra${slack.tag}`)
  })

  await test.step('who manages connections sees the source with its last run, and nothing to choose', async () => {
    await openShown(page, team, knowledge(team, project.key), source(page))
    await expect(source(page)).toContainText('Slack')
    await expect(source(page)).toHaveAttribute('data-knowledge-connected-phase', 'synced')
    await fits320(page)
  })
})
