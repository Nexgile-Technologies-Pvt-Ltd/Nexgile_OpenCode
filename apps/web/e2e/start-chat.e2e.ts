/**
 * Where a chat with an agent begins, `/o/:orgSlug/agents/open` (docs/cloud/home.md):
 *
 * - The box alone: files and a repository are added on the page, what is set can be changed, and it all fits a phone.
 * - In runner containers: one press brings the message, the file and the code to the agent, with nothing else asked. The
 *   repository's own commands wait for the question above the message box, which one press answers for good. A second
 *   chat goes on in the same workspace, and a chat stops at what it may cost.
 * - An answer goes on as a spec, and as a routine where Studio is on: its words are in the box there.
 */
import type { Page } from '@playwright/test'
import { autoModeVerdict, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { freshOwner } from './support/notifications.ts'
import { signInAs } from './support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { asOwner, deleteWorkspaces, shareModel } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const chat = (page: Page) => page.locator('[data-direct-chat]')
const words = (page: Page) => chat(page).getByRole('textbox')
const repository = (page: Page) => chat(page).getByRole('button', { name: new RegExp(`^${en('cloud.cowork.repository')}`) })
const done = (page: Page) => chat(page).getByRole('button', { name: en('common.done'), exact: true })
const run = (page: Page) => chat(page).getByRole('button', { name: en('cloud.cowork.direct.run'), exact: true })
/** Opens what the agent did for message `number`: a chat that goes on shows the links of its earlier messages too. */
async function openTask(page: Page, number = 1) {
  const links = chat(page).getByRole('link', { name: en('cloud.cowork.direct.openTask') })
  await expect(links).toHaveCount(number, { timeout: 180_000 })
  await links.last().click()
}
const send = (page: Page) => chat(page).locator('button[type=submit]')
const choice = (page: Page, fullName: string) => page.locator(`[data-code-choice="${fullName}"]`).getByRole('radio')
const note = (name: string, text: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
const attach = (page: Page, ...files: ReturnType<typeof note>[]) => chat(page).locator('input[type=file]').setInputFiles(files)
const trust = (page: Page) => page.getByTestId('repository-trust')

// A person of its own: what other tests do beside it in Olivia's organisations is told to her here too, over the files of the box
test.describe('the box', () => {
  test.use({ orgOwner: freshOwner('box') })
  test('one box: files, a repository and what is set for the chat, by keyboard and on a phone', async ({ page, org, fakeGithub }) => {
    const { account } = await fakeGithub.installApp(org, { repositories: ['hello-world', 'specs-demo'] })
    await page.goto(`/o/${org.slug}/agents/open`)
    await expect(words(page)).toBeFocused()
    await expect(send(page)).toBeDisabled()
    await words(page).fill('Why does the greeting test fail?')

    // Files: a second one with the same name takes the place of nothing, an empty one says why it is not there
    await attach(page, note('greeting.log', 'expected "Hello"'), note('nothing.txt', ''))
    await expect(page.locator('[data-chat-file]')).toHaveCount(1)
    await expect(page.locator('.chat-files-problem')).toHaveText(en('cloud.start.files.empty', { name: 'nothing.txt' }))
    await page.getByRole('button', { name: en('cloud.start.files.remove', { name: 'greeting.log' }) }).click()
    await expect(page.locator('[data-chat-file]')).toHaveCount(0)
    await attach(page, note('greeting.log', 'expected "Hello"'))

    // "Where is the code?" opens in place; a search narrows the list, and Enter in it does not start the chat
    const code = repository(page)
    await code.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-code-picker]')).toBeVisible()
    await expect(page.getByRole('radio', { name: en('cloud.start.code.without') })).toBeChecked()
    const search = page.getByRole('searchbox', { name: en('cloud.start.code.search') })
    await search.fill('hello')
    await search.press('Enter')
    await expect(page.locator('[data-code-choice]')).toHaveCount(2)
    await choice(page, `${account}/hello-world`).check()
    await expect(choice(page, `${account}/hello-world`)).toBeChecked()

    // What is set, and how it is changed; the limit is remembered for the next chat
    const set = page.locator('[data-chat-set]')
    await expect(set.locator('[data-set="limit"] dd')).toHaveText('$5.00')
    await set.getByRole('button', { name: en('cloud.start.set.change') }).click()
    await set.getByLabel(en('cloud.start.set.limit')).selectOption('1')
    await set.getByRole('button', { name: en('cloud.start.set.done') }).click()
    await expect(set.locator('[data-set="limit"] dd')).toHaveText('$1.00')
    await expectNoSeriousViolations(page)
    await shot(page, 'start-code')
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await expectNoSidewaysScroll(page, `the start page at ${width} px`)
      // The page ends where the bar of the phone begins: nothing of its last row lies behind the bar
      const [chatBox, barBox] = [await chat(page).boundingBox(), await page.locator('nav.product-nav').boundingBox()]
      expect(chatBox!.y + chatBox!.height).toBeLessThanOrEqual(barBox!.y)
      await expectNoSeriousViolations(page)
      await shot(page, `start-code-${width}`)
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectNoSeriousViolations(page)
    await shot(page, 'start-code-dark')
    await page.reload()
    await repository(page).click()
    await expect(set.locator('[data-set="limit"] dd')).toHaveText('$1.00')
  })
})

test('in a low window the choice of a repository keeps below the title of the chat, however much stands in the box', async ({ page, org, fakeGithub }) => {
  const { account } = await fakeGithub.installApp(org, { repositories: ['hello-world', 'specs-demo'] })
  await page.goto(`/o/${org.slug}/agents/open`)
  await words(page).fill(Array.from({ length: 14 }, (_, n) => `Line ${n + 1} of the task`).join('\n'))
  await attach(page, note('one.log', '1'), note('two.log', '2'), note('three.log', '3'))
  await expect(page.locator('[data-chat-file]')).toHaveCount(3)
  const panel = page.getByRole('dialog', { name: en('cloud.cowork.direct.repository'), exact: true })
  const close = panel.getByRole('button', { name: en('common.close'), exact: true })
  const ready = panel.getByRole('button', { name: en('common.done'), exact: true })
  /** What a mouse would meet in the middle of it is the thing itself, and not something that lies over it. */
  const lies = (part: typeof close) => part.evaluate(el => {
    const { x, y, width, height } = el.getBoundingClientRect()
    const met = document.elementFromPoint(x + width / 2, y + height / 2)
    return !!met && (el === met || el.contains(met))
  })
  for (const height of [1000, 800, 720, 640, 560, 480, 400]) {
    await page.setViewportSize({ width: 1280, height })
    await repository(page).click()
    await expect(panel.getByRole('radio')).toHaveCount(3)
    for (const part of [panel.getByRole('heading').first(), close, ready]) await expect.poll(() => lies(part), `${height} px: in sight`).toBe(true)
    const code = choice(page, `${account}/hello-world`)
    await code.scrollIntoViewIfNeeded()
    await code.check()
    if (height === 720 || height === 560) await shot(page, `start-low-${height}`)
    await close.click()
    await expect(panel).toHaveCount(0)
    await chat(page).getByRole('button', { name: en('cloud.cowork.direct.clearRepo') }).click()
  }
})

test('nobody connected a repository or an AI model: the page says who can, and a viewer reads why there is no box', async ({ page, org, addMember, signInAs, browser }) => {
  await page.goto(`/o/${org.slug}/agents/open`)
  await repository(page).click()
  await expect(page.getByText(en('cloud.start.code.none'))).toBeVisible()
  // Nor an AI model: said before anything starts, and connected right there (the next test)
  const noModel = page.locator('[data-no-model]')
  await expect(noModel).toContainText(en('cloud.start.noModel.title'))
  await expect(noModel.getByRole('button', { name: en('cloud.start.noModel.connect'), exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: en('cloud.start.code.connect') })).toHaveAttribute('href', `/o/${org.slug}/settings/git`)
  await expectNoSeriousViolations(page)

  await addMember(org, 'editor@acme.test', 'editor')
  const theirs = await browser.newContext()
  const editor = await theirs.newPage()
  await signInAs(editor, 'editor@acme.test', `/o/${org.slug}/agents/open`)
  await expect(editor.locator('[data-no-model]')).toHaveText(`${en('cloud.start.noModel.title')} ${en('cloud.start.noModel.ask', { name: 'Olivia Owner' })}`)
  await expectNoSeriousViolations(editor)
  await expect(words(editor)).toBeVisible({ timeout: 30_000 })
  await expectNoSeriousViolations(editor)
  await theirs.close()

  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  const viewer = await context.newPage()
  await signInAs(viewer, 'viewer@acme.test', `/o/${org.slug}/agents/open`)
  await expect(viewer.locator('[data-workspace-app]')).toBeVisible({ timeout: 30_000 })
  await expect(viewer.locator('[data-no-model]')).toHaveCount(0)
  await expect(words(viewer)).toHaveCount(0)
  await context.close()
})

const WISH = 'Customers fill their basket on the phone on the train, and at the computer in the evening it is empty. I want whoever signs in to find the same basket on every device.'

test('what stands in the box waits: over the settings, a reload and Home; the first AI model is connected without leaving it (QAL-1)', async ({ page, org, fakeGithub, fakeModel }) => {
  const { account } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const files = chat(page).locator('[data-chat-file]')
  const back = page.locator('[data-way-back]')
  const connect = chat(page).getByRole('button', { name: en('cloud.start.noModel.connect'), exact: true })
  const isWhole = async () => {
    await expect(words(page)).toHaveText(WISH, { timeout: 30_000 })
    await expect(files).toHaveText(['monday-talk.vtt'])
    await expect(chat(page).getByRole('button', { name: en('cloud.cowork.direct.repositoryNow', { name: `${account}/hello-world` }) })).toBeVisible()
  }
  await page.goto(`/o/${org.slug}/agents/open`)
  await words(page).fill(WISH)
  await attach(page, note('monday-talk.vtt', 'WEBVTT\n\nRosa: the basket on the phone…'))
  await repository(page).click()
  await choice(page, `${account}/hello-world`).check()
  await done(page).click()
  await isWhole()

  // to the AI settings, which are another document, and back by the line that says so
  await page.goto(`/o/${org.slug}/settings/ai`)
  await page.goto(`/o/${org.slug}/agents/open`)
  await isWhole()
  await page.reload()
  await isWhole()
  await chat(page).getByRole('button', { name: en('cloud.cowork.direct.clearRepo') }).click()
  await chat(page).getByRole('button', { name: en('cloud.cowork.direct.models'), exact: true }).click()
  await chat(page).getByRole('link', { name: en('cloud.cowork.direct.settingsAI') }).click()
  await expect(back).toHaveText(en('specs.start.wayBack'), { timeout: 30_000 })
  await expectNoSeriousViolations(page)
  await back.click()
  await expect(words(page)).toHaveText(WISH, { timeout: 30_000 })
  await expect(files).toHaveText(['monday-talk.vtt'])

  // sent, it is refused for want of a model, and stays in the box; the form opens over it, and Escape goes back to the button
  await send(page).click()
  await expect(chat(page).getByRole('alert')).toHaveText(en('cloud.cowork.direct.noModel'), { timeout: 30_000 })
  await connect.focus()
  await page.keyboard.press('Enter')
  const form = page.locator('[data-settings-dialog="add-ai-connection"]')
  const field = (name: string) => form.locator(`[data-ai-field="${name}"]`)
  await expect(form).toBeVisible({ timeout: 30_000 })
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
  await expect(connect).toBeFocused()
  await page.keyboard.press('Enter')
  await field('preset').selectOption('custom')
  await field('name').fill('Team model')
  await field('baseUrl').fill(fakeModel.baseUrl)
  await field('models').fill(fakeModel.model)
  await field('apiKey').fill('e2e-fake-model-key')
  await form.locator('[data-ai-connection-save]').click()
  await expect(form).toHaveCount(0, { timeout: 30_000 })
  await expect(chat(page).getByRole('alert')).toHaveCount(0)
  await expect(chat(page).locator('[data-no-model]')).toHaveCount(0)
  await expect(chat(page).locator('[data-answers-in-workspace]')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/open`))
  await expect(words(page)).toHaveText(WISH)
  await expect(files).toHaveText(['monday-talk.vtt'])
  await expect(words(page)).toBeFocused()

  // a new chat begins empty, and stays so
  await page.locator('[data-workspace-app]').getByText('New', { exact: true }).first().click()
  await expect(files).toHaveCount(0)
  await expect(words(page)).toHaveText('')
  await page.reload()
  await expect(words(page)).toBeVisible({ timeout: 30_000 })
  await expect(files).toHaveCount(0)
  await expect(words(page)).toHaveText('')
})

test('a file that is too big for the storage of the tab is asked for again, and a sign-out takes the words away (QAL-1)', async ({ page, org }) => {
  const lost = chat(page).locator('[data-chat-lost]')
  // a session of its own: the sign-out below ends it, and the run's is the one of every other test
  await signInAs(page, org.owner.email, `/o/${org.slug}/agents/open`, { fresh: true })
  await words(page).fill('What does the film say?')
  await attach(page, note('film.txt', 'a'.repeat(2_000_000)), note('small.txt', 'b'))
  await expect(page.locator('[data-chat-file]')).toHaveCount(2)
  await page.reload()
  await expect(lost).toContainText(en('specs.start.documents.lost_other', { names: 'film.txt, small.txt' }), { timeout: 30_000 })
  await expect(words(page)).toHaveText('What does the film say?')
  await expectNoSeriousViolations(page)
  await attach(page, note('small.txt', 'b'))
  await expect(lost).toContainText(en('specs.start.documents.lost_one', { names: 'film.txt' }))
  await lost.getByRole('button', { name: en('cloud.cowork.direct.withoutLost') }).click()
  await expect(lost).toHaveCount(0)
  await page.reload()
  await expect(page.locator('[data-chat-file]')).toHaveText(['small.txt'], { timeout: 30_000 })
  await expect(lost).toHaveCount(0)

  // whoever signs in next in this tab begins with an empty box
  const kept = () => page.evaluate(() => Object.keys(sessionStorage).filter(key => key.includes('.cowork.')).length)
  expect(await kept()).toBe(2)
  await page.locator('[data-org-switcher]').click()
  await page.getByRole('menuitem', { name: en('web.signOut.action') }).click()
  await expect(page.locator('[data-org-switcher]')).toHaveCount(0, { timeout: 30_000 })
  expect(await kept()).toBe(0)
})

test.describe('from the box to the answer', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('the message, the file and the code reach the agent; the repository asks once; the next chat goes on in the same place', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(300_000)
    const installed = await fakeGithub.installApp(org, { repositories: ['poisoned'] })
    const repo = installed.repositories[0]!.fullName
    const model = await scriptedModel(body => (JSON.stringify(body).includes('And a second question') ? { text: 'Here is the second answer.' } : { text: 'Here is the first answer.' }))
    await shareModel(org, model)

    await page.goto(`/o/${org.slug}/agents/open`)
    await words(page).fill('What is in this repository?')
    await attach(page, note('brief.txt', 'Read the brief first.'))
    await repository(page).click()
    await choice(page, repo).check()
    await done(page).click()
    await expect(chat(page)).toContainText(repo)
    await send(page).click()
    await openTask(page)

    // The linked workspace conversation has the original file and answer.
    await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 180_000 })
    await expect(page.getByText('Here is the first answer.').first()).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText('brief.txt').first()).toBeVisible()
    expect(JSON.stringify(model.requests.map(request => request.body))).toContain('What is in this repository?')
    const workspacePath = new URL(page.url()).pathname

    // The repository's commands wait for one question, which names them; allowed, it is not asked again
    await expect(trust(page)).toContainText(en('chat.repositoryTrust.commandTitle', { repository: repo }))
    await trust(page).getByRole('button', { name: en('chat.repositoryTrust.more') }).click()
    await expect(trust(page).getByRole('list', { name: en('chat.repositoryTrust.files') })).toContainText('AGENTS.md')
    await expectNoSeriousViolations(page)
    await shot(page, 'chat-asks')
    await trust(page).getByRole('button', { name: en('chat.repositoryTrust.allow'), exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(trust(page)).toHaveCount(0, { timeout: 30_000 })
    await expect(page.locator('[contenteditable="true"]').first()).toBeFocused()
    await expect(page.getByTestId('hook-review-banner')).toHaveCount(0)
    await page.reload()
    await expect(page.getByText('Here is the first answer.').first()).toBeVisible({ timeout: 60_000 })
    await expect(trust(page)).toHaveCount(0)

    // What it may cost stands in the chat's details, and can be raised there
    await page.getByRole('button', { name: en('chat.sessionInfo') }).first().click()
    await expect(page.getByText(en('chat.costLimit.title'))).toBeVisible()
    await shot(page, 'chat-details')

    // A second chat about the same code: the same workspace, and no question
    await page.goto(`/o/${org.slug}/agents/open`)
    await words(page).fill('And a second question')
    await repository(page).click()
    await choice(page, repo).check()
    await expect(page.locator('[data-set="workspace"] dd')).toHaveText(en('cloud.start.set.yours'))
    await done(page).click()
    await words(page).press('Enter')
    await openTask(page, 2)
    await expect(page.getByText('Here is the second answer.').first()).toBeVisible({ timeout: 120_000 })
    expect(new URL(page.url()).pathname).toBe(workspacePath)
    await expect(trust(page)).toHaveCount(0)
    const { items } = await asOwner(org, client => client.call('workspaces.list', { params: { orgId: org.id }, query: {} }))
    expect(items).toHaveLength(1)
  })

  test('without an AI model the page says so while it prepares, and the message and its file wait in the chat', async ({ page, org }) => {
    test.setTimeout(240_000)
    await page.goto(`/o/${org.slug}/agents/open`)
    await words(page).fill('Which contract ends first?')
    await attach(page, note('contract.txt', 'It ends in May.'))
    await expect(page.locator('[data-no-model]')).toContainText(en('cloud.start.noModel.title'))
    await run(page).click()
    await openTask(page)
    await page.getByRole('button', { name: en('cloud.ai.skipForNow') }).click({ timeout: 180_000 })
    await expect(page.locator('[contenteditable="true"]').first()).toHaveText('Which contract ends first?')
    await expect(page.getByText('contract.txt').first()).toBeVisible()
    await expect(page.getByText(en('cloud.ai.noConnection.owner')).first()).toBeVisible()
  })

  test('an answer goes on: its words are in the box of Specs, one that is too long comes as a document, and a short one offers nothing', async ({ page, org, scriptedModel }) => {
    test.setTimeout(300_000)
    const plan = `# Refunds\n\nUp to 100 euros the shop pays back at once. ${'Above that somebody in Finance decides within two days. '.repeat(6)}`.trim()
    const long = `# The whole plan\n\n${'Every step of the plan is written down here, with who does it. '.repeat(220)}`.trim()
    const model = await scriptedModel(body => {
      const asked = JSON.stringify(body)
      return { text: asked.includes('Tell me all of it') ? long : asked.includes('How do refunds work') ? plan : 'Hello! How can I help?' }
    })
    await shareModel(org, model)
    const steps = page.locator('[data-next-steps]')
    const ask = async (text: string) => {
      const box = page.locator('[contenteditable="true"]').first()
      await box.fill(text)
      await box.press('Enter')
    }

    await page.goto(`/o/${org.slug}/agents/open`)
    await words(page).fill('Hello')
    await run(page).click()
    await openTask(page)
    await expect(page.getByText('Hello! How can I help?').first()).toBeVisible({ timeout: 180_000 })
    await expect(steps).toHaveCount(0)
    await ask('How do refunds work?')
    await expect(steps).toBeVisible({ timeout: 60_000 })
    // Studio is off here, so an answer does not go there
    await expect(steps.getByRole('button')).toHaveText([en('artifacts.save.action'), en('cloud.answer.toSpec')])
    await expectNoSeriousViolations(page)
    await shot(page, 'next-steps')
    const chat = page.url()
    await steps.getByRole('button', { name: en('cloud.answer.toSpec') }).click()
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/specs/start$`))
    await expect(page.getByRole('textbox', { name: en('specs.start.title') })).toHaveValue(plan)
    await shot(page, 'next-steps-spec')

    // Back in the chat it is as it was; a long answer is a document of the spec
    await page.goBack()
    await expect(page).toHaveURL(chat)
    await expect(steps).toBeVisible({ timeout: 60_000 })
    await ask('Tell me all of it')
    await expect(page.getByText('The whole plan').first()).toBeVisible({ timeout: 60_000 })
    await expect(steps).toBeVisible({ timeout: 60_000 })
    await expect(steps).toHaveCount(1)
    await steps.getByRole('button', { name: en('cloud.answer.toSpec') }).click()
    await expect(page.getByText(`${en('cloud.answer.file')}.md`)).toBeVisible()
    await expect(page.getByRole('textbox', { name: en('specs.start.title') })).toHaveValue('')
  })

  test('the question stands beside each command that waits: allowed there, only the command that waits still needs an answer', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(300_000)
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const commands = ['echo one > one.txt', 'echo two > two.txt', 'echo three > three.txt']
    const model = await scriptedModel(body => {
      if (askedBy(body) === 'reviewer') return { text: autoModeVerdict('allow') }
      const bash = offeredToolName(body, /(^|_)bash$/i)
      const next = commands.find(command => !JSON.stringify(body).includes(command))
      return bash && next ? { toolCalls: [{ name: bash, arguments: { command: next } }] } : { text: 'All three are written.' }
    })
    await shareModel(org, model)
    await page.goto(`/o/${org.slug}/agents/open`)
    await words(page).fill('Write three files')
    await repository(page).click()
    await choice(page, installed.repositories[0]!.fullName).check()
    await done(page).click()
    await send(page).click()
    await expect(chat(page)).toContainText(en('cloud.cowork.direct.approval'), { timeout: 180_000 })
    await openTask(page)

    const yes = page.getByRole('button', { name: en('chat.permissionYes'), exact: true })
    const waits = (command: string) => page.locator('[data-message-box]').filter({ hasText: command })
    await expect(waits(commands[0]!)).toBeVisible({ timeout: 60_000 })
    await expect(trust(page)).toHaveCount(1) // the one above the box goes when the one beside the command comes
    await expect(trust(page)).toBeVisible()
    await expectNoSeriousViolations(page)
    await shot(page, 'trust-beside-command')
    await yes.click()
    await expect(waits(commands[1]!)).toBeVisible({ timeout: 60_000 })
    await expect(trust(page)).toHaveCount(1) // it stood above the box again until this command came
    await expect(trust(page)).toBeVisible()
    await trust(page).getByRole('button', { name: en('chat.repositoryTrust.allow'), exact: true }).click()
    await expect(trust(page)).toHaveCount(0, { timeout: 30_000 })
    // the command that was asked about before still waits for its own answer, and the one after it asks no more
    await expect(waits(commands[1]!)).toBeVisible()
    await yes.click()
    // the answer itself: the chat is named with the same words before it ends
    await expect(page.getByRole('paragraph').filter({ hasText: 'All three are written.' })).toBeVisible({ timeout: 60_000 })
    await expect(yes).toHaveCount(0)
  })

  test('put off, the question stays away in this chat and the agent works without the commands', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(300_000)
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    await shareModel(org, fakeModel)
    await page.goto(`/o/${org.slug}/agents/open`)
    await words(page).fill('Say hello')
    await repository(page).click()
    await choice(page, installed.repositories[0]!.fullName).check()
    await done(page).click()
    await send(page).click()
    await openTask(page)
    await expect(trust(page)).toBeVisible({ timeout: 180_000 })
    await trust(page).getByRole('button', { name: en('chat.repositoryTrust.later') }).click()
    await expect(trust(page)).toHaveCount(0)
    await expect(page.locator('[contenteditable="true"]').first()).toBeFocused()
    await page.reload()
    await expect(page.locator('[contenteditable="true"]').first()).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText('Say hello').first()).toBeVisible({ timeout: 30_000 })
    await expect(trust(page)).toHaveCount(0)
  })
})
