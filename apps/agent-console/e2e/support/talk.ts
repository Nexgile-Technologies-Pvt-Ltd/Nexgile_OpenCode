/** A conversation with the help desk of `apps/agent-runtime/src/__tests__/talk-desk.ts`, open in a browser. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { type Bench, expect } from './bench.ts'

export interface TalkPage {
  page: Page
  /** Of the person. */
  id: string
  conversation: string
  /** What the Runtime says itself, not the page. */
  get(path: string): Promise<any>
  /** Puts it into the field and presses Enter. */
  write(text: string): Promise<void>
  /** The card with this title. */
  card(title?: string | RegExp): Locator
}

export const invoice = (): string => `INV-${crypto.randomUUID().slice(0, 8)}`

/** Somebody signs in, writes the first message, and the page of the conversation is there. `invoices`: those that the finance system has besides the others. */
export async function talking(bench: Bench, context: BrowserContext, text: string, { area = 'talk-one', name = 'Mia', roles = ['employee'], invoices = {}, email }: { area?: string; name?: string; roles?: string[]; invoices?: Record<string, string>; email?: string } = {}): Promise<TalkPage> {
  // the agent that is asked about tables has areas of its own (`figures-desk.ts` there)
  const isOfTables = area.startsWith('figures-')
  // the one that asks several sources for one question too (`lamps-desk.ts`)
  const isOfSources = area.startsWith('lamps-')
  // and the one that knows the customers in its contracts (`papers-desk.ts`)
  const isOfPapers = area.startsWith('papers-')
  // and so has the one whose every sentence rests on a source (`sources-desk.ts`)
  // the one that puts something beside the conversation has them too: what its model says, a test says itself (`sheets-desk.ts`)
  const isOfSheets = area.startsWith('sheet-')
  await (isOfSheets ? bench.tell('sheets', { area }) : isOfTables ? bench.tell('figures', { area }) : isOfSources ? bench.tell('lamps', { area }) : isOfPapers ? bench.tell('papers', { area }) : area.startsWith('cited-') ? bench.tell('citedAnswers', { area }) : bench.tell('helpDesk', { area, invoices }))
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const api = `${bench.address}/api/v1/areas/${area}`
  const begun = await context.request.post(`${api}/conversations`, { headers: { origin: new URL(bench.address).origin }, data: { ...(isOfTables ? { package: 'figures', agent: 'figures' } : isOfSources ? { package: 'lumina-lamps', agent: 'lamps' } : isOfPapers ? { package: 'customer-papers', agent: 'papers' } : isOfSheets ? { package: 'turnover', agent: 'turnover' } : { package: 'helpdesk', agent: 'refunds' }), text } })
  if (!begun.ok()) throw new Error(`conversations: ${begun.status()} ${await begun.text()}`)
  const { conversation } = await begun.json()
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/conversations/${conversation}`)
  return {
    page, id, conversation,
    async get(path) {
      const answer = await context.request.get(`${api}/${path}`)
      if (!answer.ok()) throw new Error(`${path}: ${answer.status()} ${await answer.text()}`)
      return answer.json()
    },
    async write(words) {
      const field = page.getByRole('textbox', { name: /^(Write to|An .* schreiben)/ })
      await field.fill(words)
      await field.press('Enter')
      await expect(field).toHaveValue('')
    },
    card: (title = /./) => page.getByRole('main').getByRole('region', { name: title }),
  }
}

/** They go on writing until the agent hears a summary in the place of the first messages. */
export async function summed(bench: Bench, context: BrowserContext, { get, conversation, page }: TalkPage, area = 'talk-one'): Promise<void> {
  for (let turn = 2; (await get(`conversations/${conversation}/messages`)).summary === null; turn += 1) {
    if (turn > 20) throw new Error('No summary after 20 messages')
    const sent = await context.request.post(`${bench.address}/api/v1/areas/${area}/conversations/${conversation}/messages`, { headers: { origin: new URL(bench.address).origin }, data: { text: `When do you open on day ${turn}?` } })
    if (!sent.ok()) throw new Error(`${sent.status()} ${await sent.text()}`)
    await expect.poll(async () => (await answerOf({ get, conversation }, turn)).state).toBe('answered')
  }
  await page.reload()
}

/** The answer to a message of the person, as the Runtime has it. */
export async function answerOf({ get, conversation }: Pick<TalkPage, 'get' | 'conversation'>, turn: number): Promise<any> {
  const { messages } = await get(`conversations/${conversation}/messages`)
  return messages.find((one: { role: string; turn: number }) => one.role === 'agent' && one.turn === turn)
}

/** A page takes no yes in the first moment after its button came (src/ui/too-soon.ts). */
export async function read(button: Locator): Promise<void> {
  await expect(button).toBeVisible()
  await button.page().waitForTimeout(800)
}
