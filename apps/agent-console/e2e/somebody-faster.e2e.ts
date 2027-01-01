/**
 * The question of a dialog stands open, and behind it the page asks again every half minute. By then somebody else may have changed the thing. What goes out
 * has to be about what the person had before them: then the Runtime refuses, the dialog says it, and only the press after that is about what holds now.
 *
 * Here the numbers of every answer that comes after the dialog opened are larger, as after a change of somebody else. With two real people it is played in
 * knowledge-bases.e2e.ts. `bun run test:e2e somebody-faster` with `NEXGILE_E2E_EVERY_BUTTON=1` tries all buttons of `support/buttons.ts` that stand in a dialog.
 */
import type { BrowserContext, Page } from '@playwright/test'
import type { Bench } from './support/bench.ts'
import { expect, test } from './support/bench.ts'
import { BUTTONS, isOf } from './support/buttons.ts'
import { settled } from './support/settled.ts'

/** What the routes want to be told of: the number of a change or of a version, and words that stand for one. */
const NUMBERS = new Set(['change', 'version', 'revision', 'latest', 'seen', 'areaVersion'])
const LATER = 700_000
/** As the routes say it: those of things that somebody reads say `changed`, those of settings `behind`. */
const faster = (route: string): string => (/^(knowledge_|person_requests|run_views|documents)/.test(route) ? 'changed' : 'behind')
const isLater = (sent: string): boolean => /\b70\d{4}\b|-later\b/.test(sent)

/** An answer as it is after somebody else has changed everything in it. */
function later(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((one) => later(one))
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, later(one, key === 'change' && name === 'number' ? 'change' : name)]))
  if (!NUMBERS.has(key)) return value
  return typeof value === 'number' ? value + LATER : key === 'seen' && typeof value === 'string' ? `${value}-later` : value
}

/** What the button sends, press by press, when somebody else was faster than the dialog. Null: it stands in no dialog. */
async function sentBy(name: string, bench: Bench, context: BrowserContext): Promise<{ page: Page; press(): Promise<string> } | null> {
  const { open, route: its } = BUTTONS[name]!
  await context.clock.install()
  const { page, button, file } = await open(bench, context)
  if (file || (await page.locator('dialog[open]').count()) === 0) return null
  const sent: string[] = []
  // whoever has just opened it gets what was on its way (`MOMENT_MS` in src/ui/use-saw.ts)
  await context.clock.fastForward(2_000)
  await page.route(/\/api\//, async (route) => {
    const request = route.request()
    if (isOf(its, request.method(), request.url())) {
      sent.push(`${new URL(request.url()).search} ${request.postData() ?? ''}`)
      return route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'Somebody else was faster.', reason: faster(its), requestId: 'r-1' } } })
    }
    if (request.method() !== 'GET') return route.fallback()
    // the page asks for what it has just heard of, and here only the numbers are made up
    const response = await route.fetch({ url: request.url().replace(/=70(\d{4})\b/g, (_all, number: string) => `=${Number(number)}`) })
    return (response.headers()['content-type'] ?? '').includes('json') ? route.fulfill({ response, json: later(await response.json()) }) : route.fulfill({ response })
  })
  const hears = page.waitForResponse((one) => one.request().method() === 'GET' && one.url().includes('/api/'), { timeout: 5_000 }).catch(() => null)
  await context.clock.fastForward(31_000)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await hears
  await settled(page)
  return {
    page,
    async press() {
      const before = sent.length
      await settled(page)
      await button().press('Enter')
      await expect.poll(() => sent.length, { message: `${name} sends something` }).toBe(before + 1)
      return sent.at(-1)!
    },
  }
}

/** What may send the newest, and what cannot be played like this. */
const FINE: Readonly<Record<string, string>> = {
  'the switch of an alert': 'the whole alert goes along with the switch, as it is now',
  'a workflow that is opened for programs beside its code': 'the whole choice goes along',
  'the rules for harmful content that are saved': 'the draft looks itself whether its own parts are still as they were',
  'the checks of the company that are saved': 'the same draft',
  'the check of the cloud that is saved': 'the same draft',
  'a knowledge base that is changed': 'the form says what others have changed, field by field',
  'more time for a request of a person': 'more time is more time for every version of the request',
  // with numbers that are only made up their pages are not there any more, and what they send has none
  'the tests of a package, once more': 'names no number',
  'a role to try a model': 'makes a role that is not there yet',
  'the rules of Studio come in': 'names no number',
  'who may read a document': 'names the roles that the person has seen',
}
/** Whoever has read one version may say yes to it, also when another one has come: that one goes on waiting, and the dialog says so. */
const STAYS = 'a version of a knowledge base that is approved'
const EVERY = process.env.NEXGILE_E2E_EVERY_BUTTON === '1'
/** One of each page that had sent the newest number once. */
const SOME = [
  'a part of the area that goes off',
  'the models of a role',
  'a provider that signs in in another way',
  'the key of a provider',
  'an MCP server that is taken away',
  'a service of which something is changed',
  'an agent of another platform of which something more may be used',
  'settings of a chat program',
  'a policy for programs that gets a next version',
  'an alert that asks something else',
  'conversations that are kept at a memory service too',
  'a memory that comes back from a service',
  'a view of the runs that is deleted',
  'documents that are taken out',
  'one document that is taken out on its page',
  'the title of a document',
  'a version of a knowledge base that is approved',
  'how a knowledge base searches',
  'one way for the age of documents to count in several knowledge bases',
  'an index of the company that is taken away',
  'a Neo4j of the company that is disconnected',
  'a secret of the area that is deleted',
  'something of a person that is deleted',
]

for (const name of EVERY ? Object.keys(BUTTONS).filter((one) => !BUTTONS[one]!.isOfStranger && FINE[one] === undefined) : SOME) {
  test(`what goes out is about what the person saw: ${name}`, async ({ bench, context }) => {
    const opened = await sentBy(name, bench, context)
    test.skip(opened === null, 'it stands in no dialog')
    const sent = await opened!.press()
    expect(isLater(sent), `the first press sends ${sent}`).toBe(false)
    if (EVERY) return
    // the dialog has said that somebody else was faster, so the next press is about what holds now
    await expect(opened!.page.getByRole('dialog').getByRole('alert').filter({ hasText: /\S/ }).first()).toBeVisible()
    const again = await opened!.press()
    expect(isLater(again), `the second press sends ${again}`).toBe(name !== STAYS)
  })
}
