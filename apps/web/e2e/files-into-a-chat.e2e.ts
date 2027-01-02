/**
 * LST (epic #2305 of #2293): what somebody puts into a message is often a file. One of more than 6 MB never arrived: the connection was closed, for every try again
 * too. Of a fax the agent saw the first page and nobody said that there are others, a drawing it did not see at all, and an email or a file of LibreOffice
 * was letters without sense. Nobody told it where a picture lies, so it could not put the logo into the project. A log of 14 MB was refused. A file that
 * was dropped on the project chat opened in place of the page.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { fax } from '../../../packages/file-readers/src/testing/fax-file.ts'
import { msgFile } from '../../../packages/file-readers/src/testing/message-file.ts'
import { pricesFromOutlook } from '../../../packages/file-readers/src/testing/outlook-email.ts'
import type { FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, test } from './support/fixtures.ts'
import { containerOf } from './support/killed-runner.ts'
import { freshOwner } from './support/notifications.ts'
import { newChat } from './support/screen.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'

const OLD_OFFICE = new URL('../../../packages/file-readers/src/__tests__/fixtures/old-office/', import.meta.url)
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#2040c0"/></svg>'

test.use({ orgOwner: freshOwner('files') })
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

interface Given { name: string; mimeType: string; buffer: Buffer }
const file = (name: string, mimeType: string, buffer: Uint8Array | string): Given => ({ name, mimeType, buffer: Buffer.from(buffer as Uint8Array) })

/** What the model gets with a message: its words, and how many pictures. */
function lastMessage(body: unknown): { words: string; pictures: number } {
  const parts = (body as { messages?: { role: string; content: string | { type: string; text?: string }[] }[] }).messages?.findLast(({ role }) => role === 'user')?.content ?? ''
  if (typeof parts === 'string') return { words: parts, pictures: 0 }
  return { words: parts.map(({ text }) => text ?? '').join('\n'), pictures: parts.filter(({ type }) => type === 'image_url').length }
}

async function send(page: Page, files: Given[], words: string): Promise<void> {
  await page.locator('input[type=file]').last().setInputFiles(files)
  const box = page.getByRole('textbox').last()
  await box.fill(words)
  await expect(page.getByRole('button', { name: `${en('common.remove')}: ${files.at(-1)!.name}`, exact: true })).toBeVisible()
  await box.press('Enter')
}

test('a file of 11 MB arrives, and the agent can read and use what it is given: a fax, a drawing, emails and files of LibreOffice @slow', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  allowFakeGithubFavicon(consoleGuard)
  const got: { words: string; pictures: number }[] = []
  const model = await scriptedModel((body): FakeTurn => {
    // not the call that only asks for a title
    if ((body as { tools?: unknown[] }).tools?.length) got.push(lastMessage(body))
    return { content: 'I looked at it.' }
  })
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: { ...model, seesImages: true }, guard: consoleGuard }, { name: 'files' })
  const given = async (words: string) => {
    await expect.poll(() => got.findLast((one) => one.words.includes(words)), { timeout: 60_000 }).toBeDefined()
    return got.findLast((one) => one.words.includes(words))!
  }
  /** A file of the workspace, by the line that tells the agent of it. */
  const inWorkspace = (path: string) => execFileSync('docker', ['exec', '-u', '10001:10001', containerOf(workspace.id), 'cat', path], { maxBuffer: 1 << 26 })
  const places = (words: string, start: string) => [...words.matchAll(new RegExp(`^\\[${start}: (.*)\\]$`, 'gm'))].map((match) => match[1]!)

  await newChat(page)

  await test.step('a log of 11 MB', async () => {
    const log = Buffer.from('2027-01-02 10:00:00 INFO order 4711 was paid\n'.repeat(245_000))
    expect(log.length).toBeGreaterThan(11_000_000)
    await send(page, [file('shop.log', 'text/plain', log)], 'Why is the shop slow?')
    const { words } = await given('Why is the shop slow?')
    expect(inWorkspace(places(words, 'Stored at')[0]!).equals(log)).toBe(true)
  })

  await test.step('a fax and a drawing: the model sees them, and the agent knows where they lie', async () => {
    const pages = fax(3)
    await send(page, [file('fax.tif', 'image/tiff', pages), file('logo.svg', 'image/svg+xml', LOGO)], 'Put the logo on the page')
    const { words, pictures } = await given('Put the logo on the page')
    expect(pictures).toBe(2)
    expect(places(words, 'Stored at').map((path) => inWorkspace(path).toString('base64'))).toEqual([pages.toString('base64'), Buffer.from(LOGO).toString('base64')])
    expect(words).toContain('[It has more pages. You are shown the first, and the next 2 are pictures at: ')
    for (const path of /next 2 are pictures at: (.*)\]/.exec(words)![1]!.split(', ')) expect(inWorkspace(path).subarray(1, 4).toString()).toBe('PNG')
  })

  await test.step('a person leafs through the fax, and a download is the file that was given', async () => {
    const message = page.getByTitle(en('chat.clickToOpen').replace('{{name}}', 'fax.tif'))
    await message.click()
    await expect(page.getByText('fax.tif · 1/3')).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByText('fax.tif · 2/3')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByText('fax.tif · 2/3')).toBeHidden()
    await page.getByTitle(en('chat.clickToOpen').replace('{{name}}', 'logo.svg')).click({ button: 'right' })
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: en('preview.image.downloadACopy') }).click()])
    expect(download.suggestedFilename()).toBe('logo.svg')
    expect(readFileSync(await download.path(), 'utf8')).toBe(LOGO)
  })

  await test.step('an email of Outlook and files of LibreOffice come with their text', async () => {
    const office = (name: string) => file(name, '', readFileSync(new URL(name, OLD_OFFICE)))
    await send(page, [file('prices.msg', '', msgFile(pricesFromOutlook())), office('terms.odt'), office('rates.ods'), office('terms.rtf')], 'What changed in the terms?')
    const { words } = await given('What changed in the terms?')
    const texts = places(words, 'Markdown version').map((path) => inWorkspace(path).toString())
    expect(texts).toHaveLength(4)
    expect(texts[0]).toContain('ada.example@acme.test')
    expect(texts[0]).toContain('| Kestrel lamp |')
    expect(texts[1]).toContain('~~Refunds within 14 days.~~ (removed) Refunds within 30 days of the purchase.')
    expect(texts[2]).toContain('| 3 | Spain | 300 | 250 | 600 |')
    expect(texts[3]).toContain('| Team | 2 days | Weekdays only. / Not on public holidays. |')
    const attached = places(words, 'Files attached to it')[0]!.split(', ')
    expect(inWorkspace(attached.find((path) => path.endsWith('_rules.txt'))!).toString()).toBe('The ochre rules.')
  })
})

/** Holds back the parts of an upload until the test lets them go. */
async function heldParts(page: Page): Promise<() => Promise<void>> {
  let letGo!: () => void
  const held = new Promise<void>((resolve) => { letGo = resolve })
  const part = /\/objects\/[^/]+\/parts\/\d+/
  await page.route(part, async (route) => {
    await held
    await route.continue()
  })
  return async () => {
    letGo()
    await page.unroute(part, () => {})
  }
}

const box = (page: Page) => page.getByRole('textbox').last()
const inBox = (page: Page, name: string) => page.getByRole('button', { name: `${en('common.remove')}: ${name}`, exact: true })
/** Drops a file, as from the folder of a computer. Answers whether the page let the browser have it, which opens it in place of the page. */
const drop = (page: Page, on: Locator, name: string, bytes: number) => on.evaluate((place, [name, bytes]) => {
  const dataTransfer = new DataTransfer()
  dataTransfer.items.add(new File(['order 4711 was paid\n'.repeat(Math.ceil(Number(bytes) / 20))], String(name), { type: 'text/plain' }))
  const sent = ['dragenter', 'dragover', 'drop'].map((type) => place.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true })))
  return sent.at(-1)!
}, [name, bytes] as const)

const toProject = (page: Page) => page.getByRole('main').getByRole('button', { name: 'hello-world', exact: true }).first().click()
/** From an open chat. The button opens and closes the list of the chats, and the page brings back the one that was open. */
async function otherChat(page: Page): Promise<string> {
  await toProject(page)
  const start = page.getByTestId('threads-panel-new-chat')
  await expect(async () => {
    if (!await start.isVisible()) await page.getByTestId('project-threads-button').click({ timeout: 3_000 })
    await expect(start).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 30_000 })
  return newChat(page)
}
/** As the browser's back button does it: the page stays, and shows another address. */
const goTo = (page: Page, address: string) => page.evaluate((to) => {
  history.pushState({}, '', to)
  dispatchEvent(new PopStateEvent('popstate', { state: {} }))
}, address)

test('a log that is too large for a message goes to the workspace in parts, into the chat it was chosen for, and waits there @slow', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  allowFakeGithubFavicon(consoleGuard)
  const got: string[] = []
  const model = await scriptedModel((body): FakeTurn => {
    if ((body as { tools?: unknown[] }).tools?.length) got.push(lastMessage(body).words)
    return { content: 'I looked at it.' }
  })
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { name: 'files' })
  const inRunner = (...command: string[]) => execFileSync('docker', ['exec', '-u', '10001:10001', containerOf(workspace.id), ...command]).toString().trim()
  const given = async (words: string) => {
    await expect.poll(() => got.find((one) => one.includes(words)), { timeout: 60_000 }).toBeDefined()
    return got.find((one) => one.includes(words))!
  }
  const lies = (words: string, name: string) => words.split('\n').map((line) => /(\/\S*\.nexgile\/uploads\/[\w-]+\/[^\]\s]+)/.exec(line)?.[1]).find((path) => path?.endsWith(`/${name}`))!
  const log = (name: string, bytes: number) => file(name, 'text/plain', 'order 4711 was paid\n'.repeat(Math.ceil(bytes / 20)))

  const first = await newChat(page)
  const firstAddress = page.url()
  await test.step('while it is on its way a message does not go without it, and another chat can be looked at', async () => {
    const letGo = await heldParts(page)
    await page.locator('input[type=file]').last().setInputFiles([file('notes.txt', 'text/plain', 'The shop is slow since Monday.'), log('shop.log', 14_000_000)])
    await box(page).fill('Why is the shop slow?')
    await expect(inBox(page, 'notes.txt')).toBeVisible()
    await box(page).press('Enter')
    await expect(page.getByText(en('toast.attachmentOnTheWay'))).toBeVisible()
    await expect(box(page)).toHaveText('Why is the shop slow?')
    expect(await otherChat(page)).not.toBe(first)
    await expect(inBox(page, 'notes.txt')).toHaveCount(0)
    await letGo()
    await expect.poll(() => inRunner('sh', '-c', 'find / -path "*/.nexgile/uploads/*" -name shop.log -size +13000k 2>/dev/null || true'), { timeout: 60_000 }).not.toBe('')
    await expect(inBox(page, 'shop.log')).toHaveCount(0)
  })

  await test.step('it is in the chat that it was chosen for, beside what was there, also after the page is loaded again', async () => {
    await goTo(page, firstAddress)
    for (const again of [false, true]) {
      if (again) await page.reload()
      await expect(inBox(page, 'notes.txt')).toBeVisible({ timeout: 60_000 })
      await expect(inBox(page, 'shop.log')).toBeVisible()
      await expect(box(page)).toHaveText('Why is the shop slow?')
    }
    await box(page).press('Enter')
    const path = lies(await given('Why is the shop slow?'), 'shop.log')
    expect(inRunner('wc', '-c', path)).toBe(`14000000 ${path}`)
    expect(await given('Why is the shop slow?')).toContain('notes.txt')
  })

  await test.step('two files that are too much only together both arrive, and a second try after the answer needs nothing more', async () => {
    await expect(page.getByText('I looked at it.').last()).toBeVisible({ timeout: 60_000 })
    await page.locator('input[type=file]').last().setInputFiles([log('may.log', 8_000_000), log('june.log', 8_000_000)])
    await box(page).fill('Compare both months')
    await expect(inBox(page, 'june.log')).toBeVisible({ timeout: 60_000 })
    await box(page).press('Enter')
    const words = await given('Compare both months')
    expect(words).toContain('may.log')
    expect(inRunner('wc', '-c', lies(words, 'june.log'))).toContain('8000000 ')
  })

  await test.step('on the project chat a file is dropped, and stays with the words over another page and a reload', async () => {
    await toProject(page)
    const projectAddress = page.url()
    const project = page.getByTestId('project-chat-input')
    const files = page.getByTestId('project-chat-files').getByRole('listitem')
    await project.fill('What happened in the night?')
    expect(await drop(page, page.locator('main').first(), 'beside.log', 100)).toBe(false)
    expect(await drop(page, project, 'night.log', 13_000_000)).toBe(false)
    expect(await drop(page, project, 'small.log', 100)).toBe(false)
    await expect(files).toHaveText(['small.log', 'night.log'], { timeout: 60_000 })
    await otherChat(page)
    await goTo(page, projectAddress)
    await expect(files).toHaveText(['small.log', 'night.log'])
    await page.reload()
    await expect(files).toHaveText(['small.log', 'night.log'], { timeout: 60_000 })
    await expect(project).toHaveValue('What happened in the night?')
    await project.press('Enter')
    const words = await given('What happened in the night?')
    expect(inRunner('wc', '-c', lies(words, 'night.log'))).toContain('13000000 ')
    await expect(files).toHaveCount(0)
  })
})

test('a first message with a file that cannot be read says which one and why, and goes without it @slow', async ({ page, org, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow?.(/storeAttachment/)
  const got: string[] = []
  const model = await scriptedModel((body): FakeTurn => {
    if ((body as { tools?: unknown[] }).tools?.length) got.push(lastMessage(body).words)
    return { content: 'The terms are fine.' }
  })
  await shareModel(org, model)
  await page.goto(`/o/${org.slug}/agents/open`)
  const chat = page.locator('[data-direct-chat]')
  await chat.getByRole('textbox').fill('What changed in the terms?')
  await chat.locator('input[type=file]').setInputFiles([file('terms.doc', 'application/msword', Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(5000)])), file('notes.txt', 'text/plain', 'Ask Ada.')])
  await chat.locator('button[type=submit]').click()
  await expect(chat.getByRole('alert')).toContainText('terms.doc', { timeout: 180_000 })
  await expect(chat.getByRole('alert')).toContainText('.docx')
  await chat.getByRole('button', { name: en('cloud.start.files.remove', { name: 'terms.doc' }) }).click()
  await chat.locator('button[type=submit]').click()
  await expect(page.getByText('The terms are fine.').first()).toBeVisible({ timeout: 120_000 })
  // One chat, one message, with the other file: the first try left nothing behind
  expect(got).toHaveLength(1)
  expect(got[0]).toContain('notes.txt')
})
