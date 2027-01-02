/** An agent of a chat in the desktop app that asks the company map (USE-2, #2466), for a made-up cloud (`company-map-ask.e2e.ts`) and for the real platform (`apps/web/e2e/company-map-desktop.e2e.ts`). */
import { expect, type Locator, type Page } from '@playwright/test'
import { sendPrompt } from './chat'
import { lastMessageRole, lastUserText, type FakeResponder } from './fake-llm-server'

const TOOL = 'company_map_ask'
export const NO_MAP = 'There is no company map here.'

const toolNames = (body: unknown): string[] => ((body as { tools?: Array<{ function?: { name?: string } }> } | null)?.tools ?? []).map((tool) => tool.function?.name ?? '')
/** What the model was offered to ask the map with. */
export const mapToolsOf = (body: unknown): string[] => toolNames(body).filter((name) => name.endsWith(TOOL))

/** Asks the map what somebody says after "Map:", and puts the block of the answer into its message. `told`: what the tool said to it, in order. `organisation`: the one that it asks in, where the person has several. */
export const mapAgent = (told: string[] = [], organisation?: string): FakeResponder => (body) => {
  const [, question] = /Map: (.+)/.exec(lastUserText(body)) ?? []
  if (!question) return undefined
  // the name of the chat is a question of its own
  if (toolNames(body).length === 0) return { content: 'Numbers of December' }
  const [name] = mapToolsOf(body)
  if (lastMessageRole(body) !== 'tool') return name ? { toolCalls: [{ name, arguments: { question, ...(organisation !== undefined && { organisation }) } }] } : { content: NO_MAP }
  const { messages } = body as { messages: Array<{ content: unknown }> }
  const said = JSON.stringify(messages.at(-1)!.content)
  told.push(said)
  const block = /```data-answer\\+n(.+?)\\+n```/.exec(said)?.[1]?.replace(/\\+"/g, '"')
  return { content: block ? `It is on the card.\n\n\`\`\`data-answer\n${block}\n\`\`\`` : 'There is no card.' }
}

export const cards = (window: Page): Locator => window.locator('[data-asked]')
/** Asks in the open chat, and answers the card that comes with it. */
export async function askInChat(window: Page, question: string): Promise<Locator> {
  const before = await cards(window).count()
  await sendPrompt(window, `Map: ${question}`)
  await expect(cards(window)).toHaveCount(before + 1, { timeout: 60_000 })
  return cards(window).nth(before)
}
