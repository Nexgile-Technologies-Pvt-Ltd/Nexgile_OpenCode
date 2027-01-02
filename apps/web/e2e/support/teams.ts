/** DOR-6: the made-up Microsoft Teams of the stack (`made-up-chats.ts`), as its people use it, and the pages of Microsoft on which a company makes its bot. */
import { readFileSync } from 'node:fs'
import { expect, type Locator, type Page } from '@playwright/test'
import { savedAt } from './downloads.ts'
import { type CardButton, shownIn, type TeamsMessage } from '../../../../infra/dev/fake-apps/card-words.ts'
import { DEV_ENTRA } from '../../../../infra/dev/fake-apps/microsoft/entra.ts'
import type { TestOrg } from './fixtures.ts'
import { inChats } from './made-up-chats.ts'

/** What stands on the page Configuration of the bot, and its client secret. */
export const BOT = { appId: DEV_ENTRA.bot.clientId, tenant: DEV_ENTRA.domain, secret: DEV_ENTRA.bot.clientSecret }

export interface ShownInTeams { id: string; root: string; from: string; text: string; buttons: CardButton[]; edited: boolean }
interface Conversation { id: string; name: string; scope: 'personal' | 'groupChat' | 'channel'; person?: string | null; messages: TeamsMessage[] }
interface TeamsState { teams: Array<{ name: string; installed: boolean; consents: string[] }>; conversations: Conversation[]; problems?: string[] }

const shown = (message: TeamsMessage): ShownInTeams => ({ id: message.id, root: message.root, from: message.from, edited: message.edited, ...shownIn(message) })

export const teams = {
  reset: () => inChats<unknown>('POST', '/reset', {}),
  /** Somebody does something: the commands of `GET /_dev`. */
  does: <T = { id: string }>(command: string, input: object) => inChats<T>('POST', `/teams/${command}`, input),
  state: () => inChats<TeamsState>('GET', '/state?service=teams'),
  /** What stands in a channel ("Shop/Bugs"), or in the chat of the bot with somebody (their key). */
  async messages(place: string): Promise<ShownInTeams[]> {
    const found = (await teams.state()).conversations.find((one) => one.name === place || (one.scope === 'personal' && one.person === place))
    return (found?.messages ?? []).filter((one) => !one.deleted && one.only === undefined).map(shown)
  },
  /** Waits until a message of the bot holds the words: below the message `root` of a channel, or in the chat with somebody. */
  async waitFor(place: string, root: string | null, words: string | RegExp, timeout = 120_000): Promise<ShownInTeams> {
    let found: ShownInTeams | undefined
    await expect
      .poll(async () => {
        const all = (await teams.messages(place)).filter((one) => one.from === 'bot' && (root === null || one.root === root))
        found = all.find(({ text }) => (typeof words === 'string' ? text.includes(words) : words.test(text)))
        return found ? 'it is there' : all.map(({ text }) => text)
      }, { timeout, message: `Teams shows ${String(words)}` })
      .toBe('it is there')
    return found!
  },
  async press(person: string, message: ShownInTeams, label: string, inputs: Record<string, string> = {}): Promise<void> {
    if (!message.buttons.some((one) => one.label === label)) throw new Error(`the card has no button "${label}": ${message.buttons.map((one) => one.label).join(', ')}`)
    await teams.does('press', { person, id: message.id, button: label, before: true, inputs: Object.fromEntries(Object.entries(inputs).map(([name, value]) => [`field:${name}`, value])) })
  },
}

/** Settings, Chat programs: the bot gets the address from the form, the form what stands on the pages of Microsoft, and Teams the file of the card. `first`: what is tried before the right secret. */
export async function connectTeams(page: Page, org: TestOrg, first?: (form: Locator) => Promise<void>): Promise<void> {
  await page.goto(`/o/${org.slug}/settings/chat-programs`)
  await page.locator('[data-chat-connect]').click()
  const form = page.getByRole('dialog')
  await form.locator('[data-choice="kind:teams"]').check()
  const address = /https?:\/\/\S+\/api\/v1\/webhooks\/chat\/[0-9a-f-]{36}/
  await expect(form.locator('[data-told="chat-endpoint"]')).toContainText(address)
  await teams.does('bot', { messaging_endpoint: address.exec(await form.locator('[data-told="chat-endpoint"]').innerText())![0] })
  await form.locator('[data-chat-field="appId"]').fill(BOT.appId)
  await form.locator('[data-chat-field="tenant"]').fill(BOT.tenant)
  await first?.(form)
  await form.locator('[data-chat-field="secret"]').fill(BOT.secret)
  await form.locator('[data-chat-connect-now]').click()
  await expect(form).toHaveCount(0)
  const card = page.locator('[data-chat-program="teams"]')
  await expect(card).toHaveAttribute('data-state', 'works')
  const coming = page.waitForEvent('download')
  await card.locator('[data-chat-app-file] [data-chat-file]').click()
  await teams.does('app_file', { base64: readFileSync(await savedAt(await coming)).toString('base64') })
}

/** Opens the link that the bot sent to somebody alone, and gives the number of the page to the bot: the account is theirs. */
export async function linkTeamsAccount(page: Page, person: string): Promise<void> {
  const offer = await teams.waitFor(person, null, /Connect|Open the link/)
  await page.goto(offer.buttons.find((one) => one.link)!.link!)
  await page.locator('[data-chat-claim]').click()
  const number = (await page.locator('main p.font-mono').innerText()).trim()
  await teams.does('say', { person, text: number })
  await expect(page.locator('[data-chat-linked]')).toBeVisible()
}
