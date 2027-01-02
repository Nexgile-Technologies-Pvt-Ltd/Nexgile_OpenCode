/**
 * EVR-6: a hint under the message box when a first message leaves out something important (docs/cloud/working-in-a-workspace.md,
 * "A hint when a task is too thin"). The rules and their list of 100 messages are in packages/shared/src/prompt-hints.
 *
 * - The chat without a workspace: the hint comes when the person stops typing, goes with the next key, and is never there
 *   twice for the same text; what is typed goes nowhere for it; its form goes into the text, and what nobody filled in
 *   is not sent. With the mouse, the keyboard, on a phone, in both themes.
 * - No hint for a question, one word, other languages, a command, a long paste, a file, or a text that came back.
 * - "Do not show again" holds after a reload, on the first page and in the other tab, and can be taken back.
 * - The switch off: the boxes are as before.
 * - In a workspace (runner containers): the chat, the workstream and the row in Settings, Input.
 */
import type { Locator, Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { animationsDone, holds } from './support/waits.ts'
import { createSettledWorkspace, deleteWorkspaces, shareModel, trustAndOpen } from './support/workspace.ts'

/** Longer than the pause after which a hint comes (`PROMPT_HINT_PAUSE_MS`). */
const NO_HINT_MS = 1_300

/** In both themes. */
async function expectAccessible(page: Page) {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await animationsDone(page)
    await expectNoSeriousViolations(page)
  }
}
const shot = async (page: Page, name: string) => {
  await animationsDone(page)
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) })
}
const line = (page: Page) => page.locator('[data-prompt-hint]:visible')
/** What the hint asks for now: '' while there is none. */
const asks = (page: Page) => line(page).evaluateAll(all => all.map(el => el.getAttribute('data-prompt-hint')).join())
const insert = (page: Page) => page.locator('[data-prompt-hint-insert]')
const turnOff = (page: Page) => page.getByRole('button', { name: en('chatInput.hint.turnOff'), exact: true })
const chat = (page: Page) => page.locator('[data-direct-chat]')
const words = (page: Page) => chat(page).getByRole('textbox')
const sendButton = (page: Page) => chat(page).locator('button[type=submit]')
const choice = (page: Page, fullName: string) => page.locator(`[data-code-choice="${fullName}"]`).getByRole('radio')

async function type(page: Page, box: Locator, text: string) {
  await box.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type(text, { delay: 15 })
}
const open = async (page: Page, slug: string) => {
  await page.goto(`/o/${slug}/agents/open`)
  await expect(words(page)).toBeFocused({ timeout: 30_000 })
}
const chooseCode = async (page: Page, fullName: string) => {
  await choice(page, fullName).check()
  await chat(page).getByRole('button', { name: en('common.done'), exact: true }).click()
}

test('the normal way: which code, then what is missing, a form in the text, and only what was filled in is sent', async ({ page, org, fakeGithub, fakeModel }) => {
  test.setTimeout(120_000)
  await setFlag('cloud.prompt_hints', '--enabled', 'true', '--allow-org', org.slug)
  const { account } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await shareModel(org, fakeModel)
  const sent: string[] = []
  page.on('request', request => sent.push(`${request.url()} ${request.postData() ?? ''}`))
  await open(page, org.slug)

  // Nothing is chosen that the agent could work on: this comes first, and its button opens the choice
  await type(page, words(page), 'fix login')
  await expect(line(page)).toContainText(en('chatInput.hint.repository.question'))
  await expect(insert(page)).toHaveText(en('chatInput.hint.repository.choose'))
  await shot(page, 'which-code')
  await insert(page).click()
  await chooseCode(page, `${account}/hello-world`)
  // Never twice for the same text, whatever it asked for
  await holds(() => asks(page), '', NO_HINT_MS, 'the hint for a text that had one')

  // Typed on: the next one asks what a repair needs
  await words(page).click()
  await page.keyboard.press('End')
  await page.keyboard.type(' page')
  await expect(line(page)).toContainText(en('chatInput.hint.fix.problem'))
  await expect(line(page)).toContainText(en('chatInput.hint.fix.problemExample'))
  await expectNoSeriousViolations(page)
  await shot(page, 'hint')
  const box = await words(page).boundingBox()

  // It goes with the next key, and the box stays where it is
  await page.keyboard.type('s')
  await expect(line(page)).toHaveCount(1)
  expect(await asks(page)).toBe('')
  await expect(insert(page)).toBeHidden()
  expect(await words(page).boundingBox()).toEqual(box)
  await page.keyboard.press('Backspace')
  await holds(() => asks(page), '', NO_HINT_MS, 'the hint for "fix login page" once more')
  await page.keyboard.type(' now')
  await expect(line(page)).toContainText(en('chatInput.hint.fix.problem'))

  // The form: the caret stands behind its first question. A double click takes it over once, and stays in the box
  await insert(page).dblclick()
  await expect(words(page)).toBeFocused()
  await page.keyboard.type('the page stays empty')
  await expect(words(page)).toHaveText(`fix login page now\n\n${en('chatInput.hint.form.problem')} the page stays empty\n${en('chatInput.hint.form.fixed')} \n${en('chatInput.hint.form.place')} `, { useInnerText: true })
  await holds(() => asks(page), '', NO_HINT_MS, 'a second hint for a message with a form')
  await shot(page, 'form')
  expect(sent.filter(request => request.includes('login')), 'what is typed goes nowhere').toEqual([])
})

test('a refused message comes back without a hint, and may be sent at any time without an answer to it', async ({ page, org }) => {
  await setFlag('cloud.prompt_hints', '--enabled', 'true', '--allow-org', org.slug)
  await open(page, org.slug)
  await type(page, words(page), 'improve the search')
  await expect(line(page)).toContainText(en('chatInput.hint.repository.question'))
  // No model is connected
  await page.keyboard.press('Enter')
  await expect(chat(page).getByRole('alert')).toHaveText(en('cloud.cowork.direct.noModel'), { timeout: 30_000 })
  await expect(words(page)).toHaveText('improve the search')
  await holds(() => asks(page), '', NO_HINT_MS, 'a hint for what came back')
  await page.reload()
  await expect(words(page)).toHaveText('improve the search', { timeout: 30_000 })
  await holds(() => asks(page), '', NO_HINT_MS, 'a hint for a draft')
})

test('no hint where nothing is missing or nothing can be told; one in German', async ({ page, org }) => {
  await setFlag('cloud.prompt_hints', '--enabled', 'true', '--allow-org', org.slug)
  await open(page, org.slug)
  for (const text of [
    'login',
    'why is the search slow?',
    'ログインを直してください',
    'Bitte erkläre mir, wie die Anmeldung funktioniert',
    '`npm test` fails',
  ]) {
    await type(page, words(page), text)
    await expect(words(page)).toHaveText(text)
    await holds(() => asks(page), '', NO_HINT_MS, `a hint for "${text}"`)
  }
  // A long paste: 300 lines that begin like a thin task
  await words(page).fill('')
  await words(page).click()
  await page.keyboard.insertText(`fix login\n${Array.from({ length: 300 }, (_, n) => `line ${n} of a log`).join('\n')}`)
  await holds(() => asks(page), '', NO_HINT_MS, 'a hint for a long paste')
  // A picture says what words leave out; taken out again, the next words are asked about
  await words(page).fill('')
  await chat(page).locator('input[type=file]').setInputFiles({ name: 'login.txt', mimeType: 'text/plain', buffer: Buffer.from('the page is white') })
  await expect(chat(page).locator('[data-chat-file]')).toHaveCount(1)
  await type(page, words(page), 'fix login')
  await holds(() => asks(page), '', NO_HINT_MS, 'a hint beside a file')
  await chat(page).locator('[data-chat-file]').click()
  await expect(chat(page).locator('[data-chat-file]')).toHaveCount(0)
  await type(page, words(page), 'Anmeldung reparieren')
  await expect.poll(() => asks(page)).toBe('repository')
})

test('"Do not show again" holds after a reload, on the first page and in another tab, and can be taken back', async ({ page, org }) => {
  await setFlag('cloud.prompt_hints', '--enabled', 'true', '--allow-org', org.slug)
  const other = await page.context().newPage()
  await other.goto(`/o/${org.slug}/home`)
  const first = other.locator('[data-home-box] textarea')
  await type(other, first, 'fix login')
  await expect(line(other)).toContainText(en('chatInput.hint.repository.question'))
  await expectAccessible(other)
  await shot(other, 'first-page')

  await open(page, org.slug)
  await type(page, words(page), 'fix login')
  await expect(line(page)).toContainText(en('chatInput.hint.repository.question'))
  await turnOff(page).click()
  await expect(page.locator('[data-prompt-hint]')).toHaveCount(0)
  await expect(words(page)).toBeFocused()
  await expect(words(page)).toHaveText('fix login')
  await expect(page.getByText(en('chatInput.hint.turnedOff'))).toBeVisible()
  await expect(other.locator('[data-prompt-hint]'), 'the other tab hears of it').toHaveCount(0)
  await page.reload()
  await expect(words(page)).toHaveText('fix login', { timeout: 30_000 })
  await page.keyboard.type(' page')
  await holds(() => page.locator('[data-prompt-hint]').count(), 0, NO_HINT_MS, 'the line after a reload')

  // On the first page, the button asks for the code where it is chosen there; the end of the hints is taken back at once
  await page.evaluate(() => localStorage.clear())
  await other.reload()
  await type(other, first, 'improve search')
  await expect(line(other)).toContainText(en('chatInput.hint.repository.question'))
  await turnOff(other).click()
  await expect(other.locator('[data-prompt-hint]')).toHaveCount(0)
  await other.getByRole('button', { name: en('toast.undo') }).click()
  await expect(other.locator('[data-prompt-hint]')).toHaveCount(1)
  await type(other, first, 'improve search speed')
  await expect.poll(() => asks(other)).toBe('repository')
})

test('at the width of a phone, in the chat and on the first page', async ({ page, org }) => {
  test.setTimeout(120_000)
  await setFlag('cloud.prompt_hints', '--enabled', 'true', '--allow-org', org.slug)
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`/o/${org.slug}/agents/open`)
    await type(page, words(page), 'fix login')
    await expect.poll(() => asks(page)).toBe('repository')
    expect(await sideways(page), `the chat at ${width} px`).toEqual([])
    for (const part of [insert(page), turnOff(page), sendButton(page), words(page)]) await expect(part).toBeInViewport({ ratio: 1 })
    await shot(page, `chat-${width}`)
    await page.goto(`/o/${org.slug}/home`)
    await type(page, page.locator('[data-home-box] textarea'), 'fix login')
    await expect.poll(() => asks(page)).toBe('repository')
    expect(await sideways(page), `the first page at ${width} px`).toEqual([])
    await expect(insert(page)).toBeInViewport({ ratio: 1 })
    await shot(page, `first-page-${width}`)
  }
})

for (const { zoom, width, height } of [{ zoom: 200, width: 640, height: 360 }, { zoom: 400, width: 320, height: 256 }]) {
  test(`in a low window (zoom ${zoom} %) everything around the box can still be reached`, async ({ page, org, fakeModel }) => {
    await setFlag('cloud.prompt_hints', '--enabled', 'true', '--allow-org', org.slug)
    await shareModel(org, fakeModel)
    await page.setViewportSize({ width, height })
    await page.goto(`/o/${org.slug}/agents/open`)
    await type(page, words(page), 'fix login')
    await expect.poll(() => asks(page)).toBe('repository')
    expect(await sideways(page)).toEqual([])
    // the way to the settings is left out where there is no room for it
    const last = page.locator('[data-composer-actions] button:visible').first()
    await last.scrollIntoViewIfNeeded()
    await expect(last).toBeInViewport({ ratio: 1 })
    await words(page).scrollIntoViewIfNeeded()
    await expect(words(page)).toBeInViewport({ ratio: 1 })
    // A long text scrolls in the box, and the line that is written stays in sight
    await words(page).press('End')
    for (let n = 1; n <= 12; n++) { await words(page).press('Shift+Enter'); await page.keyboard.type(`line ${n}`) }
    await expect(sendButton(page)).toBeInViewport({ ratio: 1 })
    const box = page.locator('[data-composer-content]')
    expect(await box.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollTop + el.clientHeight > el.scrollHeight - 30), 'the last line is in sight').toBe(true)
    await shot(page, `low-${zoom}`)
  })
}

test('in the dark, and with the keyboard alone', async ({ page, org, fakeGithub }) => {
  test.setTimeout(120_000)
  await setFlag('cloud.prompt_hints', '--enabled', 'true', '--allow-org', org.slug)
  const { account } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await page.emulateMedia({ colorScheme: 'dark' })
  await open(page, org.slug)
  await type(page, words(page), 'add export')
  await expect.poll(() => asks(page)).toBe('repository')
  await expectNoSeriousViolations(page)
  await shot(page, 'dark')

  // Escape in the line goes back to the box; the keyboard reaches the button that the hint brought
  const tabTo = async (target: Locator) => {
    for (let n = 0; n < 12 && !await target.evaluate(el => el === document.activeElement); n++) await page.keyboard.press('Tab')
    await expect(target).toBeFocused()
  }
  await words(page).focus()
  await tabTo(insert(page))
  await page.keyboard.press('Escape')
  await expect(words(page)).toBeFocused()
  expect(await asks(page)).toBe('')
  await chat(page).getByRole('button', { name: new RegExp(`^${en('cloud.cowork.repository')}`) }).click()
  await chooseCode(page, `${account}/hello-world`)
  await words(page).focus()
  await page.keyboard.press('End')
  await page.keyboard.type(' of invoices', { delay: 15 })
  await expect(line(page)).toContainText(en('chatInput.hint.add.result'))
  await tabTo(insert(page))
  await page.keyboard.press('Enter')
  await expect(words(page)).toBeFocused()
  await page.keyboard.type('a CSV file')
  await expect(words(page)).toContainText(`${en('chatInput.hint.form.added')} a CSV file`)
})

test('an Editor gets it like the Owner; a Viewer, who starts nothing, never sees it', async ({ page, org, addMember, signInAs, fakeGithub }) => {
  await setFlag('cloud.prompt_hints', '--enabled', 'true', '--allow-org', org.slug)
  for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
    await addMember(org, email, role)
    await signInAs(page, email)
    await page.goto(`/o/${org.slug}/home`)
    await expect(page.locator('[data-home]')).toBeVisible()
    const box = page.locator('[data-home-box] textarea')
    if (role === 'viewer') {
      await expect(box).toHaveCount(0)
      await page.goto(`/o/${org.slug}/agents/open`)
      await expect(page.locator('main, [data-shell-frame]').first()).toBeVisible()
      await holds(() => page.locator('[data-prompt-hint]').count(), 0, NO_HINT_MS, 'the line for a Viewer')
      continue
    }
    // Without any code there is nothing that an Editor can choose, and only an Owner or Admin connects some: the next question comes
    await type(page, box, 'fix login')
    await expect.poll(() => asks(page)).toBe('problem')
    await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    await page.reload()
    await type(page, box, 'fix login')
    await expect.poll(() => asks(page)).toBe('repository')
  }
})

test('the switch off: the boxes are as before', async ({ page, org }) => {
  await open(page, org.slug)
  await type(page, words(page), 'fix login')
  await holds(() => page.locator('[data-prompt-hint]').count(), 0, NO_HINT_MS, 'the line in the chat')
  await page.goto(`/o/${org.slug}/home`)
  await type(page, page.locator('[data-home-box] textarea'), 'fix login')
  await holds(() => page.locator('[data-prompt-hint]').count(), 0, NO_HINT_MS, 'the line on the first page')
})

test.describe('In a workspace', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('the first message of a workstream and of a chat, and the row in Settings', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(300_000)
    await setFlag('cloud.prompt_hints', '--enabled', 'true', '--allow-org', org.slug)
    const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const workspace = await createSettledWorkspace(org, { name: 'hello-world', repositoryIds: [repositories[0]!.id] })
    await page.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
    await trustAndOpen(page, fakeModel)
    const address = new URL(page.url()).pathname

    // The workstream
    const stream = page.getByTestId('project-chat-composer')
    const box = stream.getByRole('textbox')
    await type(page, box, 'fix login')
    await expect(line(page)).toContainText(en('chatInput.hint.fix.problem'))
    await expectAccessible(page)
    await shot(page, 'workstream')
    await insert(page).click()
    await page.keyboard.type('the page stays empty')
    await page.keyboard.press('Enter')
    await expect.poll(() => page.locator('main').innerText(), { timeout: 60_000 }).toContain('the page stays empty')
    expect(await page.locator('main').innerText()).not.toContain(en('chatInput.hint.form.fixed'))
    // From the second message on there is no hint
    await expect(box).toHaveValue('')
    await type(page, box, 'improve search')
    await holds(() => page.locator('[data-prompt-hint]').count(), 0, NO_HINT_MS, 'the line of a second message')
    await box.fill('')

    // A chat
    await page.keyboard.press('Alt+n')
    await expect.poll(() => new URL(page.url()).searchParams.get('route') ?? '', { timeout: 30_000 }).toContain('/session/')
    const chatRoute = new URL(page.url()).searchParams.get('route')!
    const rich = page.locator('[contenteditable="true"]').first()
    await expect(rich).toBeFocused({ timeout: 30_000 })
    await page.keyboard.type('add export', { delay: 15 })
    await expect.poll(() => asks(page)).not.toBe('')
    await expectAccessible(page)
    await shot(page, 'chat')
    await turnOff(page).click()
    await expect(page.locator('[data-prompt-hint]')).toHaveCount(0)
    await expect(rich).toBeFocused()

    // Back on in Settings, and then in the box
    await page.goto(`${address}?route=settings%2Finput`)
    const row = page.getByRole('switch', { name: en('settings.input.promptHints') })
    await expect(row).toHaveAttribute('aria-checked', 'false', { timeout: 60_000 })
    await row.click()
    await expect(row).toHaveAttribute('aria-checked', 'true')
    await shot(page, 'settings')
    await page.goto(`${address}?route=${encodeURIComponent(chatRoute)}`)
    await expect(rich).toBeVisible({ timeout: 60_000 })
    await type(page, rich, 'add an export')
    await expect.poll(() => asks(page)).not.toBe('')
  })
})
