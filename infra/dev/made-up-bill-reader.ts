/**
 * The scripted model plays the agent of packages/agent-spec/fixtures/v1/bills, who reads the bills of suppliers: "INV-0001, ordered 2 March 2026, delivered 5 March 2026. Lamp 120.00, bulb 4.50.
 * Total 124.50 euros." It writes down what stands there and works out nothing, so a bill whose lines do not make its total goes on as it is, and the program that judges finds it.
 */
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const AMOUNT = '-?\\d+(?:\\.\\d{1,2})?'

function dayIn(bill: string, what: string): string | undefined {
  const [, day, name, year] = new RegExp(`${what} (\\d{1,2}) ([a-z]+) (\\d{4})`, 'i').exec(bill) ?? []
  const month = MONTHS.indexOf(name?.toLowerCase() ?? '') + 1
  return month === 0 ? undefined : `${year}-${String(month).padStart(2, '0')}-${day!.padStart(2, '0')}`
}

export function readBill(bill: string): { number: string; ordered?: string; delivered?: string; lines: Array<{ text: string; amount: string }>; total: string } {
  const [ordered, delivered] = [dayIn(bill, 'ordered'), dayIn(bill, 'delivered')]
  const total = new RegExp(`\\btotal:? (${AMOUNT})`, 'i').exec(bill)
  const listed = bill.slice(0, total?.index ?? bill.length).split(/(?<=\d{4})\. /).at(-1)!
  const lines = [...listed.matchAll(new RegExp(`([\\p{L}][\\p{L} -]*?) (${AMOUNT})(?=[,.\\s]|$)`, 'gu'))].map(([, text, amount]) => ({ text: text!.trim(), amount: cents(amount!) }))
  return { number: /\b[A-Z]{2,5}-\d+\b/.exec(bill)?.[0] ?? '', ...(ordered && { ordered }), ...(delivered && { delivered }), lines, total: cents(total?.[1] ?? '0') }
}
const cents = (amount: string): string => {
  const [whole, part = ''] = amount.split('.')
  return `${whole}.${part.padEnd(2, '0')}`
}
