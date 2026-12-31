/**
 * DOR-4 and DOR-5 (#2309, #2310, docs/cloud/chat-programs.md, docs/cloud/slack.md): the whole way with the made-up Slack of the stack and a real workspace
 * container (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise).
 *
 * An administrator makes the app from the file and lets it in over the page of Slack. Then only Slack is used: somebody reports a mistake with a picture and
 * mentions the bot below it, links their account, answers the question of the thread with a button, and gets the pull request. They go on in the app, which
 * Slack says above the next answer, and merge there, which the message of the end says from then on.
 */
import { writeFileSync } from 'node:fs'
import type { Page, TestInfo } from '@playwright/test'
import { lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { bash, note, plays, report, turnDoors } from './support/door.ts'
import { setChatPrograms } from './support/chat-programs.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { landingPush, threadBranchIn } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { MADE_UP_SLACK, slack } from './support/slack.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.describe.configure({ timeout: 600_000 })

const CHANNEL = 'shop-bugs'
const words = (key: string, values: Record<string, string> = {}): string => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{{${name}}}`, value), en(`web.chatPrograms.${key}`))
const shot = async (page: Page, testInfo: TestInfo, name: string) => testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })

/** For the closing comment: `SHOTS=<folder>`. */
const keep = async (name: string): Promise<void> => { if (process.env.SHOTS) writeFileSync(`${process.env.SHOTS}/${name}.json`, JSON.stringify(await slack.state())) }

test.afterEach(async ({ org }) => { await deleteWorkspaces(org) })

/** Settings, Chat programs: the app is made from the file and let in, all on the pages that a person sees. */
async function connect(page: Page, org: TestOrg): Promise<void> {
  await page.goto(`/o/${org.slug}/settings/chat-programs`)
  await page.locator('[data-chat-connect]').click()
  const form = page.getByRole('dialog')
  const [made] = await Promise.all([page.context().waitForEvent('page'), form.locator('[data-chat-make]').click()])
  await made.getByRole('button', { name: 'Create' }).click()
  // the address of the platform has answered Slack's question, although nothing is connected yet
  await expect(made.getByText("didn't answer the challenge")).toHaveCount(0)
  const values: Array<[string, string]> = []
  for (const [field, label] of [['clientId', 'Client ID'], ['clientSecret', 'Client Secret'], ['signingSecret', 'Signing Secret']] as const) values.push([field, await made.getByLabel(label).inputValue()])
  await made.close()
  for (const [field, value] of values) await form.locator(`[data-chat-field="${field}"]`).fill(value)
  await form.locator('[data-chat-connect-now]').click()
  await page.waitForURL((url) => url.href.startsWith(MADE_UP_SLACK))
  await expect(page.locator('body')).toContainText('app_mentions:read')
  await page.getByText('Adam Admin').click()
  await expect(page.locator('[data-chat-installed="ok"]')).toHaveText(words('installed.ok'))
  await expect(page.locator('[data-chat-program]')).toHaveAttribute('data-state', 'works')
}

/** A made-up picture, as somebody takes one of a page. */
async function basket(page: Page): Promise<string> {
  const other = await page.context().newPage()
  await other.setContent('<h1>Basket</h1><p>Voucher SUMMER</p><h2>Total 0.00</h2>')
  const picture = await other.screenshot({ clip: { x: 0, y: 0, width: 320, height: 200 } })
  await other.close()
  return picture.toString('base64')
}

test('a mistake with a picture in a channel: mentioned, asked, answered, pull request, gone on with in the app and merged there @slow', async ({ page, org, requestGuard, fakeGithub, scriptedModel }, testInfo) => {
  requestGuard.allow(MADE_UP_SLACK)
  let seen = ''
  let checksPass = async (): Promise<void> => {}
  const model = await scriptedModel(plays((body, done, text) => {
    seen = text
    if (done === 0) {
      return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'blocked', summary: 'The voucher is taken off twice.', did: 'Read the basket.', waits_on: 'a decision', question: { text: 'Should a voucher ever make a total negative?', suggestions: ['No, stop at zero', 'Yes, as credit'] } } }] }
    }
    if (done === 1) return bash(body, note('zero'))
    if (done === 2) return bash(body, landingPush(body))
    if (done === 3) return bash(body, `gh pr create --base main --head ${threadBranchIn(toolResultTexts(body))} --title 'The total stops at zero' --body 'The voucher was taken off twice.'`)
    if (done === 4) void checksPass()
    if (done === 4) return report(body, 'The discount was taken off twice. Changed 1 file.')
    if (lastUserText(body).includes('Merge pull request #1')) return lastMessageRole(body) === 'tool' ? report(body, 'It is merged.') : bash(body, 'gh pr merge 1 --merge')
    if (text.includes('say it in the notes')) {
      if (done === 5) return bash(body, note('said'))
      if (done === 6) return bash(body, landingPush(body))
      if (done === 7) return report(body, 'It stands in the notes now.')
    }
    return undefined
  }))
  await slack.reset()
  await turnDoors(org, true)
  await setChatPrograms(page.request, org, true)
  const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
  const repo = installed.repositories[0]!.fullName
  checksPass = async () => { await fakeGithub.changePullRequest(repo, 1, 'checks', { conclusion: 'success' }) }
  await connect(page, org)

  // the bot is invited, and the channel gets the repository in the settings
  await slack.does('channel', { name: CHANNEL, people: ['mia', 'eddie', 'olivia'] })
  await slack.does('invite', { person: 'mia', channel: CHANNEL })
  await page.goto(`/o/${org.slug}/settings/chat-programs`)
  const row = page.getByRole('table', { name: words('rooms.title') }).getByRole('row').filter({ hasText: CHANNEL })
  await expect(row).toBeVisible()
  await row.locator('[data-chat-change]').click()
  const form = page.getByRole('dialog')
  await form.locator('select').first().selectOption({ label: repo })
  await shot(page, testInfo, 'channel')
  await form.locator('[data-chat-save]').click()
  await expect(form).toHaveCount(0)
  await expect(row).toContainText(repo)

  // only Slack from here on: the mistake with a picture, and the mention below it
  const { ts } = await slack.does('say', { person: 'mia', channel: CHANNEL, text: 'The basket shows 0.00 after a voucher.', mention: false, files: [{ name: 'basket.png', base64: await basket(page) }] })
  await slack.does('say', { person: 'mia', channel: CHANNEL, text: 'fix this', thread_ts: ts })
  await slack.waitFor(CHANNEL, ts, 'Connect your account first')
  const mia = (await slack.under(CHANNEL, ts))[0]!.user
  const own = (await slack.direct(mia))!
  const offer = (await slack.messages(own)).at(-1)!
  await page.goto(offer.buttons[0]!.link!)
  await page.locator('[data-chat-claim]').click()
  const number = (await page.locator('main p.font-mono').innerText()).trim()
  await shot(page, testInfo, 'number')
  await slack.does('say', { person: 'mia', text: number })
  await expect(page.locator('[data-chat-linked]')).toBeVisible()

  // the mention has waited for the account and goes on by itself
  const question = await slack.waitFor(CHANNEL, ts, 'Should a voucher ever make a total negative?')
  // the words above and the picture, which lies in the workspace
  expect(seen).toContain('The basket shows 0.00 after a voucher.')
  expect(seen).toMatch(/threads\/pasted\/[^`]+-basket\.png/)
  // "fix this" is not what it is about: the message above says that
  expect(question.text).toContain('The basket shows 0.00 after a voucher.')
  await slack.press('mia', CHANNEL, question, 'No, stop at zero')
  const finished = await slack.waitFor(CHANNEL, ts, 'The discount was taken off twice.')
  expect(finished.text).toContain('Pull request #1 waits for a review.')
  expect(seen).toContain('No, stop at zero')
  const pulls = await fakeGithub.pullRequests(repo)
  expect(pulls.map((one) => [one.title, one.state])).toEqual([['The total stops at zero', 'open']])
  // the checks at its host stand in the same message; a pull request is read again every two minutes, should the first look have come before them
  expect((await slack.waitFor(CHANNEL, ts, 'Checks green', 220_000)).ts).toBe(finished.ts)
  await keep('state-finished')

  // the button leads to what was changed; what is written in the app stands in Slack too, above what answers it
  await page.goto(finished.buttons.find((one) => one.words === 'Review changes')!.link!)
  await expect(page.getByTestId('thread-review').locator('[data-review-file="notes.txt"]')).toHaveAttribute('data-status', 'added', { timeout: 60_000 })
  await shot(page, testInfo, 'review')
  const pane = page.getByTestId('thread-pane')
  await pane.getByTestId('thread-pane-review').click()
  const box = pane.locator('textarea, [contenteditable="true"]').filter({ visible: true }).last()
  await box.fill('Please say it in the notes, for Austria too.')
  await box.press('Enter')
  await slack.waitFor(CHANNEL, ts, 'answered in Cowork')
  const second = await slack.waitFor(CHANNEL, ts, 'It stands in the notes now.')
  const all = (await slack.under(CHANNEL, ts)).map((one) => one.text)
  const written = all.findIndex((one) => one.startsWith('Olivia Owner answered in Cowork:') && one.includes('Please say it in the notes, for Austria too.'))
  expect(written).toBeGreaterThan(all.findIndex((one) => one.includes('The discount was taken off twice.')))
  expect(written).toBeLessThan(all.findIndex((one) => one.includes('It stands in the notes now.')))

  // merged by the press of a person, and Slack says that too
  expect(second.text).toContain('Pull request #1 waits for a review.')
  await page.locator('[data-pr-action="merge_it"]').filter({ visible: true }).first().click()
  await expect.poll(async () => (await fakeGithub.pullRequests(repo)).map((one) => one.state), { timeout: 60_000 }).toEqual(['closed'])
  await slack.waitFor(CHANNEL, ts, 'Pull request #1 was merged.')
  await slack.waitFor(CHANNEL, ts, 'Olivia Owner answered in Cowork:\n\n> Merge pull request #1.')
  // what it said before stays there
  await slack.waitFor(CHANNEL, ts, 'It stands in the notes now.')
  await keep('state-merged')
  expect((await slack.state()).problems).toEqual([])
})
