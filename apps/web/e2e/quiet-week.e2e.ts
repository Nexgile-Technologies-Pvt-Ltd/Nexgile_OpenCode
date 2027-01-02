/**
 * A workspace that nobody uses for a while, in a real runner container (LST, #2305; docs/cloud/workspaces-and-runners.md#what-only-stands-there).
 *
 * - Two chats and a thread ask somebody, and the workspace goes to sleep before an answer comes. Nothing of it is lost: the list of all work still has the three, an
 *   answer given there wakes the workspace and is the next message of its chat, the thread asks again once somebody answered, and the other chat says what it wanted
 *   to run and asks again with "go on".
 * - A page that somebody leaves open does not keep the workspace running: its connection rests, without a word on the page, and is back with the next touch.
 *
 * Skipped without runner containers.
 */
import { lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { literal, systemSql } from './specs/support/chat-turns.ts'
import { onlyOf } from './support/all-work.ts'
import { setFlag } from './support/admin.ts'
import { bash, inContainer, ownersDoor, plays, report, turnDoors } from './support/door.ts'
import { expect, test } from './support/fixtures.ts'
import { freshOwner } from './support/notifications.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { engineWorkspace, openRpc } from './support/sources.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const LONG = { timeout: 120_000 }
const QUESTION = 'Which port may I use for the test server?'

test.use({ orgOwner: freshOwner('quiet-week') })
test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ org }) => {
  await deleteWorkspaces(org)
  await setFlag('cloud.handoff', '--remove-allow-org', org.slug)
})

test('two chats and a thread asked something before the workspace went to sleep: each of them gets its answer afterwards', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(600_000)
  await onlyOf(page, org)
  const write = (body: unknown, who: string, last: FakeTurn) => (toolResultTexts(body).some((text) => text.includes(`written by the ${who}`)) ? last : bash(body, `echo ${who} >> asked.txt; echo written by "the ${who}"`))
  const thread = plays((body) => write(body, 'thread', report(body, 'The thread has written it.')))
  const model = await scriptedModel((body) => {
    // The reviewer of Auto does not decide, so the command goes to the person
    if (askedBy(body) === 'reviewer') return { content: 'I cannot tell.' }
    if (askedBy(body) !== 'chat' || !hasTools(body)) return thread(body)
    const said = lastUserText(body)
    if (said.includes('PORT')) return { toolCalls: [{ name: offeredToolName(body, /ask_followup_question$/)!, arguments: { question: QUESTION, follow_up: [{ text: '4100', mode: null }, { text: '5180', mode: null }] } }] }
    if (said.includes('8123')) return { content: 'Then I take 8123.' }
    return write(body, 'chat', { content: 'The chat has written it.' })
  }, { reply: 'Ready.' })
  await setFlag('cloud.handoff', '--allow-org', org.slug)
  await turnDoors(org, true)
  const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { name: 'quiet' })
  const params = { orgId: org.id, workspaceId: workspace.id }
  const stateNow = () => asOwner(org, async (client) => (await client.call('workspaces.get', { params })).workspace.state)

  const rpc = await openRpc(page, params)
  const engine = await engineWorkspace(rpc)
  const [asks, may] = await Promise.all([['Port', 'Say PORT and ask me.'], ['Write', 'Write the line.']].map(async ([name, text]) => {
    const { id } = await rpc.call<{ id: string }>('sessions:create', engine, { name, permissionMode: 'ask' })
    await rpc.call('sessions:sendMessage', id, text)
    return id
  }))
  await ownersDoor(org).start({ key: 'quiet-week', repository: installed.repositories[0]!.fullName, workspaceId: workspace.id, title: 'Writes at night', task: 'Write a line.' })

  await page.goto(`/o/${org.slug}/agents/work`)
  const row = (id: string) => page.locator(`[data-work-row="cloud/${workspace.id}/chat/${id}"]`)
  const ofThread = page.getByTestId('all-work-row').filter({ hasText: 'Writes at night' })
  const card = page.getByTestId('all-work-card').filter({ visible: true })
  for (const [one, text] of [[row(asks!), QUESTION], [row(may!), 'echo chat >> asked.txt'], [ofThread, 'echo thread >> asked.txt']] as const) await expect(one).toContainText(text, LONG)

  await asOwner(org, (client) => client.call('workspaces.stop', { params }))
  await expect.poll(stateNow, LONG).toBe('stopped')
  await page.reload()
  await expect(page.getByTestId('all-work-chip-waits')).toHaveText(/3$/)

  // The answer that somebody gives from elsewhere
  await row(asks!).click()
  await card.getByTestId('all-work-words').fill('8123, please')
  await card.getByTestId('all-work-send').click()
  await expect(card.getByTestId('all-work-answered')).toHaveText(new RegExp(`^(${en('allWork.answered.taken')}|${en('allWork.answered.got')})$`), LONG)
  await expect(row(asks!)).toHaveAttribute('data-state', 'finished', LONG)
  const told = JSON.stringify(model.requests.map(({ body }) => body).filter((body) => lastUserText(body).includes('8123')))
  expect(told).toContain('You had asked the user this and waited for the answer')
  expect(told).toContain(QUESTION)

  // Somebody is there, so the thread asks again what it had asked
  await expect(ofThread).toContainText('echo thread >> asked.txt', LONG)
  await ofThread.click()
  await card.getByTestId('all-work-approve').click({ timeout: 120_000 })
  await expect(ofThread).toHaveAttribute('data-state', 'finished', LONG)

  // The other chat says itself what it wanted, and nothing of it was done
  await row(may!).click()
  await expect(card).toContainText('echo chat >> asked.txt')
  await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(`allSessions/session/${may}`)}`)
  const notice = page.getByText(/^(The workspace|Nexgile) stopped while the agent waited for your permission for this: /)
  await expect(notice).toBeVisible(LONG)
  await expect(notice).toContainText('echo chat >> asked.txt')
  const written = () => inContainer(workspace.id, 'find /data -name asked.txt -type f -exec cat {} + 2>/dev/null; true').trim().split('\n').sort()
  expect(written()).toEqual(['thread'])
  await page.screenshot({ path: test.info().outputPath('asked-before-the-stop.png') })
  const words = page.locator('[contenteditable="true"], textarea').filter({ visible: true }).last()
  await words.fill('go on')
  await words.press('Enter')
  await page.getByRole('button', { name: en('chat.permissionYes'), exact: true }).click({ timeout: 120_000 })
  await expect(page.getByText('The chat has written it.')).toBeVisible(LONG)
  expect(written()).toEqual(['chat', 'thread'])
})

test('a page that somebody leaves open lets its connection rest, and is back with the next touch', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(420_000)
  const model = await scriptedModel(() => undefined, { reply: 'Here I am.' })
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { name: 'left' })
  await page.clock.install()
  const open = async () => (JSON.parse(await systemSql([`select id from gateway_connections where workspace_id = ${literal(workspace.id)} and closed_at is null`])) as unknown[][])[0]!.length
  await page.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
  const words = page.locator('[contenteditable="true"], textarea').filter({ visible: true }).last()
  await expect(words).toBeVisible(LONG)
  await page.mouse.move(200, 200)
  await expect.poll(open, LONG).toBe(1)
  await page.clock.fastForward('09:00')
  expect(await open()).toBe(1)
  await expect(async () => {
    await page.clock.fastForward('00:31')
    expect(await open()).toBe(0)
  }).toPass(LONG)
  await expect(page.getByTestId('transport-banner')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('rests.png') })

  await page.mouse.move(300, 300)
  await expect.poll(open, LONG).toBe(1)
  await words.fill('Are you there?')
  await words.press('Enter')
  await expect(page.getByText('Here I am.').first()).toBeVisible(LONG)
})
