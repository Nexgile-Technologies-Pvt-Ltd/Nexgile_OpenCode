/**
 * Changing a page by hand in the Browser panel (SHW-5), as a person does it: the made-up shop of a workspace, the element that is pressed on in the live
 * view, the small panel beside the page and the list above the message box. `developer` plays the agent that writes the changes into the code.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { autoModeVerdict, messageText, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { SHOP_CHANGES, type ShopChange, type ShopKind } from '../../../../packages/browser-host/src/__tests__/shop-page.ts'
import type { StartScriptedModel } from './fixtures.ts'
import { drawnAt, GUIDE_REFUSAL, haveBrowser, inPage, inTerminal, laidOut, liveView, openWithAddressBar, pagePointOf, toolResults, type Target } from './live-view.ts'
import { askedBy, hasTools } from './scripted.ts'
import { en } from './session-checks.ts'

export const PAGE_EDITS = 'cloud.page_edits'

export const editorOf = (page: Page): Locator => page.getByRole('complementary', { name: en('browser.edits.panel') })
export const cardOf = (page: Page): Locator => page.getByRole('region', { name: en('browser.edits.card') })
export const rowsOf = (page: Page): Locator => cardOf(page).getByRole('listitem')
export const field = (page: Page, what: string): Locator => editorOf(page).locator(`[data-edit-field="${what}"] input`)
export const words = (page: Page): Locator => editorOf(page).getByRole('textbox', { name: en('browser.edits.words'), exact: true })
/** A change as the list says it: `Heading: size21text-title`. */
export const row = (name: string, what: string, from: string, to: string): RegExp =>
  new RegExp(`^${[en('browser.edits.row', { name, what }), en('browser.edits.fromTo', { from, to })].map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}`, 's')

/** Serves the shop that lies in `folder` of the project from the chat's terminal, and opens its basket in the panel. The page has the browser afterwards. */
export async function openShop(page: Page, target: Target, id: string, options: { folder?: string; port?: number } = {}): Promise<string> {
  const { folder = '.', port = 3000 } = options
  await inTerminal(page, `cd ${folder} && PORT=${port} bun server.ts`, `The shop is at http://localhost:${port}/basket`)
  const url = `http://localhost:${port}/basket`
  await haveBrowser(page, target, id)
  await openWithAddressBar(page, target, id, url, 'Garden shop')
  return url
}

/** Presses **Select element** and then on `selector` in the page; the panel is about it afterwards. */
export async function selectOnPage(page: Page, target: Target, id: string, selector: string): Promise<void> {
  await haveBrowser(page, target, id)
  await page.getByRole('button', { name: en('browser.edits.select'), exact: true }).click()
  await expect(page.locator('[data-browser-picking]')).toContainText(en('browser.edits.pick'))
  await expect(liveView(page)).toHaveAttribute('data-picking', '')
  await laidOut(page, target, id)
  const at = await drawnAt(page, await pagePointOf(page, target, id, selector))
  await page.mouse.move(at.x, at.y)
  await page.mouse.click(at.x, at.y)
  await expect(page.locator('[data-browser-picking]')).toHaveCount(0, { timeout: 15_000 })
  await expect(editorOf(page)).toBeVisible()
}

/** One of the made-up changes, in the panel, the way a person gets there: from the list of names, by typing, or with the buttons for the place. */
export async function changeByHand(page: Page, target: Target, id: string, one: ShopChange): Promise<void> {
  // Between the entries of a list, and between the words of an entry, is little room to press on: it is what stands around what was hit
  const role = one.selector === 'main ul' ? 'list' : one.selector.includes(' li') ? 'entry' : null
  await selectOnPage(page, target, id, role === 'list' ? 'main li' : one.selector)
  const title = editorOf(page).getByRole('heading')
  const isThere = async () => role === null || (await title.innerText()).startsWith(en(`browser.edits.role.${role}`))
  for (let up = 0; up < 4 && !(await isThere()); up++) {
    const now = await title.innerText()
    await editorOf(page).getByRole('button', { name: en('browser.edits.around') }).click()
    await expect(title).not.toHaveText(now)
  }
  expect(await isThere(), await title.innerText()).toBe(true)
  const before = await rowsOf(page).count()
  if (one.what === 'words') await words(page).fill(one.to)
  else if (one.what === 'order') {
    const now = Number(/^\d+/.exec(await editorOf(page).getByRole('group', { name: en('browser.edits.order') }).locator('[aria-live]').innerText())![0])
    for (let place = now; place > Number(one.to); place--) await editorOf(page).getByRole('button', { name: en('browser.edits.up'), exact: true }).click()
  } else if (one.token) {
    const box = field(page, one.what)
    const names = editorOf(page).locator(`[data-edit-field="${one.what}"]`).getByRole('button')
    await names.click()
    // A project without names of its own for this kind has the ones of its theme
    const options = page.getByRole('option')
    const own = options.filter({ hasText: one.token })
    await ((await own.count()) > 0 ? own.first() : options.filter({ hasText: new RegExp(`${one.to.replace('px', '')}$`) }).first()).click()
    await expect(box).toBeFocused()
  } else await field(page, one.what).fill(one.to)
  await expect(rowsOf(page)).toHaveCount(before + 1)
}

/** What the page has for the changes now: the values of the elements, as the browser reads them. */
export async function drawnValues(page: Page, target: Target, id: string): Promise<string[]> {
  await haveBrowser(page, target, id)
  return inPage(page, target, id, DRAWN)
}
const DRAWN = `(() => {
  const style = (selector, name) => getComputedStyle(document.querySelector(selector)).getPropertyValue(name)
  return [style('main h1', 'font-size'), style('main button', 'background-color'), style('main ul', 'row-gap'), document.querySelector('main button').textContent, [...document.querySelectorAll('main li')].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map(one => one.firstChild.textContent).join(', ')]
})()`
export const DRAWN_BY_THE_CODE = ['21px', 'rgb(13, 148, 136)', '8px', 'Pay', '2 × Watering can, 1 × Gloves, Voucher SPRING']
export const DRAWN_BY_HAND = ['24px', 'rgb(0, 137, 123)', '12px', 'Pay now', 'Voucher SPRING, 2 × Watering can, 1 × Gloves']

export interface Developer {
  model: Awaited<ReturnType<StartScriptedModel>>
  /** What came into the chat, word for word, and how many pictures came with it. */
  asked: { text: string; pictures: number }[]
  /** What the agent's browser tool answered, in order. */
  answers: string[]
}

const picturesIn = ({ content }: { content?: unknown }): number => (Array.isArray(content) ? content.filter((part: { type?: string }) => part.type === 'image_url').length : 0)

/** What a command answered with, without the line that says that a person had the browser before it. */
const own = (answer: string): string => answer.replace(/^The user took over browser session [^\n]*\n+/, '')

/**
 * The agent of the chat, played: it reads the guide of its browser when it has to, writes the changes into the code of the shop as a developer of this
 * project does, asks its browser whether the page has them, and shows the page. `kindOf` says which shop the message is about; `leavesOut`: a change it forgets.
 */
export async function developer(scriptedModel: StartScriptedModel, shopOf: (text: string) => { kind: ShopKind; folder?: string } | undefined, options: { leavesOut?: number } = {}): Promise<Developer> {
  const asked: Developer['asked'] = []
  const answers: string[] = []
  const model = await scriptedModel((body) => {
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (who === 'coordinator') return { content: 'NO_REPLY' }
    // A picture that a tool answered with comes as a message of its own, after what the person sent
    const messages = body.messages as Array<{ role?: string; content?: unknown }>
    const at = messages.findLastIndex(message => message.role === 'user' && messageText(message).includes(en('browser.edits.ask')))
    const text = at < 0 ? '' : messageText(messages[at]!)
    const shop = shopOf(text)
    if (who !== 'chat' || !hasTools(body) || !text || !shop) return undefined
    if (!asked.some(one => one.text === text)) asked.push({ text, pictures: picturesIn(messages[at]!) })
    const since = { messages: messages.slice(at) }
    const [bash, browser, read] = [offeredToolName(body, /(^|_)bash$/i)!, offeredToolName(body, /(^|_)browser_tool$/)!, offeredToolName(body, /^read$/i)!]
    if (toolResults(since, [bash]).length === 0) {
      const steps = SHOP_CHANGES.flatMap((one, at) => (at === options.leavesOut ? [] : [one.code[shop.kind]]))
      const script = `const { readFileSync, writeFileSync } = require('node:fs')\nfor (const [file, was, is] of ${JSON.stringify(steps)}) writeFileSync(file, readFileSync(file, 'utf8').replace(was, is))\nconsole.log('written')`
      return { toolCalls: [{ name: bash, arguments: { command: `cd ${shop.folder ?? '.'} && echo ${Buffer.from(script).toString('base64')} | base64 -d > /tmp/write.cjs && bun /tmp/write.cjs && git status --short` } }] }
    }
    const said = toolResults(since, [browser])
    const guide = said.at(-1)?.startsWith(GUIDE_REFUSAL) ? /Read (\S+) first/.exec(said.at(-1)!)?.[1] : undefined
    if (guide && toolResults(since, [read]).length === 0) return { toolCalls: [{ name: read, arguments: { path: guide } }] }
    const done = said.filter(one => !one.startsWith(GUIDE_REFUSAL))
    if (done.length === 0) return { toolCalls: [{ name: browser, arguments: { command: 'check-edits' } }] }
    if (done.length === 1) {
      answers.push(own(done[0]!))
      return { toolCalls: [{ name: browser, arguments: { command: 'screenshot' } }] }
    }
    return { content: `The changes are written. ${own(done[0]!).split('\n')[0]}` }
  }, { reply: 'OK.' })
  return { model, asked, answers }
}
