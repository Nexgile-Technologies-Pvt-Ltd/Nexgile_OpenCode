/**
 * SRC-13 (#916): threads that people save from Microsoft Teams, on the local stack with its made-up Teams
 * (`infra/dev/fake-documents.ts`) and the real worker:
 *
 * - **Connecting**, at 320 px too: Teams is offered where the switch is on. The form has the address for the customer's bot and the app
 *   to download, which names that bot. A refused secret says so, and the secret is nowhere afterwards. A later secret is entered
 *   without the app's id, which stays.
 * - **Saving**: an Editor chooses "Save to Specs" on a thread of twelve messages, and Teams shows the dialog that platform-api answers. One
 *   file with twelve entries and the link is there. A message that is deleted in Teams is gone with the next sync. A Viewer cannot save.
 * - **A private channel**: its members read the thread, and an Owner who is not in it does not learn that there is one.
 * axe on each step. Each test has an app, a team and channels of its own in the one tenant. The made-up Teams brings its signed messages to
 * platform-api, and answers with what it would show.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { browserStorageText, en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const MEMBER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const w = (key: string, values?: Record<string, string | number>) => en(`web.settings.connections.${key}`, values)
const JOBS_MS = 90_000

async function order<T = unknown>(command: 'app' | 'teams' | 'teamschannel' | 'teamsmessage' | 'teamsaction', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** What Teams shows after somebody chose the action, or pressed the button of its dialog. */
interface Shown {
  words: string
  projects: string[]
  chosen: string | null
  link: string | null
}

/** An app of this test alone, and a team that has it. */
async function ownTeams(...members: string[]) {
  const tag = randomUUID().slice(0, 8)
  const clientId = randomUUID()
  const secret = `made-up-${tag}-secret`
  await order('app', { clientId, name: `Specs ${tag}`, secret, permissions: [] })
  const team = `Shop ${tag}`
  await order('teams', { team, owner: 'admin@acme.test', join: members, app: clientId })
  const channel = async (title: string, more: Record<string, unknown> = {}) => {
    const name = `${team}/${title}`
    await order('teamschannel', { channel: name, ...more })
    return name
  }
  const { tenantId } = ((await (await fetch(`${stack.fakeDocuments}/_dev`)).json()) as { teams: { tenantId: string } }).teams
  const act = (body: Record<string, unknown>) => order<Shown>('teamsaction', { app: clientId, url: `${stack.api}/api/v1/webhooks/teams`, ...body })
  return { tag, clientId, secret, tenantId, channel, act }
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

test('an Owner connects Teams with the app of its bot, which they download for their IT; a new secret keeps the app', async ({ page, browser, browserName, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  // the refused secret
  consoleGuard.allow(/status of 400/)
  const team = await specsTeam(browser, [])
  const teams = await ownTeams()
  const connect = page.locator('dialog[data-settings-dialog="connect"]')
  const open = async () => {
    await page.goto(`/o/${team.orgSlug}/settings/connections`)
    await page.getByRole('button', { name: w('connectTitle') }).click()
    await expect(page.locator('[data-choice="kind:notion"]')).toBeVisible()
  }
  await open()
  await expect(page.locator('[data-choice="kind:teams"]')).toHaveCount(0)
  await switchOn(team)
  await open()
  await page.locator('[data-choice="kind:teams"]').check()
  await expect(page.locator('[data-connection-rights="teams"] [data-connection-guide]')).toHaveAttribute('href', '/guides/connect-teams')

  // the address for the bot, and the app, which there is only with the bot's id
  const app = page.locator('[data-teams-app]')
  const origin = new URL(page.url()).origin
  // only Chromium lets a test read the clipboard back
  if (browserName === 'chromium') await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await app.locator('[data-told="endpoint"]').getByRole('button').click()
  await expect(app.locator('[data-told="endpoint"] [role="status"]')).toHaveText(en('web.common.valueCopied'))
  if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${origin}/api/v1/webhooks/teams`)
  const download = app.getByRole('button', { name: w('teams.download') })
  await download.click()
  await expect(app.getByText(w('teams.downloadNoId'))).toBeVisible()
  await field(page, 'clientId').fill(teams.clientId)
  await expect(app.getByText(w('teams.downloadNoId'))).toHaveCount(0)
  const [saved] = await Promise.all([page.waitForEvent('download'), download.click()])
  expect(saved.suggestedFilename()).toBe('nexgile-specs-teams.zip')
  const entries = unzipSync(new Uint8Array(readFileSync(await saved.path())))
  expect(Object.keys(entries).sort()).toEqual(['color.png', 'manifest.json', 'outline.png'])
  expect(JSON.parse(strFromU8(entries['manifest.json']!))).toMatchObject({ id: teams.clientId, bots: [{ botId: teams.clientId }], developer: { websiteUrl: origin } })
  await expect(app.getByText(w('teams.downloaded', { file: 'nexgile-specs-teams.zip' }))).toBeVisible()
  await fits320(page)

  await field(page, 'name').fill('Our Teams')
  await field(page, 'secret').fill('made-up-other-secret')
  const submit = connect.getByRole('button', { name: w('connect'), exact: true })
  await submit.click()
  await expect(field(page, 'tenant')).toHaveAttribute('aria-invalid', 'true')
  await field(page, 'tenant').fill(teams.tenantId)
  await submit.click()
  await expect(field(page, 'secret')).toHaveAttribute('aria-invalid', 'true')
  await expect(connect.getByText(w('problem.credentialRefused')).last()).toBeVisible()
  await fits320(page)
  await field(page, 'secret').fill(teams.secret)
  await submit.click()
  await expect(connect).toHaveCount(0)

  const card = page.locator('[data-connection]').filter({ has: page.getByRole('heading', { level: 2, name: 'Our Teams', exact: true }) })
  await expect(card).toHaveAttribute('data-connection-state', 'ok')
  await expect(card).toContainText(w('teams.sentIn'))
  await fits320(page)

  await test.step('a new secret is entered without the id of the app, which is told where the name is changed', async () => {
    await card.locator('[data-connection-action="credential"]').click()
    const replace = page.locator('dialog[data-settings-dialog="replace-connection-credential"]')
    await expect(replace.locator('[data-connection-field="clientId"]')).toHaveCount(0)
    await order('app', { clientId: teams.clientId, name: `Specs ${teams.tag}`, secret: `made-up-${teams.tag}-newer`, permissions: [] })
    await field(page, 'secret').fill(`made-up-${teams.tag}-newer`)
    await replace.getByRole('button', { name: w('credentialSave'), exact: true }).click()
    await expect(replace).toHaveCount(0)
    await expect(card).toHaveAttribute('data-connection-state', 'ok')
    await card.locator('[data-connection-action="edit"]').click()
    const edit = page.locator('dialog[data-settings-dialog="edit-connection"]')
    const [again] = await Promise.all([page.waitForEvent('download'), edit.getByRole('button', { name: w('teams.download') }).click()])
    expect(strFromU8(unzipSync(new Uint8Array(readFileSync(await again.path())))['manifest.json']!)).toContain(teams.clientId)
    await fits320(page)
    await edit.getByRole('button', { name: en('cloud.common.cancel') }).click()
  })

  const stored = await browserStorageText(page)
  for (const secret of [teams.secret, `made-up-${teams.tag}-newer`]) {
    expect(await page.content()).not.toContain(secret)
    expect(stored).not.toContain(secret)
  }
})

test('an Editor saves a thread of twelve messages; one that is deleted in Teams is gone here; a private one is for its members', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: 'Refunds', key: 'REF' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const teams = await ownTeams(EDITOR, MEMBER, VIEWER)
  await switchOn(team)
  await clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'teams', name: 'Our Teams', tenant: teams.tenantId, clientId: teams.clientId, credential: { secret: teams.secret } } }, { idempotencyKey: randomUUID() })
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const shop = await teams.channel('Decisions')
  const leads = await teams.channel('Leads', { kind: 'private', join: [EDITOR], app: teams.clientId })
  const { id } = await order<{ id: string }>('teamsmessage', { channel: shop, by: EDITOR, text: `<p>Who approves a refund over 500, ${teams.tag}?</p>` })
  await order('teamsmessage', { channel: shop, by: MEMBER, text: '<p>The shop lead, says <a href="https://fabrikam.test/rules">the rule</a>.</p>', thread: id, answers: 9 })
  const { id: wrong } = await order<{ id: string }>('teamsmessage', { channel: shop, by: MEMBER, text: `<p>Nobody at all, zebra${teams.tag}.</p>`, thread: id })
  const thread = `Who approves a refund over 500, ${teams.tag}?.md`
  const opened = editor.locator('[data-knowledge-text]')

  await test.step('a Viewer of the project is told that they cannot add files', async () => {
    const told = await teams.act({ by: VIEWER, channel: shop, id })
    expect([told.projects, told.words]).toEqual([[], expect.stringContaining('no project in Specs that you may add files to')])
  })

  await test.step('the Editor picks the project, and one file with twelve entries and the link is there', async () => {
    // on an answer in the thread: the whole thread is meant
    expect((await teams.act({ by: EDITOR, channel: shop, id: wrong })).projects).toEqual(['Refunds (REF)'])
    const saved = await teams.act({ by: EDITOR, project: 'Refunds' })
    expect([saved.words, saved.link]).toEqual([expect.stringContaining('Saved in Refunds'), `${new URL(editor.url()).origin}${knowledge(team, project.key)}`])
    await openShown(editor, team, knowledge(team, project.key), editor.locator('[data-knowledge-panel]'))
    // the page shows it without a reload
    await expect(file(editor, thread)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: JOBS_MS })
    await expect(file(editor, thread)).toContainText('Conversation')
    await expect(editor.locator('[data-knowledge-file]')).toHaveCount(1)
    await expectNoSeriousViolations(editor)
    await file(editor, thread).getByRole('link', { name: /^Read the text of/ }).click()
    await expect(opened).toContainText('12 messages')
    // nine of them are "Answer n", and nobody's name is in it
    for (const words of ['the rule', 'Answer 9', `zebra${teams.tag}`]) await expect(opened).toContainText(words)
    for (const name of ['Eddie', 'Mia', 'editor@']) await expect(opened).not.toContainText(name)
    await expect(editor.getByRole('link', { name: `Open the original of ${thread} in a new tab` })).toHaveAttribute('href', new RegExp(`^https://teams\\.microsoft\\.com/l/message/.*/${id}`))
  })

  await test.step('a private channel: its member sees the thread, and the Owner does not', async () => {
    const { id: secret } = await order<{ id: string }>('teamsmessage', { channel: leads, by: EDITOR, text: `<p>Which margin, ${teams.tag}?</p>`, answers: 1 })
    // the project of the last time is chosen already
    expect((await teams.act({ by: EDITOR, channel: leads, id: secret })).chosen).toBe('Refunds (REF)')
    expect((await teams.act({ by: EDITOR, project: 'Refunds' })).words).toContain('Saved in Refunds')
    // the Viewer is in the team and not in this channel
    expect((await teams.act({ by: VIEWER, channel: leads, id: secret })).projects).toEqual([])
    await openShown(editor, team, knowledge(team, project.key), editor.locator('[data-knowledge-panel]'))
    await expect(file(editor, `Which margin, ${teams.tag}?.md`)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: JOBS_MS })
    for (const who of [page, viewer]) {
      await openShown(who, team, knowledge(team, project.key), who.locator('[data-knowledge-search]'))
      await who.locator('[data-knowledge-search]').fill(`margin ${teams.tag}`)
      await who.keyboard.press('Enter')
      await expect(who.locator('[data-knowledge-no-hits], [data-knowledge-hits]').first()).toBeVisible()
      await expect(who.getByText('Which margin')).toHaveCount(0)
    }
    // of the standard channel the Viewer, who is in the team, reads the thread
    await expect(file(viewer, thread)).toBeVisible()
  })

  await test.step('a message that is deleted in Teams is gone here after the next sync', async () => {
    await order('teamsmessage', { channel: shop, id: wrong, delete: true })
    // the thread is sent once more, which reads it now and not in an hour
    await teams.act({ by: EDITOR, channel: shop, id })
    expect((await teams.act({ by: EDITOR, project: 'Refunds' })).words).toContain('is read again now')
    await expect(async () => {
      await openShown(editor, team, knowledge(team, project.key), file(editor, thread))
      await file(editor, thread).getByRole('link', { name: /^Read the text of/ }).click()
      await expect(opened).toContainText('11 messages', { timeout: 5000 })
    }).toPass({ timeout: JOBS_MS })
    await expect(opened).not.toContainText(`zebra${teams.tag}`)
  })

  await test.step('who manages connections sees the source with its last run, and nothing to choose', async () => {
    await openShown(page, team, knowledge(team, project.key), source(page))
    await expect(source(page)).toContainText('Microsoft Teams')
    await expect(source(page)).toHaveAttribute('data-knowledge-connected-phase', 'synced')
    await fits320(page)
  })
})
