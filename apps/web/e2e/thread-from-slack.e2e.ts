/**
 * DOR-4 and DOR-5 (#2309, #2310, docs/cloud/chat-programs.md, docs/cloud/slack.md): the whole way with the made-up Slack of the stack and a real workspace
 * container (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise).
 *
 * An administrator makes the app from the file and lets it in over the page of Slack. Then only Slack is used: somebody reports a mistake with a picture and
 * mentions the bot below it, links their account, answers the question of the thread with a button, and gets the pull request. They go on in the app, which
 * Slack says above the next answer, and merge there, which the message of the end says from then on.
 *
 * "Allow for this thread" that somebody pressed in Slack covers what Slack could have shown, and no push by force: that one waits for the app.
 *
 * AUT-2 (#2349, docs/cloud/start-a-task.md): a task of the workspace listens to a channel. A message with a word starts it, and one that somebody marks with an
 * emoji. What each filter does, and who may not, is in `apps/platform-api/src/cowork/task-triggers/__tests__/chat-triggers.integration.ts`.
 */
import { writeFileSync } from 'node:fs'
import type { Page, TestInfo } from '@playwright/test'
import { lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { bash, note, plays, report, turnDoors } from './support/door.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { comesBackTo, setChatPrograms } from './support/chat-programs.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { THE_CHATS } from './support/made-up-chats.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { landingPush, threadBranchIn } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { connectSlack, linkSlackAccount, MADE_UP_SLACK, slack, SLACK_BOT } from './support/slack.ts'
import { askedWith, dialogOf, doneAtOnce, makeTask, openTask, overviewOf, row as messageRow, TASK_STARTS_FLAG, type StartsWorkspace } from './support/task-starts.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.use({ hasForItself: THE_CHATS })
test.describe.configure({ timeout: 600_000 })

const CHANNEL = 'shop-bugs'
const words = (key: string, values: Record<string, string> = {}): string => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{{${name}}}`, value), en(`web.chatPrograms.${key}`))
const shot = async (page: Page, testInfo: TestInfo, name: string) => testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })

/** For the closing comment: `SHOTS=<folder>`. */
const keep = async (name: string): Promise<void> => { if (process.env.SHOTS) writeFileSync(`${process.env.SHOTS}/${name}.json`, JSON.stringify(await slack.state())) }

test.afterEach(async ({ org }) => { await deleteWorkspaces(org) })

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
  await connectSlack(page, org)

  // the bot is invited while the settings are open in another window, and the channel gets the repository there
  await page.goto(`/o/${org.slug}/settings/chat-programs`)
  await slack.does('channel', { name: CHANNEL, people: ['mia', 'eddie', 'olivia'] })
  await slack.does('invite', { person: 'mia', channel: CHANNEL })
  const row = page.getByRole('table', { name: words('rooms.title') }).getByRole('row').filter({ hasText: CHANNEL })
  await comesBackTo(page, row)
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
  await linkSlackAccount(page, 'mia', mia, () => shot(page, testInfo, 'number'))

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

test('"Allow for this thread" in a channel covers the next command, and never a push by force', async ({ page, org, requestGuard, fakeGithub, scriptedModel }, testInfo) => {
  requestGuard.allow(MADE_UP_SLACK)
  const commands = ['git reset --hard HEAD', 'git reset --hard HEAD~0', 'git push --force origin HEAD']
  let answers: string[] = []
  const model = await scriptedModel(plays((body, done) => {
    answers = toolResultTexts(body)
    return commands[done] ? bash(body, commands[done]) : report(body, 'Nothing was pushed by force.')
  }))
  await slack.reset()
  await turnDoors(org, true)
  await setChatPrograms(page.request, org, true)
  const { installed } = await createReadyWorkspace(page, org, { fakeGithub, model })
  await connectSlack(page, org)
  await slack.does('channel', { name: CHANNEL, people: ['mia'] })
  await slack.does('invite', { person: 'mia', channel: CHANNEL })
  await page.goto(`/o/${org.slug}/settings/chat-programs`)
  const row = page.getByRole('table', { name: words('rooms.title') }).getByRole('row').filter({ hasText: CHANNEL })
  await row.locator('[data-chat-change]').click()
  const form = page.getByRole('dialog')
  await form.locator('[data-chat-repository]').selectOption({ label: installed.repositories[0]!.fullName })
  await form.getByLabel(words('shows.code'), { exact: true }).check()
  await form.locator('[data-chat-save]').click()
  await expect(form).toHaveCount(0)

  const { ts } = await slack.does('say', { person: 'mia', channel: CHANNEL, text: 'tidy up the branch' })
  await slack.waitFor(CHANNEL, ts, 'Connect your account first')
  await linkSlackAccount(page, 'mia', (await slack.under(CHANNEL, ts))[0]!.user)

  const first = await slack.waitFor(CHANNEL, ts, commands[0]!)
  await slack.press('mia', CHANNEL, first, 'Allow for this thread')
  // the second command ran without a question, and the third waits where a button of Slack does not reach it
  const last = await slack.waitFor(CHANNEL, ts, 'It asks for an approval that is given in the app only.')
  expect(answers).toHaveLength(2)
  for (const answer of answers) expect(answer).toContain('HEAD is now at')
  expect(last.buttons.map((one) => one.words)).toEqual(['Open in Cowork'])

  await page.goto(last.buttons[0]!.link!)
  const ask = page.getByTestId('thread-ask').filter({ visible: true }).first()
  await expect(ask).toContainText(commands[2]!, { timeout: 60_000 })
  await shot(page, testInfo, 'waits-in-the-app')
  await ask.getByTestId('thread-ask-deny').click()
  await slack.waitFor(CHANNEL, ts, 'Nothing was pushed by force.')
  expect(answers).toHaveLength(3)
  expect((await slack.state()).problems).toEqual([])
})

test('a task listens to a channel: the own account comes first, a word and an emoji start it, and the run says why', async ({ page, org, requestGuard, consoleGuard, fakeGithub, scriptedModel }, testInfo) => {
  requestGuard.allow(MADE_UP_SLACK)
  // the page is there a moment before the platform heard of the task from its workspace, and asks again
  consoleGuard.allow(/\/tasks\/[0-9a-z]+$/)
  const model = await scriptedModel((body) => doneAtOnce(body))
  await slack.reset()
  await turnDoors(org, true)
  await setChatPrograms(page.request, org, true)
  await setFlag(TASK_STARTS_FLAG, '--enabled', 'true', '--allow-org', org.slug)
  try {
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
    const ws: StartsWorkspace = { org, workspace, route, script: () => {}, requests: () => model.requests, model }
    const T = 'cloud.taskStarts.triggers.'
    const search = page.locator('[data-start-search]')
    const offer = (type: string) => page.locator(`[data-start-offer="${type}"], [data-start-type="${type}"]`)
    const start = (type: string) => page.locator(`[data-start="${type}"]`)
    const form = dialogOf(page, 'trigger')
    const field = (name: string) => form.locator(`[data-trigger-field="${name}"]`)

    // nothing is connected yet, and an administrator is led to where that is done
    const id = await makeTask(page, ws, 'Errors of the shop', 'Look into {{event.title}}.')
    await openTask(page, ws, id)
    await search.fill('emoji')
    await expect(offer('chat_message')).toHaveCount(1)
    await expect(offer('chat_message')).toContainText(en(`${T}offer.connectChat`))
    await offer('chat_message').getByRole('link').click()
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/settings/chat-programs$`))
    await connectSlack(page, org)
    await slack.does('channel', { name: CHANNEL, people: ['mia', 'olivia'] })
    await slack.does('channel', { name: 'salaries', private: true, people: ['adam'] })
    for (const channel of [CHANNEL, 'salaries']) await slack.does('invite', { person: channel === CHANNEL ? 'olivia' : 'adam', channel })

    // the platform does not know yet who this is in Slack
    await openTask(page, ws, id)
    await search.fill('message')
    await expect(offer('chat_message')).toContainText(en(`${T}offer.link`, { systems: 'Slack' }))
    await expectNoSeriousViolations(page)
    await slack.does('say', { person: 'olivia', text: 'link' })
    const olivia = (await slack.state()).channels.find((one) => one.type === 'im')!.members.find((one) => one !== SLACK_BOT)!
    await linkSlackAccount(page, 'olivia', olivia)

    // a word: the last message of the channel is what is tried
    await slack.does('say', { person: 'mia', channel: CHANNEL, text: 'An ERROR in the basket', mention: false })
    await openTask(page, ws, id)
    await search.fill('message')
    await offer('chat_message').click()
    await expect(field('roomId').getByRole('button', { name: CHANNEL })).toBeVisible()
    // a channel that they do not read in Slack is not named
    await expect(form).not.toContainText('salaries')
    await field('roomId').getByRole('button', { name: CHANNEL }).click()
    await field('words').getByRole('textbox').fill('error')
    await page.keyboard.press('Enter')
    await form.locator('[data-trigger-try]').click()
    const tried = page.locator('[data-trigger-tried-starts]')
    await expect(tried).toHaveAttribute('data-trigger-tried-starts', 'yes')
    await expect(tried).toContainText('An ERROR in the basket')
    await expect(tried).toContainText(en(`${T}tried.nothingStarted`))
    await expectNoSeriousViolations(page)
    await shot(page, testInfo, 'channel-form')
    await page.setViewportSize({ width: 360, height: 780 })
    expect(await sideways(page)).toEqual([])
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await form.getByRole('button', { name: en(`${T}add`), exact: true }).click()
    await expect(form).toBeHidden()
    await expect(start('chat_message')).toContainText(CHANNEL)

    // an emoji
    await search.fill('emoji')
    await offer('chat_marked').click()
    await field('roomId').getByRole('button', { name: CHANNEL }).click()
    await field('marks').getByRole('textbox').fill(':bug:')
    await page.keyboard.press('Enter')
    await expect(field('marks').getByRole('listitem')).toHaveText([':bug:'])
    await form.getByRole('button', { name: en(`${T}add`), exact: true }).click()
    await expect(start('chat_marked')).toContainText(en(`${T}filter.marks`, { values: ':bug:' }))

    // what is written now starts it; what was there before did not, and lunch does not
    const { ts: lunch } = await slack.does('say', { person: 'mia', channel: CHANNEL, text: 'Lunch at twelve?', mention: false })
    await slack.does('say', { person: 'mia', channel: CHANNEL, text: 'Another error: the voucher', mention: false })
    await expect(messageRow(page, 1)).toContainText('Another error: the voucher', { timeout: 60_000 })
    await expect(messageRow(page, 1)).toContainText(en(`${T}filter.words`, { values: '“error”' }))
    await expect(messageRow(page, 1)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
    await slack.does('react', { person: 'olivia', channel: CHANNEL, ts: lunch, reaction: 'bug' })
    await expect(messageRow(page, 2)).toContainText('Lunch at twelve?', { timeout: 60_000 })
    await expect(messageRow(page, 2)).toContainText(en(`${T}filter.marks`, { values: ':bug:' }))
    await expect(messageRow(page, 2)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
    expect(askedWith(ws, 'Another error: the voucher')[0]).toContain('Look into [event.title].')
    expect(askedWith(ws, 'An ERROR in the basket')).toEqual([])
    expect((await overviewOf(ws, id)).messages).toHaveLength(2)
    await expectNoSeriousViolations(page)
    await shot(page, testInfo, 'channel-task')

    // the bot is paused: the starts say why they hear nothing
    const { items: programs } = await asOwner(org, (client) => client.call('chatPrograms.list', { params: { orgId: org.id } }))
    await asOwner(org, (client) => client.call('chatPrograms.update', { params: { orgId: org.id, programId: programs[0]!.id }, body: { paused: true, version: programs[0]!.version } }))
    await page.reload()
    await expect(start('chat_message')).toContainText(en(`${T}problem.chatPaused`))
    expect((await slack.state()).problems).toEqual([])
  } finally {
    await setFlag(TASK_STARTS_FLAG, '--remove-allow-org', org.slug).catch(() => '')
  }
})
