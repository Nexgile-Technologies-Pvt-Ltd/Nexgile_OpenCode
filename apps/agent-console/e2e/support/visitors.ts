/** The real Runtime with the made-up shop and its website on another host (`apps/agent-runtime/src/__tests__/visitors-bench.ts`), and what a visitor does there. */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import { test as base, expect, type BrowserContext, type FrameLocator, type Locator, type Page } from '@playwright/test'

export class VisitorsBench {
  constructor(
    /** Of the Runtime, `http://127.0.0.1:…/agents`. */
    readonly address: string,
    /** The website of the shop, which may show the window. */
    readonly shop: string,
    /** One that nobody has allowed. */
    readonly other: string,
    private readonly control: string,
  ) {}

  async tell(deed: string, input: object = {}): Promise<any> {
    const response = await fetch(`${this.control}/${deed}`, { method: 'POST', body: JSON.stringify(input) })
    if (!response.ok) throw new Error(`${deed}: ${await response.text()}`)
    return response.json()
  }

  /** Opens the agent as at the beginning, with these changes. */
  async open(change: object = {}): Promise<void> {
    await this.tell('open', change)
  }
}

let networks = 0

export const test = base.extend<{ fresh: void; quiet: { allows: RegExp | null } }, { bench: VisitorsBench }>({
  bench: [
    async ({}, use) => {
      const child = spawn('bun', [resolve(import.meta.dirname, '../../../agent-runtime/src/__tests__/visitors-bench.ts')], { stdio: ['pipe', 'pipe', 'inherit'] })
      const over = new Promise<void>((done) => child.once('exit', () => done()))
      const first = await Promise.race([createInterface({ input: child.stdout })[Symbol.asyncIterator]().next(), over.then(() => null)])
      if (!first?.value) throw new Error('The Runtime for the tests did not start; its words are above')
      const { address, shop, other, control } = JSON.parse(first.value) as Record<'address' | 'shop' | 'other' | 'control', string>
      await use(new VisitorsBench(address, shop, other, control))
      child.stdin.end()
      await over
    },
    { scope: 'worker', timeout: 180_000 },
  ],
  /** Each test comes from a network of its own, so that no test uses up the limits of the next, and finds the agent as at the beginning. */
  fresh: [
    async ({ context, bench }, use) => {
      await fromNewNetwork(context)
      await bench.open()
      await use()
    },
    { auto: true },
  ],
  /** No page may write a mistake to the console, neither the website nor ours: a refused style or script would show only there. */
  quiet: [
    async ({ context }, use) => {
      const mistakes: string[] = []
      const quiet: { allows: RegExp | null } = { allows: null }
      const note = (text: string): void => {
        // WebKit knows one word less about the keyboard of a telephone than the others, and says so
        if (text === 'Viewport argument key "interactive-widget" not recognized and ignored.') return
        if (!/Failed to load resource|NetworkError|due to access control checks/.test(text) && !quiet.allows?.test(text)) mistakes.push(text)
      }
      context.on('weberror', (error) => note(String(error.error())))
      context.on('console', (message) => {
        if (message.type() === 'error') note(message.text())
      })
      await use(quiet)
      expect(mistakes).toEqual([])
    },
    { auto: true },
  ],
})
export { expect }

export const fromNewNetwork = (context: BrowserContext): Promise<void> => context.setExtraHTTPHeaders({ 'x-forwarded-for': `198.51.${process.pid % 250}.${++networks % 250}` })

/** The button on the website. */
export const opener = (page: Page, name = 'Help for the shop'): Locator => page.getByRole('button', { name })
/** The page of the talk inside the window. */
export const inWindow = (page: Page, name = 'Help for the shop'): FrameLocator => page.frameLocator(`iframe[title="${name}"]`)

/** A page or the frame of a window, for the same steps in both. */
export type Talk = Pick<Page, 'getByRole' | 'getByLabel' | 'getByText' | 'locator'>
/** What the agent has said, in its last answer. */
export const answer = (talk: Talk): Locator => talk.locator('.turns .answer').last()
export async function write(talk: Talk, text: string): Promise<void> {
  // the words of an answer can all be there a moment before it has ended, and until then Enter sends nothing
  await expect(talk.locator('.write button[type=submit]')).toBeVisible()
  const field = talk.locator('.write textarea')
  await field.fill(text)
  await field.press('Enter')
}
