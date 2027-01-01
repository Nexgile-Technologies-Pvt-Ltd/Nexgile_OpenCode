/**
 * A talk with the agent (EVR-4, docs/cloud/talk-with-the-agent.md) with real workspace containers (`NEXGILE_DEV_RUNNERS=provider`; skipped without them). The
 * page in all its states is `talk.e2e.ts`; here what was agreed on goes to real chats and threads.
 *
 * - A thread in a workspace that sleeps asks something. It is answered by a spoken yes, which wakes it, and it goes on with these words.
 * - A task is started by voice, and its thread finishes it.
 * - From the page of a chat: the talk knows which chat is meant, and what is told it stands in the chat once, and its agent answers.
 * - The runner is killed in the moment of the yes, a little later and right after it: where the page says that it did not work the same yes again does, and the words are
 *   there once.
 * - Nothing reaches the workspace for a minute as the yes comes: the same.
 */
import { spawnSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { allMessagesText, offeredToolName, toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { onlyOf } from './support/all-work.ts'
import { containerOf, ownersDoor, plays, report, turnDoors } from './support/door.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { withoutNetwork } from './support/killed-runner.ts'
import { madeUpMicrophone } from './support/microphone.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { answersBy, refIn, shareTalk, speaks, talkIs } from './support/talk.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const LONG = 120_000
const THREAD = 'Export in the zone of the shop'
const row = (page: Page, title: string) => page.getByTestId('all-work-row').filter({ hasText: title })
const talkIsAt = (page: Page, phase: string) => expect(page.locator('[data-talk-phase]')).toHaveAttribute('data-talk-phase', phase, { timeout: 30_000 })
const deedIs = (page: Page, state: string, timeout = LONG) => expect(page.locator('[data-talk-deed]').last()).toHaveAttribute('data-talk-deed', state, { timeout })
const words = (page: Page) => page.locator('[contenteditable="true"], textarea').filter({ visible: true }).last()
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const stateOf = (org: TestOrg, workspaceId: string) => asOwner(org, async client => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId } })).workspace.state)

test.describe('a talk with real workspaces', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
    await talkIs(false, org)
    await setFlag('cloud.handoff', '--remove-allow-org', org.slug)
  })

  test('a yes wakes a workspace and its thread goes on; a chat is told something from its own page; killed in the moment of the yes, it is there once @slow', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(900_000)
    // Killed in the middle, the workspace does not answer: the page says so
    consoleGuard.allow(/status of (409|502|503|504)/)
    /** What the agent of the chat was asked, one entry for each request of its turns. */
    const heard: string[] = []
    let repository = ''
    let part = 0
    const thread = plays((body, done, text) => {
      if (text.includes('Write the tests of the export')) return report(body, 'The export has its tests.')
      if (done === 0) {
        const question = { text: 'Shall the old exports be made again?', suggestions: ['No, only new ones', 'Yes'] }
        return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'blocked', summary: 'The new exports have the right zone.', did: 'Repaired the zone.', waits_on: 'What happens to the old exports.', question } }] }
      }
      return report(body, text.includes('only new ones') ? 'Left the old ones alone.' : 'Did not hear the answer.')
    })
    const talk = answersBy({
      'What waits for me?': { looks: [{ name: 'what_waits', arguments: {} }], says: body => ({ content: toolResultTexts(body).join('\n').includes(THREAD) ? `The thread “${THREAD}” waits for you.` : 'Nothing waits for you.' }) },
      'only new ones.': { looks: [{ name: 'what_waits', arguments: {} }], says: body => (toolResultTexts(body).length < 2 ? { content: 'I can tell it.', toolCalls: [{ name: 'propose_answer', arguments: { ref: refIn(body, THREAD), text: 'No, only new ones' } }] } : { content: '' }) },
      'use the blue one.': { looks: [{ name: 'find_work', arguments: {} }], says: body => (toolResultTexts(body).length < 2 ? { content: 'I can tell it.', toolCalls: [{ name: 'propose_message', arguments: { ref: chatIn(body), text: 'Use the blue one' } }] } : { content: '' }) },
      'Start a task: write the tests.': { says: body => (toolResultTexts(body).length === 0 ? { content: 'I can start it.', toolCalls: [{ name: 'propose_task', arguments: { repository, task: 'Write the tests of the export' } }] } : { content: '' }) },
      'write the tests.': { looks: [{ name: 'find_work', arguments: {} }], says: body => (toolResultTexts(body).length < 2 ? { content: 'I can tell it.', toolCalls: [{ name: 'propose_message', arguments: { ref: chatIn(body), text: `Write the tests for part ${part}` } }] } : { content: '' }) },
    })
    /** The chat that the talk was begun from, as the desk names it to the model. */
    const chatIn = (body: unknown): string => /began this talk from .*?\((w[0-9a-z]+)\)/.exec(allMessagesText(body))?.[1] ?? 'none'
    const model = await scriptedModel((body) => {
      if (offeredToolName(body, /^what_waits$/)) return talk(body)
      if (askedBy(body) !== 'chat' || !hasTools(body)) return thread(body)
      const text = allMessagesText(body)
      heard.push(text)
      return { content: part > 0 && text.includes(`Write the tests for part ${part}`) ? `Part ${part} has its tests.` : text.includes('Use the blue one') ? 'It is blue now.' : 'Which colour shall the button have?' }
    }, { reply: 'Colour of the button' })
    await setFlag('cloud.handoff', '--allow-org', org.slug)
    await talkIs(true, org)
    await madeUpMicrophone(page)
    await onlyOf(page, org)
    const { workspace: shop, installed } = await createReadyWorkspace(page, org, { fakeGithub, model }, { name: 'shop-demo' })

    // A chat that somebody began, and a thread that asks; then the workspace sleeps
    await page.goto(`/o/${org.slug}/agents/w/${shop.id}?route=allSessions`)
    await page.getByRole('button', { name: /^New/ }).filter({ visible: true }).first().click()
    await words(page).fill('Make a button for the export.')
    await words(page).press('Enter')
    await expect(page.getByText('Which colour shall the button have?').filter({ visible: true }).first()).toBeVisible({ timeout: LONG })
    const chatPage = page.url()
    await turnDoors(org, true)
    await ownersDoor(org).start({ key: 'talk', repository: installed.repositories[0]!.fullName, workspaceId: shop.id, title: THREAD, task: 'Repair the zone of the export.' })
    await page.goto(`/o/${org.slug}/agents/work`)
    await expect(row(page, THREAD)).toContainText('Shall the old exports be made again?', { timeout: LONG })
    await shareTalk(org, model)
    await asOwner(org, client => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: shop.id } }))
    await expect.poll(() => stateOf(org, shop.id), { timeout: LONG }).toBe('stopped')

    await page.locator('[data-talk-link]').click()
    await talkIsAt(page, 'listening')
    await speaks(page, 'What waits for me?')
    await expect(page.locator('[data-talk-answer]')).toContainText(`The thread “${THREAD}” waits for you.`)
    expect(await stateOf(org, shop.id), 'to look wakes nobody').toBe('stopped')
    await talkIsAt(page, 'listening')
    await speaks(page, 'Tell it:', 'only new ones.')
    await deedIs(page, 'open')
    await talkIsAt(page, 'listening')
    expect(await stateOf(org, shop.id), 'a proposal wakes nobody').toBe('stopped')
    await speaks(page, 'Yes.')
    await deedIs(page, 'done')
    await shot(page, 'real-answer')
    expect(await stateOf(org, shop.id)).toBe('running')
    await page.goto(`/o/${org.slug}/agents/work`)
    await expect(row(page, THREAD)).toHaveAttribute('data-state', 'finished', { timeout: LONG })
    await row(page, THREAD).click()
    await expect(page.getByTestId('all-work-card').filter({ visible: true })).toContainText('Left the old ones alone.')

    // A task that did not exist before: the page has the way to its thread, and it runs
    repository = installed.repositories[0]!.fullName
    await page.locator('[data-talk-link]').click()
    await talkIsAt(page, 'listening')
    await speaks(page, 'Start a task:', 'write the tests.')
    await deedIs(page, 'open')
    await talkIsAt(page, 'listening')
    await speaks(page, 'Yes.')
    await deedIs(page, 'done')
    await expect(page.locator('[data-talk-deed] a')).toHaveAttribute('href', new RegExp(`/o/${org.slug}/`))
    await shot(page, 'real-task')
    await page.goto(`/o/${org.slug}/agents/work`)
    await expect(row(page, 'Write the tests of the export')).toHaveAttribute('data-state', 'finished', { timeout: LONG })
    await expect(row(page, 'Write the tests of the export')).toHaveCount(1)

    // From the page of the chat
    const timesSaid = (said: string) => page.getByText(said, { exact: true }).filter({ visible: true }).count()
    await page.goto(chatPage)
    const talksAboutIt = async () => {
      await page.getByTestId('talk-about-chat').click()
      await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/talk\\?`))
      // Whoever leaves a workspace loads the page anew, and there a browser makes a sound only after a press
      await page.locator('[data-talk-begin]').click()
      await talkIsAt(page, 'listening')
    }
    await talksAboutIt()
    await speaks(page, 'Tell it:', 'use the blue one.')
    await deedIs(page, 'open')
    await talkIsAt(page, 'listening')
    await speaks(page, 'Yes.')
    await deedIs(page, 'done')
    await page.goto(chatPage)
    await expect(page.getByText('It is blue now.').filter({ visible: true }).first()).toBeVisible({ timeout: LONG })
    await expect.poll(() => timesSaid('Use the blue one')).toBe(1)
    await shot(page, 'real-chat')

    // The same way three times more, and the runner dies as the yes arrives, while it is carried out, and right after it
    for (const [n, after] of [0, 300, 1_500].entries()) {
      part = n + 1
      await talksAboutIt()
      await speaks(page, 'Tell it:', 'write the tests.')
      await deedIs(page, 'open')
      await talkIsAt(page, 'listening')
      const container = containerOf(shop.id)
      const isSent = page.waitForRequest(request => /\/talk\/calls\/[^/]+\/deeds$/.test(new URL(request.url()).pathname))
      await speaks(page, 'Yes.')
      await isSent
      await new Promise(resolve => setTimeout(resolve, after))
      expect(spawnSync('docker', ['kill', container]).status).toBe(0)
      const again = page.locator('[data-talk-deed]').last().locator('[data-talk-yes]')
      await expect(async () => {
        if (await again.count() && await again.isEnabled()) await again.click()
        await deedIs(page, 'done', 20_000)
      }).toPass({ timeout: 240_000 })
      await shot(page, `real-killed-${after}`)
      await page.goto(chatPage)
      // Killed before its agent began or while it works, the chat says so, as it does of every message
      await expect(page.getByText(`Part ${part} has its tests.`).or(page.getByText(en('chat.unfinishedTurn.cloud'))).filter({ visible: true }).first()).toBeVisible({ timeout: LONG })
      await expect.poll(() => timesSaid(`Write the tests for part ${part}`)).toBe(1)
      // The model never had it twice either
      expect(Math.max(...heard.map(text => text.split(`Write the tests for part ${part}`).length - 1))).toBeLessThanOrEqual(1)
    }

    // And once more, while nothing reaches the workspace for a minute: the page does not say "Done" before it is, and the words are there once afterwards
    part = 4
    await talksAboutIt()
    await speaks(page, 'Tell it:', 'write the tests.')
    await deedIs(page, 'open')
    await talkIsAt(page, 'listening')
    const states: string[] = []
    await withoutNetwork(shop.id, async () => {
      await speaks(page, 'Yes.')
      for (let second = 0; second < 60; second += 1) {
        states.push(await page.locator('[data-talk-deed]').last().getAttribute('data-talk-deed') ?? 'none')
        await new Promise(resolve => setTimeout(resolve, 1_000))
      }
      await shot(page, 'real-away')
    })
    expect(states).not.toContain('done')
    const again = page.locator('[data-talk-deed]').last().locator('[data-talk-yes]')
    await expect(async () => {
      if (await again.count() && await again.isEnabled()) await again.click()
      await deedIs(page, 'done', 20_000)
    }).toPass({ timeout: 240_000 })
    await page.goto(chatPage)
    await expect(page.getByText(`Part ${part} has its tests.`).filter({ visible: true }).first()).toBeVisible({ timeout: LONG })
    await expect.poll(() => timesSaid(`Write the tests for part ${part}`)).toBe(1)
    // Whatever the kills kept from the agent came with the messages after them
    expect([1, 2, 3, 4].filter(n => !heard.some(text => text.includes(`Write the tests for part ${n}`)))).toEqual([])
    console.log(`a minute without network: ${[...new Set(states)].join(', ')}`)
  })
})
