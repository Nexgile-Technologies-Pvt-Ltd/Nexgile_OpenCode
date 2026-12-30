/**
 * A made-up agent that buys at the made-up portal of a supplier (fake-web/portal.ts): the "buyer" of the example packages/agent-spec/fixtures/v1/supplier-portal,
 * who works on a computer (docs/agents/computer.md). It reads every page of the price list, writes the list as a file and orders what the input asks
 * for. The tests of the Runtime and the scripted model of `bun run agents:dev` play it.
 */
import { PORTAL } from './fake-web/portal.ts'

type Value = string | number | boolean | null | Value[] | { [name: string]: Value }
type Input = { [name: string]: Value }

export const at = (path: string, host = PORTAL): string => `https://${host}${path}`
export const uses = (tool: string, input: Input = {}, why = 'It is the next thing to do.'): { tool: string; input: Input } => ({ tool, input: { ...input, why } })

/** What a model hears: what it was asked, and what its tools have answered since then. */
interface Talk { asked: string[]; answers: string[] }
/** What the model has read so far: the first page of the step, and the answers of its tools. */
export const pagesOf = ({ asked, answers }: Talk): string[] => [...asked, ...answers]
export function pricesIn(pages: readonly string[]): Array<{ article: string; price: string }> {
  const found = new Map<string, string>()
  for (const page of pages) for (const [, article, price] of page.matchAll(/^(?:No\. )?(NW-\d{4})\b[^€\n]*?(?:EUR |· )(\d+\.\d\d)/gm)) found.set(article!, price!)
  return [...found].map(([article, price]) => ({ article, price }))
}
export const listOf = (prices: ReturnType<typeof pricesIn>): Input => ({ name: 'prices', kind: 'csv', table: { columns: [{ heading: 'article', holds: 'text' }, { heading: 'price', holds: 'amount' }], rows: prices.map(({ article, price }) => [article, price]) } })
/** What the input of the step asks for. */
export function orderIn({ asked }: Pick<Talk, 'asked'>): { article: string; pieces: number } | null {
  const [, article, pieces] = /"article":\s*"([^"]+)",\s*"pieces":\s*(\d+)/.exec(asked.join('\n')) ?? []
  return article === undefined ? null : { article, pieces: Number(pieces) }
}

/** Reads all pages, writes the list, orders once and says the number. */
export function buyer(heard: Talk): string | { tool: string; input: Input } {
  const pages = pagesOf(heard)
  const last = pages.at(-1)!
  if (/^Title: Sign in$/m.test(last)) return uses('sign-in', {}, 'The prices are only for customers who are signed in.')
  if (/^Title: Your account$/m.test(last)) return uses('press', { on: 'To the prices' }, 'It is signed in now.')
  const next = /- (?:link|button) "(Next page|Show more)"/.exec(last)?.[1]
  const prices = pricesIn(pages)
  const order = orderIn(heard)
  if (next !== undefined) return uses('press', { on: next }, 'There are more prices on the next page.')
  if (!heard.answers.some((one) => one.includes('prices.csv') && !one.includes('Address:'))) return { tool: 'write-file', input: listOf(prices) }
  if (order !== null) {
    const isOrdered = /Your order has the number (A-\d+)/.exec(last)?.[1]
    if (isOrdered !== undefined) return JSON.stringify({ prices, order: isOrdered })
    if (heard.answers.some((one) => one.includes('A person said no'))) return JSON.stringify({ prices, note: 'It was not ordered.' })
    if (!last.includes('Address:')) return uses('open-page', { address: at(`/order?article=${order.article}`) }, 'Here an article is ordered.')
    if (last.includes(`- field "Amount": ${order.pieces}`)) return uses('press', { on: 'Order' }, `The form is filled in: ${order.pieces} pieces of ${order.article}.`)
    if (last.includes('- field "Amount"')) return uses('fill-in', { fields: [{ on: 'Amount', with: String(order.pieces) }] }, 'So many pieces are wanted.')
    // a page can come slowly
    if (heard.answers.slice(-3).some((one) => one.includes('field "Amount"') || !one.includes('/order?'))) return uses('look-again', {}, 'The form is not there yet.')
    return JSON.stringify({ prices, note: 'The page for orders is not there.' })
  }
  return JSON.stringify({ prices })
}
