/** Chats in the mode Data with a real model (WIS-5), without their screen: a question is sent, what the agent asks back is answered, and its card is read from the workspace. */
import type { Page } from '@playwright/test'
import type { AnswerCard } from '@nexgile/shared/databases/answer'
import { type CompanyQuestion, shopCompany } from '../../../../infra/dev/fake-warehouses/shop-company.ts'
import { bodyOf, change, companyIn, connect, type Shop } from './databases.ts'
import { inContainer } from './door.ts'
import type { RealModel, TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'

const EACH_MS = 300_000
interface Said { text: string; asks: { id: string; question: string } | null; isOver: boolean }
export interface DataAnswerSaid {
  chat: string
  /** All that the agent wrote, without the blocks of its cards. */
  said: string
  /** The last one. */
  card: AnswerCard | null
  /** What it asked back, with the answers to choose from. The last one has no answer when there are more than were expected. */
  asked: string[]
  ms: number
}

/** The company in the place of the shop, connected, with the notes that its people wrote. */
export async function openCompanyFor(page: Page, org: TestOrg, shop: Shop, { notes = true }: { notes?: boolean } = {}): Promise<{ connectionId: string; company: ReturnType<typeof shopCompany> }> {
  await companyIn(shop)
  const company = shopCompany()
  const { id: connectionId } = await connect(page.request, org, bodyOf(shop, { name: 'company', about: 'Everything about our shop: customers, orders, stock, deliveries, money and support.' }))
  await change(page.request, org, connectionId, { seen: { schemas: [...company.schemas], tables: [] } })
  const client = platformClient(page.request)
  if (notes) for (const { about, note } of company.notes) {
    const [schema, table] = 'table' in about ? about.table.split('.') : []
    await client.call('data.addNote', { params: { orgId: org.id, connectionId }, body: { about: 'term' in about ? { term: about.term } : { schema: schema!, table: table! }, note } })
  }
  return { connectionId, company }
}

export function dataChats(page: Page, workspaceId: string) {
  const start = (question: string): Promise<string> => page.evaluate(async (text) => {
    const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string>; createSession(ws: string, options: object): Promise<{ id: string }> } }).electronAPI
    return (await api.createSession(await api.getWindowWorkspace(), { name: text.slice(0, 60), modeSlug: 'data-questions', workingDirectory: 'none' })).id
  }, question)
  const send = (chat: string, text: string) => page.evaluate(([id, words]) => (globalThis as unknown as { electronAPI: { sendMessage(id: string, text: string): Promise<void> } }).electronAPI.sendMessage(id!, words!), [chat, text])
  /** What was said since the last message of the person. */
  const read = (chat: string): Promise<Said> => page.evaluate(async (id) => {
    interface Message { role: string; content: string; isIntermediate?: boolean }
    interface Session { messages: Message[]; isProcessing: boolean; pendingUserQuestions?: Array<{ requestId: string; question?: string; suggestions?: Array<{ answer: string }>; questions?: Array<{ question: string; options: Array<{ label: string }> }> }> }
    const api = (globalThis as unknown as { electronAPI: { getSessionMessages(id: string): Promise<Session | null> } }).electronAPI
    const { messages = [], isProcessing = false, pendingUserQuestions: [asks] = [] } = (await api.getSessionMessages(id)) ?? {}
    const since = messages.slice(messages.findLastIndex(({ role }) => role === 'user') + 1)
    // one question with answers to choose from, or several
    const said = [asks?.question, ...(asks?.suggestions?.map(({ answer }) => answer) ?? []), ...(asks?.questions?.flatMap(({ question, options }) => [question, ...options.map(({ label }) => label)]) ?? [])].filter(Boolean).join(' / ')
    return {
      text: since.filter(({ role, isIntermediate }) => role === 'assistant' && !isIntermediate).map(({ content }) => content).join('\n\n'),
      asks: asks ? { id: asks.requestId, question: said } : null, isOver: !isProcessing && since.length > 0,
    }
  }, chat)
  const goOn = (chat: string, request: string, words: string) => page.evaluate(([id, requestId, text]) => (globalThis as unknown as { electronAPI: { respondToUserQuestion(id: string, request: string, answer: object): Promise<boolean> } }).electronAPI
    .respondToUserQuestion(id!, requestId!, { action: 'answer', text }), [chat, request, words])
  const stop = (chat: string) => page.evaluate((id) => (globalThis as unknown as { electronAPI: { cancelProcessing(id: string): Promise<void> } }).electronAPI.cancelProcessing(id), chat)

  /** `answers`: what the agent hears when it asks back, one after the other. When there is none left, the chat is stopped. */
  async function ask(question: string, answers: readonly string[] = [], chat?: string): Promise<DataAnswerSaid> {
    const since = Date.now()
    const id = chat ?? await start(question)
    await send(id, question)
    const asked: string[] = []
    let said: Said
    do {
      await new Promise((go) => setTimeout(go, 2_000))
      said = await read(id)
      if (said.asks === null) continue
      asked.push(said.asks.question)
      if (asked.length > answers.length) break
      await goOn(id, said.asks.id, answers[asked.length - 1]!)
    } while (!said.isOver && Date.now() - since < EACH_MS)
    if (!said.isOver) await stop(id)
    const src = [...said.text.matchAll(/```data-answer\s*\n([^\n]+)\n```/g)].at(-1)?.[1]
    const card = src === undefined ? null : JSON.parse(inContainer(workspaceId, `cat '${(JSON.parse(src) as { src: string }).src}'`)) as AnswerCard
    return { chat: id, said: said.text.replace(/```data-answer[^`]*```/g, '').trim(), card, asked, ms: Date.now() - since }
  }
  return { ask }
}

/** The number of a card, also when it has all of them and the right one is named: "which carrier, and how much". */
export function numberFor({ right }: CompanyQuestion, card: AnswerCard | null): string | null {
  if (card === null || card.kind !== 'rows' || right?.name === undefined) return card?.value ?? null
  const at = card.points?.labels.findIndex((label) => label.toLowerCase() === right.name!.toLowerCase()) ?? -1
  return at < 0 ? null : (card.points!.series[0]?.values[at] ?? null)
}

/** For the closing comment of a run: how much the model was used. */
export function usedBy({ upstreamModel, proxy: { responses } }: RealModel): string {
  const used = { input: 0, cached: 0, output: 0 }
  for (const { usage } of responses) for (const part of ['input', 'cached', 'output'] as const) used[part] += usage?.[part] ?? 0
  return `${upstreamModel}, ${responses.length} calls, ${used.input} tokens in (${used.cached} from the cache), ${used.output} out`
}
