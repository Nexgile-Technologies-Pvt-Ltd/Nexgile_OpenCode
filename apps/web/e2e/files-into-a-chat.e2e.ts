/**
 * LST (epic #2305 of #2293): what somebody puts into a message is often a file. One of more than 6 MB never arrived: the connection was closed, for every try again
 * too. Of a fax the agent saw the first page and nobody said that there are others, a drawing it did not see at all, and an email or a file of LibreOffice
 * was letters without sense. Nobody told it where a picture lies, so it could not put the logo into the project.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { fax } from '../../../packages/file-readers/src/testing/fax-file.ts'
import { msgFile } from '../../../packages/file-readers/src/testing/message-file.ts'
import { pricesFromOutlook } from '../../../packages/file-readers/src/testing/outlook-email.ts'
import type { FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, test } from './support/fixtures.ts'
import { containerOf } from './support/killed-runner.ts'
import { freshOwner } from './support/notifications.ts'
import { newChat } from './support/screen.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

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
