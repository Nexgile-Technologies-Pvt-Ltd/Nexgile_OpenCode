/**
 * DOR-6 (#2311, docs/cloud/teams.md): the whole way with the made-up Microsoft Teams of the stack and a real workspace container
 * (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise).
 *
 * An administrator connects the bot, and gives the app file to Teams. Then only Teams is used: somebody reports a mistake with a picture and mentions the bot below
 * it, links their account, answers the question of the thread in their own words, stops it, starts again and gets the pull request. At the end the team takes its
 * consent back, which the page says by the name of the team, and gives it again.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import type { Page, TestInfo } from '@playwright/test'
import { offeredToolName, toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { setChatPrograms } from './support/chat-programs.ts'
import { bash, note, plays, report, turnDoors } from './support/door.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { landingPush, threadBranchIn } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { BOT, teams } from './support/teams.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.describe.configure({ timeout: 600_000 })

const [TEAM, CHANNEL] = ['Web shop', 'Bugs']
const PLACE = `${TEAM}/${CHANNEL}`
const words = (key: string, values: Record<string, string | number> = {}): string => en(`web.chatPrograms.${key}`, values)
const shot = async (page: Page, testInfo: TestInfo, name: string) => testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
/** For the closing comment: `SHOTS=<folder>`. */
const keep = async (page: Page | null, name: string): Promise<void> => {
  const folder = process.env.SHOTS
  if (folder) await (page ? page.screenshot({ path: `${folder}/${name}.png` }) : teams.state().then((state) => writeFileSync(`${folder}/${name}.json`, JSON.stringify(state))))
}

test.afterEach(async ({ org }) => { await deleteWorkspaces(org) })

/** Settings, Chat programs: the bot gets the address from the form, the form what stands on the pages of Microsoft, and Teams the file of the card. */
async function connect(page: Page, org: TestOrg): Promise<void> {
  await page.goto(`/o/${org.slug}/settings/chat-programs`)
  await page.locator('[data-chat-connect]').click()
  const form = page.getByRole('dialog')
  await form.locator('[data-choice="kind:teams"]').check()
  const address = /https?:\/\/\S+\/api\/v1\/webhooks\/chat\/[0-9a-f-]{36}/
  await expect(form.locator('[data-told="chat-endpoint"]')).toContainText(address)
  await teams.does('bot', { messaging_endpoint: address.exec(await form.locator('[data-told="chat-endpoint"]').innerText())![0] })
  const secret = form.locator('[data-chat-field="secret"]')
  await form.locator('[data-chat-field="appId"]').fill(BOT.appId)
  await form.locator('[data-chat-field="tenant"]').fill(BOT.tenant)
  // the number of the secret in place of the secret, which stands beside it: said under the field. A wrong one: Microsoft says no
  await secret.fill('0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9')
  await form.locator('[data-chat-connect-now]').click()
  await expect(secret).toHaveAccessibleDescription(/Secret ID/)
  await secret.fill('not-this-one')
  await form.locator('[data-chat-connect-now]').click()
  await expect(form.locator('[data-chat-refused]')).toHaveText(words('word.badProof'))
  await secret.fill(BOT.secret)
  await form.locator('[data-chat-connect-now]').click()
  await expect(form).toHaveCount(0)
  const card = page.locator('[data-chat-program="teams"]')
  await expect(card).toHaveAttribute('data-state', 'works')
  const coming = page.waitForEvent('download')
  await card.locator('[data-chat-app-file] [data-chat-file]').click()
  await teams.does('app_file', { base64: readFileSync(await (await coming).path()).toString('base64') })
}

/** A made-up picture, as somebody takes one of a page. */
async function basket(page: Page): Promise<string> {
  const other = await page.context().newPage()
  await other.setContent('<h1>Basket</h1><p>Voucher SUMMER</p><h2>Total 0.00</h2>')
  const picture = await other.screenshot({ clip: { x: 0, y: 0, width: 320, height: 200 } })
  await other.close()
  return picture.toString('base64')
}

test('a mistake with a picture in a channel: mentioned, asked, answered in own words, stopped, begun again, pull request; then a consent is taken back @slow', async ({ page, org, consoleGuard, fakeGithub, scriptedModel }, testInfo) => {
  consoleGuard.allow(/status of 40[09]/)
  let seen = ''
  const model = await scriptedModel(plays((body, all, text) => {
    seen = text
    // the same thread goes on after the stop, so what was asked before it counts too
    const asked = toolResultTexts(body).filter((one) => one.startsWith('Report recorded (blocked)')).length
    const done = all - asked
    if (!text.includes('from the beginning')) {
      const asks = (text: string, suggestions: string[]) => ({ toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'blocked', summary: 'The voucher is taken off twice.', did: 'Read the basket.', waits_on: 'a decision', question: { text, suggestions } } }] })
      return asked === 0 ? asks('What is the lowest total that an order may have?', []) : asks('For which countries?', ['Austria', 'All of them'])
    }
    if (done === 0) return bash(body, note('zero'))
    if (done === 1) return bash(body, landingPush(body))
    if (done === 2) return bash(body, `gh pr create --base main --head ${threadBranchIn(toolResultTexts(body))} --title 'The total stops at zero' --body 'The voucher was taken off twice.'`)
    if (done === 3) return report(body, 'The discount was taken off twice. Changed 1 file.')
    return undefined
  }))
  await teams.reset()
  await turnDoors(org, true)
  await setChatPrograms(page.request, org, true)
  const { installed } = await createReadyWorkspace(page, org, { fakeGithub, model })
  const repo = installed.repositories[0]!.fullName
  await connect(page, org)

  // an owner takes the app into the team, and agrees there. The channel gets the repository in the settings
  await teams.does('team', { name: TEAM, owner: 'adam', channels: [CHANNEL] })
  await teams.does('join', { person: 'mia', in: PLACE })
  await teams.does('install', { person: 'adam', in: PLACE })
  await teams.waitFor(PLACE, null, 'Hello.')
  await page.goto(`/o/${org.slug}/settings/chat-programs`)
  const row = page.getByRole('table', { name: words('rooms.title') }).getByRole('row').filter({ hasText: CHANNEL })
  await expect(row).toBeVisible()
  await row.locator('[data-chat-change]').click()
  const form = page.getByRole('dialog')
  await form.locator('select').first().selectOption({ label: repo })
  await form.locator('[data-chat-save]').click()
  await expect(form).toHaveCount(0)
  await expect(row).toContainText(repo)

  // only Teams from here on: the mistake with a picture, and the mention below it
  const { id: root } = await teams.does('say', { person: 'mia', in: PLACE, text: 'The basket shows 0.00 after a voucher.', mention: false, files: [{ name: 'basket.png', type: 'image/png', base64: await basket(page) }] })
  await teams.does('say', { person: 'mia', in: PLACE, text: 'fix this', reply_to: root })
  await teams.waitFor(PLACE, root, 'Connect your account first')
  const offer = await teams.waitFor('mia', null, 'Connect')
  await page.goto(offer.buttons.find((one) => one.link)!.link!)
  await page.locator('[data-chat-claim]').click()
  const number = (await page.locator('main p.font-mono').innerText()).trim()
  await teams.does('say', { person: 'mia', text: number })
  await expect(page.locator('[data-chat-linked]')).toBeVisible()

  // the mention has waited for the account and goes on by itself, with the words above it and the picture, which lies in the workspace
  const question = await teams.waitFor(PLACE, root, 'What is the lowest total that an order may have?')
  expect(seen).toContain('The basket shows 0.00 after a voucher.')
  expect(seen).toMatch(/threads\/pasted\/[^`]+\.png/)
  expect(question.text).toContain('The basket shows 0.00 after a voucher.')
  await teams.press('mia', question, 'Write an answer')
  await expect.poll(async () => (await teams.messages(PLACE)).find((one) => one.id === question.id)!.buttons.map((one) => one.label)).toContain('Send')
  await keep(null, 'teams-form')
  await teams.press('mia', (await teams.messages(PLACE)).find((one) => one.id === question.id)!, 'Send', { answer: 'One cent, never less' })
  const second = await teams.waitFor(PLACE, root, 'For which countries?')
  expect(second.buttons.map((one) => one.label).slice(0, 3)).toEqual(['Austria', 'All of them', 'Write an answer'])
  expect(seen).toContain('One cent, never less')
  await keep(null, 'teams-answered')

  // stopped, and begun again: written without the name of the bot, because the team has agreed that it reads there
  await teams.does('say', { person: 'mia', in: PLACE, text: 'stop', reply_to: root, mention: false })
  await teams.waitFor(PLACE, root, /stopped/i)
  await teams.does('say', { person: 'mia', in: PLACE, text: 'Do it once more from the beginning, and stop at zero', reply_to: root })
  const finished = await teams.waitFor(PLACE, root, 'The discount was taken off twice.')
  expect(finished.text).toContain('Pull request #1 waits for a review.')
  expect((await fakeGithub.pullRequests(repo)).map((one) => [one.title, one.state])).toEqual([['The total stops at zero', 'open']])
  await keep(null, 'teams-finished')
  await page.goto(finished.buttons.find((one) => one.label === 'Review changes')!.link!)
  await expect(page.getByTestId('thread-review').locator('[data-review-file="notes.txt"]')).toHaveAttribute('data-status', 'added', { timeout: 60_000 })
  await shot(page, testInfo, 'review')

  // the team takes its consent back, and the page says which team it is. Then it agrees again
  await page.goto(`/o/${org.slug}/settings/chat-programs`)
  const card = page.locator('[data-chat-program="teams"]')
  await expect(card).toHaveAttribute('data-state', 'works')
  await keep(page, 'teams-page')
  await teams.does('consent', { in: PLACE, rights: [] })
  await card.locator('[data-chat-check]').click()
  await expect(card).toHaveAttribute('data-state', 'missing')
  await expect(card.locator('[data-chat-right-where]')).toHaveText(words('missingIn', { where: TEAM! }))
  await keep(page, 'teams-page-missing')
  await teams.does('consent', { in: PLACE, rights: ['ChannelMessage.Read.Group'] })
  await card.locator('[data-chat-check]').click()
  await expect(card).toHaveAttribute('data-state', 'works')
})
