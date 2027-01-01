/**
 * The scripted model plays the two agents of packages/agent-spec/fixtures/v1/product-pages (docs/agents/written-files.md): whoever writes about a product for its page,
 * and the bookkeeper, who writes the sales of a month as a file for the books. It knows nothing by itself: every word and every number comes from the input.
 */
import type { FakeTurn } from '../../apps/electron/e2e/support/fake-llm-server.ts'

/** Two short paragraphs about a product, from what is known about it. */
export function playShopWriter({ name, facts }: { name: string; facts: string }): { story: string } {
  const known = facts.trim().replace(/[.!?\s]+$/, '')
  return { story: known === '' ? `This is ${name}.` : `This is ${name}: ${known.charAt(0).toLowerCase()}${known.slice(1)}.\n\nPut it on, and see for yourself.` }
}

/** "S-0815 3 pieces 269.70 EUR": the article, how many, and what they brought in, with a point or a comma. */
const SALE = /^\s*(?<sku>\S{1,40})\s+(?<pieces>\d{1,9})\s+(?:pieces?|Stück)\s+(?<total>\d{1,18}(?:[.,]\d{1,2})?)(?:\s+(?:EUR|€))?\s*$/i
const centsOf = (total: string): bigint => {
  const [whole = '0', part = ''] = total.replace(',', '.').split('.')
  return BigInt(whole) * 100n + BigInt(part.padEnd(2, '0'))
}
const amountOf = (cents: bigint, point: string): string => `${cents / 100n}${point}${String(cents % 100n).padStart(2, '0')}`

/**
 * One entry for each article. Somebody who types with a comma gets it back that way at first, as a model may do it: the tool then says which place
 * does not fit, and the second time the numbers are as the books want them. What cannot be read is named and left out.
 */
export function playBookkeeper(sales: string, answers: readonly string[], write: string): FakeTurn {
  const lines = sales.split('\n').filter((line) => line.trim() !== '')
  const sold = new Map<string, { pieces: number; cents: bigint }>()
  const open: string[] = []
  for (const line of lines) {
    const { sku, pieces, total } = SALE.exec(line)?.groups ?? {}
    if (sku === undefined || total === undefined) {
      open.push(`This line cannot be read: ${line.trim().slice(0, 200)}`)
      continue
    }
    const before = sold.get(sku) ?? { pieces: 0, cents: 0n }
    sold.set(sku, { pieces: before.pieces + Number(pieces), cents: before.cents + centsOf(total) })
  }
  const point = answers.length === 0 && /\d,\d/.test(sales) ? ',' : '.'
  // the file has its number once it is written
  if (/\bfile-[0-9a-f-]{36}\b/.test(answers.at(-1) ?? '') || answers.length > 2) return { content: JSON.stringify({ open: open.slice(0, 100) }) }
  const articles = [...sold].map(([sku, { pieces, cents }]) => ({ sku, pieces, total: amountOf(cents, point), currency: 'EUR' }))
  return { toolCalls: [{ name: write, arguments: { articles } }] }
}
