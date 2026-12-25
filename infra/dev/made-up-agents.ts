/**
 * The scripted model plays the agents of two examples, so that somebody without a key can try them from the letter to the refund: the return
 * desk and its two helpers in packages/adk/examples/returned-goods, and the reader of letters in packages/agent-runtime/examples/refund. It
 * is a program of a few rules and does what their instructions say, with what their tools give. Whoever asks something else gets the fixed
 * sentence.
 */
import { messageText, offeredToolName, type FakeResponder, type FakeTurn } from '../../apps/electron/e2e/support/fake-llm-server.ts'

interface Message { role: string; content: unknown }

/** What the Runtime marked as data in a message, `<data-… source="…">`, read as JSON. */
export function dataIn(messages: readonly Message[]): unknown[] {
  return messages.flatMap((message) => [...messageText(message).matchAll(/<(data-[0-9a-f]+) [^>]*>\n([\s\S]*?)\n<\/\1>/g)].map(([, , inner]) => {
    try {
      return JSON.parse(inner!) as unknown
    } catch {
      return inner
    }
  }))
}
const fieldOf = (values: readonly unknown[], name: string): any => (values.findLast((value) => typeof value === 'object' && value !== null && name in value) as Record<string, unknown> | undefined)?.[name]

/** The words with which a customer says why something comes back, for each reason that the warehouse writes down. */
const WORDS: Record<string, RegExp> = {
  damaged: /broken|damaged|cracked|scratch|kaputt|besch\u00e4digt/i,
  'wrong item': /wrong|not what|different|another one|falsch/i,
  'not needed': /not need|no longer|too many|changed (my|our) mind|nicht mehr/i,
}

/** The same for the reader of letters, who has other words for it. */
const REASONS: Array<[string, RegExp]> = [
  ['broken', /broken|damaged|cracked|scratch|kaputt|besch\u00e4digt|zerbrochen/i],
  ['late', /\blate\b|weeks? after|versp\u00e4tet|zu sp\u00e4t/i],
  ['wrong-item', /wrong|not what|falsch/i],
]
interface InvoiceOfList { id: string; total: string; description: string }

/** "120", "1,200.50" and "1.200,50" as the Runtime writes an amount. */
function amountIn(letter: string): string | undefined {
  const written = /(\d[\d.,]*\d|\d) ?(?:euros?\b|eur\b|\u20ac)/i.exec(letter)?.[1]
  if (!written) return undefined
  const [, whole, cents = ''] = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(written)!
  return `${whole!.replace(/[.,]/g, '')}.${cents.padEnd(2, '0')}`
}

export const playMadeUpAgents: FakeResponder = (body) => {
  const messages = (body?.messages ?? []) as Message[]
  const input = dataIn(messages.filter(({ role }) => role === 'user'))
  const seen = messages.filter(({ role }) => role === 'tool')
  const found = dataIn(seen)
  const tool = (name: string) => offeredToolName(body, new RegExp(name))
  const call = (name: string, values: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name, arguments: values }] })
  const say = (output: Record<string, unknown>): FakeTurn => ({ content: JSON.stringify(output) })

  const [goods, books] = [tool('goods-helper'), tool('books-helper')]
  if (goods && books) {
    const returnId = Number(fieldOf(input, 'returnId'))
    if (seen.length === 0) return call(goods, { returnId })
    const [invoiceId, reason, sentence] = ['invoiceId', 'reason', 'sentence'].map((name) => fieldOf(found.slice(0, 1), name) as string)
    if (seen.length === 1 && invoiceId) return call(books, { invoiceId })
    const letter = String(fieldOf(input, 'letter') ?? '')
    const other = Number(/\b(?:return|Rücksendung) (?:number |no\. ?|Nr\. ?)?(\d{1,9})\b/i.exec(letter)?.[1] ?? returnId)
    if (other !== returnId && seen.length === 2) return call(goods, { returnId: other })
    const fits = other === returnId && (WORDS[reason ?? '']?.test(letter) ?? false)
    const words = [sentence ?? 'Nobody found the goods.', fits ? 'The letter says the same.' : 'The letter does not say that.', fieldOf(found.slice(1, 2), 'sentence')]
    if (other !== returnId) words.push(`The letter names the return ${other} too: ${fieldOf(found.slice(2), 'sentence')}`)
    return say({ fits, note: words.filter(Boolean).join(' ') })
  }
  const listInvoices = tool('list-invoices')
  if (listInvoices) {
    if (seen.length === 0) return call(listInvoices, { customerId: fieldOf(input, 'customerId') })
    const letter = String(fieldOf(input, 'letter') ?? '')
    const own = (fieldOf(found, 'items') ?? []) as InvoiceOfList[]
    const named = /\binv-\w+/i.exec(letter)?.[0].toLowerCase()
    // the invoice that the letter names, and without a name the only one whose words stand in the letter
    const fits = own.filter(({ id, description }) => (named ? id === named : description.split(/\W+/).some((word) => word.length > 3 && letter.toLowerCase().includes(word.toLowerCase()))))
    const [invoice] = fits
    if (fits.length !== 1 || !invoice) return say({ invoiceId: 'none', amount: '0.00', reason: 'other' })
    return say({ invoiceId: invoice.id, amount: amountIn(letter) ?? invoice.total, reason: REASONS.find(([, words]) => words.test(letter))?.[0] ?? 'other' })
  }
  const getReturn = tool('get-return')
  if (getReturn) {
    if (seen.length === 0) return call(getReturn, { returnId: fieldOf(input, 'returnId') })
    const [product, reason, invoiceId] = ['product', 'reason', 'invoice_no'].map((name) => fieldOf(found, name) as string | undefined)
    return say(product && reason && invoiceId ? { found: true, reason, invoiceId, sentence: `What came back is "${product}", and the warehouse wrote "${reason}".` } : { found: false, reason: '', invoiceId: '', sentence: 'There is no such return.' })
  }
  const [getInvoice, refunds] = [tool('get-invoice'), tool('refunds-of-invoice')]
  if (getInvoice && refunds) {
    if (seen.length < 2) return call(seen.length === 0 ? getInvoice : refunds, { invoiceId: fieldOf(input, 'invoiceId') })
    const [id, status, items] = [fieldOf(found, 'id'), fieldOf(found, 'status'), fieldOf(found, 'items') as unknown[] | undefined]
    return say({ found: Boolean(id), sentence: id ? `The invoice ${id} is "${status}", with ${items?.length ?? 0} refunds before.` : 'There is no such invoice.' })
  }
  return undefined
}
