/**
 * AUT-8 (#2355, docs/cloud/workstreams-in-chat.md): a week of a workstream that lives in a channel, with the made-up Slack of the stack and a real workspace
 * container (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise). The coordinator and its threads are scripted, everything else is real.
 *
 * The goal is set in the app, and the workstream is connected to a channel on the page Settings, Chat programs. From then on people use Slack: a thread asks before
 * it runs a command and hears yes, another one opens its pull request, somebody asks how it goes, a summary comes with the value of the goal, somebody says what
 * it leaves alone this week (which it keeps), and it is paused and goes on. The page Goal shows what was said there. The hours of the week pass because the time of
 * the summary is moved; every other case stands in `apps/platform-api/src/cowork/chat/__tests__/workstreams-*.integration.ts`.
 */
import { writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import type { ChatHome } from '@nexgile/platform-client'
import { autoModeVerdict, lastMessageRole, lastUserText, offeredToolName, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { doesWhatIsWritten } from '../../cloud-runner/src/__tests__/helpers/does-what-is-written.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { setChatPrograms } from './support/chat-programs.ts'
import { turnDoors } from './support/door.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { GOAL_FLAG, goalAddress, makeWorkstream } from './support/goals.ts'
import { THE_CHATS } from './support/made-up-chats.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, startThreadsWithoutAsking } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { connectSlack, linkSlackAccount, MADE_UP_SLACK, slack, SLACK_BOT, type SlackMessage } from './support/slack.ts'
import { connectTeams, linkTeamsAccount, teams } from './support/teams.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.use({ hasForItself: THE_CHATS })

const ROOM = 'build'
const NAME = 'Faster builds'
const at = (page: Page, id: string) => page.getByTestId(id)
/** For the closing comment: `SHOTS=<folder>`. */
const keep = async (name: string, page?: Page): Promise<void> => {
  const folder = process.env.SHOTS
  if (!folder) return
  if (page) await page.screenshot({ path: `${folder}/${name}.png` })
  else writeFileSync(`${folder}/${name}.json`, JSON.stringify(await slack.state()))
}

test.afterEach(async ({ org }) => {
  await setFlag(GOAL_FLAG, '--remove-allow-org', org.slug).catch(() => '')
  await deleteWorkspaces(org)
})

/** The check of Auto mode gives no answer for this one, so a person is asked. */
const ASKED = 'echo typescript@7 > compiler.txt && git add -A && git commit -q -m compiler'
/** On the page Chat programs, the workstream gets its channel, whose name the bot has heard of by then; it shows commands and cost. */
async function letLive(page: Page, org: TestOrg, workspaceId: string, room: string, label: string): Promise<void> {
  await expect(async () => {
    await page.goto(`/o/${org.slug}/settings/chat-programs`)
    await expect(page.getByRole('table', { name: en('web.chatPrograms.rooms.title') }).getByRole('row').filter({ hasText: room })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  // the channel shows commands, so what a thread asks before it runs one stands there
  await asOwner(org, async (client) => {
    const { items } = await client.call('chatPrograms.rooms', { params: { orgId: org.id }, query: { q: room } })
    await client.call('chatPrograms.updateRoom', { params: { orgId: org.id, roomId: items[0]!.id }, body: { shows: { reports: true, code: true, cost: true }, version: items[0]!.version } })
  })
  await page.locator('[data-chat-home-connect]').click()
  const form = page.locator('[data-settings-dialog="chat-home"]')
  const pick = (name: string) => form.locator(`[data-chat-home-pick="${name}"]`).getByRole('combobox')
  await expect(pick('workspace')).toHaveValue(workspaceId)
  await pick('workstream').selectOption({ label: NAME }, { timeout: 60_000 })
  await pick('room').selectOption({ label })
  await expectNoSeriousViolations(page)
  await keep('connect', page)
  await form.locator('[data-chat-home-save]').click()
  await expect(form).toBeHidden({ timeout: 60_000 })
  const home = page.locator(`[data-chat-home="${NAME}"]`)
  await expect(home.locator('[data-chat-home-line]')).toContainText('report on Mondays at 9:00')
  await expect(home).toHaveAttribute('data-held', '')
  await keep('connected', page)
}
const homeOf = (org: TestOrg): Promise<ChatHome> => asOwner(org, async (client) => (await client.call('chatPrograms.homes', { params: { orgId: org.id } })).items[0]!)
/** Its summary comes in about a minute. */
async function summaryIsNear(org: TestOrg): Promise<void> {
  const { id, version } = await homeOf(org)
  const at = new Date(Date.now() + 75_000).toISOString().slice(11, 16)
  await asOwner(org, (client) => client.call('chatPrograms.updateHome', { params: { orgId: org.id, homeId: id }, body: { every: 'day', at, timeZone: 'UTC', version } }))
}

const THREADS = [
  { title: 'Cache the packages', task: `PROPOSE Cache the packages :: echo 11.2 > ci/minutes\nREPORT The packages come from a cache now.` },
  { title: 'Newer compiler', task: `RUN ${ASKED}\nREPORT It builds with the newer compiler too.` },
]
const INSTRUCTION = 'Leave the login tests alone this week.'

test('one week in a channel: the goal, an approval, a pull request, an instruction, two summaries and a pause @slow', async ({ page, org, requestGuard, fakeGithub, scriptedModel }) => {
  test.setTimeout(1_200_000)
  requestGuard.allow(MADE_UP_SLACK)
  const heard: string[] = []
  const model = await scriptedModel((body): FakeTurn | undefined => {
    const who = askedBy(body)
    if (who === 'reviewer') return JSON.stringify(body).includes(ASKED) ? undefined : { content: autoModeVerdict('allow') }
    if (who !== 'coordinator') return doesWhatIsWritten(body)
    const text = lastUserText(body)
    const isNew = lastMessageRole(body) === 'user'
    if (isNew) heard.push(text)
    if (/Round 1 of the goal/.test(text)) return isNew ? { toolCalls: THREADS.map((one) => ({ name: offeredToolName(body, /start_thread$/)!, arguments: one })) } : { content: 'I begin with a cache of the packages and with a newer compiler.' }
    if (/Round \d+ of the goal/.test(text)) return { content: 'The cache helped most.' }
    // above what somebody wrote now stands what was said before
    const said = text.slice(Math.max(0, text.lastIndexOf('<event source="person"')))
    if (said.includes('how is it going')) return { content: 'Five builds waited for the packages. I cache them first.' }
    if (said.includes(INSTRUCTION)) return isNew ? { toolCalls: [{ name: offeredToolName(body, /project_memory_append$/)!, arguments: { note: 'The login tests stay as they are this week.' } }] } : { content: 'I leave them alone this week.' }
    return { content: 'NO_REPLY' }
  })
  await slack.reset()
  await turnDoors(org, true)
  await setChatPrograms(page.request, org, true)
  await setFlag(GOAL_FLAG, '--enabled', 'true', '--allow-org', org.slug)
  const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model }, { name: 'shop-demo', files: { 'ci/duration.sh': 'cat ci/minutes\n', 'ci/minutes': '13.2\n' } })
  const repo = installed.repositories[0]!.fullName
  const slug = await makeWorkstream(page, NAME)
  await startThreadsWithoutAsking(page, `projects/project/${slug}`, { prPollMinutes: 1 })
  expect(route).toContain('projects/project/')

  // the bot is let in, and its channel gets a workstream on the page Chat programs
  await connectSlack(page, org)
  await slack.does('channel', { name: ROOM, people: ['mia', 'eddie', 'olivia'] })
  await slack.does('invite', { person: 'mia', channel: ROOM })
  await letLive(page, org, workspace.id, ROOM, `# ${ROOM}`)
  await slack.does('say', { person: 'mia', text: 'link' })
  const me = (await slack.state()).channels.find((one) => one.type === 'im')!.members.find((one) => one !== SLACK_BOT)!
  await linkSlackAccount(page, 'mia', me)
  const own = (await slack.direct(me))!

  /** What the bot said by itself, but for its hello. */
  const begun = async (): Promise<SlackMessage[]> => (await slack.messages(ROOM)).filter((one) => one.only === null && (one.thread === null || one.thread === one.ts) && one.user === SLACK_BOT && !one.text.startsWith('Hello. Name me'))
  const begunWith = async (words: string | RegExp, timeout = 240_000): Promise<SlackMessage> => {
    let found: SlackMessage | undefined
    await expect.poll(async () => {
      const all = await begun()
      found = all.find(({ text }) => (typeof words === 'string' ? text.includes(words) : words.test(text)))
      return found ? 'it is there' : all.map(({ text }) => text)
    }, { timeout, message: `the channel shows ${String(words)}` }).toBe('it is there')
    return found!
  }
  expect(await begun()).toEqual([])

  // the goal, in the app
  await page.goto(goalAddress({ org, workspace }, slug))
  await at(page, 'goal-set').click({ timeout: 90_000 })
  for (const [name, value] of Object.entries({ title: 'The build of main takes under 10 minutes', command: 'bash ci/duration.sh', target: '10', unit: 'minutes' })) await at(page, `goal-form-${name}`).fill(value)
  await at(page, 'goal-form-save').click()

  // a thread wants to run a command that needs a person, and hears yes in the channel
  const asks = await begunWith(ASKED)
  expect(asks.text).toContain('Newer compiler')
  await keep('state-asks')
  await slack.press('mia', ROOM, asks, 'Approve once')
  await slack.waitFor(ROOM, asks.ts, 'It builds with the newer compiler too.')
  expect((await begun()).find(({ ts }) => ts === asks.ts)!.text).toContain('Olivia Owner answered: Approved once')

  // the other one has a pull request that waits; merged, its message says so
  const cached = await begunWith('The packages come from a cache now.')
  expect(cached.text).toContain('Pull request #1 waits for a review.')
  await fakeGithub.mergePullRequest(repo, 1)
  await begunWith('Pull request #1 was merged.')

  // somebody without an account is answered and changes nothing; somebody with one speaks with the workstream
  const before = heard.length
  const { ts: strange } = await slack.does('say', { person: 'eddie', channel: ROOM, text: 'stop all of this' })
  await slack.waitFor(ROOM, strange, 'Connect your account first')
  expect(heard).toHaveLength(before)
  const { ts: question } = await slack.does('say', { person: 'mia', channel: ROOM, text: 'how is it going?' })
  await slack.waitFor(ROOM, question, 'Five builds waited for the packages.')

  // the time of the summary is there
  await page.goto(goalAddress({ org, workspace }, slug))
  await at(page, 'goal-round-now').first().click({ timeout: 120_000 })
  await expect(at(page, 'goal-now')).toContainText('11.2', { timeout: 240_000 })
  await summaryIsNear(org)
  const first = await begunWith(/11\.2 minutes/)
  expect(first.text).toContain('11.2 minutes, 2.0 less than')
  expect(first.text).toContain('One pull request merged.')
  await keep('state-summary')
  const { ts: told } = await slack.does('say', { person: 'mia', channel: ROOM, text: INSTRUCTION })
  await slack.waitFor(ROOM, told, 'I leave them alone this week.')
  expect(heard.filter((one) => one.includes(INSTRUCTION)).at(-1)).toContain('channel="')

  // the page Goal shows what was said there
  const card = at(page, 'goal-channel').first()
  await expect(card).toContainText(`# ${ROOM} in Slack`, { timeout: 60_000 })
  await expect(card.getByTestId('goal-channel-report')).toContainText('11.2 minutes')
  await expect(card.getByTestId('goal-channel-said')).toContainText(INSTRUCTION)
  await expect(card.getByTestId('goal-channel-kept')).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })
  await card.scrollIntoViewIfNeeded()
  await expectNoSeriousViolations(page)
  await keep('goal', page)

  // `/nexgile` shows in the person's own chat what lives there, and pauses it; the app shows that too
  await slack.does('command', { person: 'mia', channel: ROOM, command: '/nexgile' })
  const here = async (label: string): Promise<SlackMessage> => {
    let found: SlackMessage | undefined
    await expect.poll(async () => { found = (await slack.messages(own)).findLast((one) => one.buttons.some(({ words }) => words === label)); return !!found }, { timeout: 60_000, message: `the button ${label}` }).toBe(true)
    return found!
  }
  await slack.press('mia', own, await here('Pause'), 'Pause')
  await begunWith(`paused ${NAME}`)
  const isPaused = async () => (await homeOf(org)).workstream.isPaused
  await expect.poll(isPaused, { timeout: 60_000 }).toBe(true)
  await keep('state-paused')
  await slack.does('command', { person: 'mia', channel: ROOM, command: '/nexgile', text: 'go on' })
  await expect.poll(isPaused, { timeout: 60_000 }).toBe(false)
  await begunWith(`lets ${NAME} go on`)

  // nothing new, and no message; below the summary one speaks with it
  const all = (await begun()).length
  await summaryIsNear(org)
  await slack.does('say', { person: 'mia', channel: ROOM, text: 'how is it going now?', thread_ts: first.ts })
  await slack.waitFor(ROOM, first.ts, 'Five builds waited for the packages.')
  await expect.poll(async () => Date.parse((await homeOf(org)).nextAt) - Date.now() > 3_600_000, { timeout: 240_000, message: 'its time was there, and the next one is tomorrow' }).toBe(true)
  expect((await begun()).length).toBe(all)
  expect(all).toBeLessThanOrEqual(15)
  await keep('state-week')
  expect((await slack.state()).problems).toEqual([])
})

test('in Microsoft Teams: asked and answered there, a thread asks with buttons, and its summary comes', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.setTimeout(900_000)
  const [TEAM, PLACE] = ['Web shop', `Web shop/${ROOM}`]
  const model = await scriptedModel((body): FakeTurn | undefined => {
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (who === 'thread') {
      if (/^\s*ASK /m.test(lastUserText(body))) return doesWhatIsWritten(body)
      return lastMessageRole(body) === 'user' ? { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: 'The build runs with Node 24.', did: 'Changed the version.' } }] } : { content: 'Done.' }
    }
    if (who !== 'coordinator') return undefined
    if (lastMessageRole(body) !== 'user') return { content: 'I have begun with the version of Node.' }
    if (!/<event source="person"/.test(lastUserText(body))) return { content: 'NO_REPLY' }
    return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title: 'Newer Node', task: 'ASK Which version of Node? :: Node 24 | Node 22' } }] }
  })
  await teams.reset()
  await turnDoors(org, true)
  await setChatPrograms(page.request, org, true)
  await setFlag(GOAL_FLAG, '--enabled', 'true', '--allow-org', org.slug)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model }, { name: 'shop-demo' })
  const slug = await makeWorkstream(page, NAME)
  await startThreadsWithoutAsking(page, `projects/project/${slug}`)
  await connectTeams(page, org)
  await teams.does('team', { name: TEAM, owner: 'adam', channels: [ROOM] })
  await teams.does('join', { person: 'mia', in: PLACE })
  await teams.does('install', { person: 'adam', in: PLACE })
  await teams.waitFor(PLACE, null, 'Hello.')
  await letLive(page, org, workspace.id, ROOM, `# ${TEAM} / ${ROOM}`)

  // whoever has no account yet connects it, and then their words go on by themselves
  const { id: root } = await teams.does('say', { person: 'mia', in: PLACE, text: 'use a newer Node' })
  await teams.waitFor(PLACE, root, 'Connect your account first')
  await linkTeamsAccount(page, 'mia')
  await teams.waitFor(PLACE, root, 'I have begun with the version of Node.')
  const question = await teams.waitFor(PLACE, null, 'Which version of Node?')
  expect(question.root).toBe(question.id)
  expect(question.text).toContain(NAME)
  await teams.press('mia', question, 'Node 24')
  await teams.waitFor(PLACE, question.id, 'The build runs with Node 24.')
  await summaryIsNear(org)
  const summary = await teams.waitFor(PLACE, null, 'One thread finished.', 240_000)
  expect(summary.root).toBe(summary.id)
  if (process.env.SHOTS) writeFileSync(`${process.env.SHOTS}/teams-state.json`, JSON.stringify(await teams.state()))
  expect((await teams.state()).problems ?? []).toEqual([])
})
