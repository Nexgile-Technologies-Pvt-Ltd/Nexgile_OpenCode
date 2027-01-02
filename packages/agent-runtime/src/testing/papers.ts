/**
 * Papers of a made-up company whose customers lie in its CRM (USE-11, #2475): 300 customers, their invoices, 100 contracts and notes as people write them, with what each of them is about, and 20
 * questions that need a paper and a record. The same every time. Nobody and nothing in here is real.
 */
import type { JsonObject } from '../contracts/index.ts'

export interface PaperCustomer { account_no: string; account_name: string; street: string; town: string; country: string; credit_limit: string }
export interface PaperInvoice { invoice_no: number; customer_no: number; country: string; net_amount: string; state: 'open' | 'paid' | 'cancelled'; due: string }
export interface Paper {
  key: string
  title: string
  text: string
  /** How somebody has written it: what a mistake is counted by. */
  how: 'number and name' | 'name and address' | 'number' | 'short name' | 'another language' | 'scan' | 'last line' | 'three customers' | 'two with one name' | 'nobody'
  /** The numbers of the customers that it is about. */
  about: string[]
  /** Nobody can know which of these it is, so it has to be asked. */
  asks?: string[]
  days: number
}
export interface PaperQuestion {
  id: string
  question: string
  /** What somebody searches in the papers, and for whom. */
  search: { question: string; customer?: string }
  /** The question to the tables, with the number out of the first answer in place of `$no`. Left out: see `first`. */
  query: string
  /** The tables are asked first, and the number in the first cell of their answer is searched for. */
  first?: true
  /** The answer has to have all of these, each in one of its ways. */
  facts: string[][]
  paper: string
}
export interface Papers { customers: PaperCustomer[]; invoices: PaperInvoice[]; papers: Paper[]; questions: PaperQuestion[] }

export const PAPERS_TODAY = '2027-06-01'
const FIRST = ['Nordwerk', 'Alderhain', 'Birkenfels', 'Falkenried', 'Silberau', 'Ostwind', 'Kieferthal', 'Lerchenau', 'Moorhaus', 'Tannfeld', 'Wiesenbek', 'Steinmark', 'Hohenlinde', 'Seerosen', 'Grauberg', 'Elsterbach', 'Dornheim', 'Fuchsbau', 'Gutwasser', 'Habichtswald', 'Immenhof', 'Jagersruh', 'Kranichsee', 'Luchsgrund', 'Mohnfeld'] as const
const SECOND = ['Handels', 'Technik', 'Logistik', 'Optik', 'Papier', 'Werkzeug', 'Holzbau', 'Gartenbau', 'Kessel', 'Druck', 'Textil', 'Lampen'] as const
const FORMS = ['GmbH', 'AG', 'KG', 'GmbH & Co. KG', 'e.K.'] as const
const TOWNS = [['20095', 'Hamburg', 'DE'], ['80331', 'München', 'DE'], ['50667', 'Köln', 'DE'], ['70173', 'Stuttgart', 'DE'], ['4020', 'Linz', 'AT'], ['5020', 'Salzburg', 'AT'], ['8001', 'Zürich', 'CH'], ['28195', 'Bremen', 'DE']] as const
const STREETS = ['Hafenstraße', 'Lindenweg', 'Am Markt', 'Ringstraße', 'Mühlgasse', 'Kirchplatz', 'Ulmenallee'] as const

const pick = <T>(all: readonly T[], at: number): T => all[at % all.length]!
const numberOf = (at: number): number => 4_001 + at * 7
const accountOf = (at: number): string => `C-${String(numberOf(at)).padStart(6, '0')}`
const euros = (cents: number): string => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`
const DAY = 86_400_000
const dayAfter = (days: number): string => new Date(Date.parse(`${PAPERS_TODAY}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

function customersOf(): PaperCustomer[] {
  return Array.from({ length: 300 }, (_, at): PaperCustomer => {
    const [code, town, country] = pick(TOWNS, at * 3 + Math.floor(at / 8))
    return {
      account_no: accountOf(at),
      // the last ones have the names of the first ones, in other towns
      account_name: at < 290 ? `${pick(FIRST, at)} ${pick(SECOND, Math.floor(at / 25) + (at % 25))} ${pick(FORMS, at * 3 + Math.floor(at / 25))}` : '',
      street: `${pick(STREETS, at)} ${1 + (at % 90)}`, town: `${code} ${town}`, country, credit_limit: euros(1_000_000 + at * 25_000),
    }
  }).map((one, at, all) => (at < 290 ? one : { ...one, account_name: all[at - 290]!.account_name, town: one.town === all[at - 290]!.town ? '01067 Dresden' : one.town }))
}

function invoicesOf(customers: readonly PaperCustomer[]): PaperInvoice[] {
  return customers.flatMap(({ country }, at) => [0, 1, 2].map((one): PaperInvoice => ({
    invoice_no: 700_001 + at * 3 + one, customer_no: numberOf(at), country, net_amount: euros(12_345 + at * 731 + one * 9_900), state: one === 0 ? 'open' : one === 1 ? 'paid' : pick(['open', 'cancelled'] as const, at),
    due: dayAfter(one * 9 - 20 + (at % 30)),
  })))
}

const shortOf = (name: string): string => name.replace(/ (?:GmbH & Co\. KG|GmbH|AG|KG|e\.K\.)$/u, '')

/** `at`: a customer with a name of their own begins at 10, because the first ten have twins. */
function papersOf(customers: readonly PaperCustomer[]): Paper[] {
  const papers: Paper[] = []
  let next = 10
  const add = (how: Paper['how'], count: number, write: (one: PaperCustomer, days: number, at: number) => { title: string; text: string; about?: string[]; asks?: string[] }, from?: (at: number) => number): void => {
    for (let at = 0; at < count; at++) {
      const one = customers[from ? from(at) : next++]!
      const days = 10 + ((papers.length * 7) % 51)
      const { title, text, about = [one.account_no], asks } = write(one, days, at)
      papers.push({ key: `paper-${String(papers.length + 1).padStart(3, '0')}.md`, title, text, how, about, ...(asks && { asks }), days })
    }
  }
  const terms = (days: number, at: number): string =>
    `# Delivery\n\nWe deliver to hall ${at + 1} within ${3 + (at % 9)} working days. Whoever is late pays ${1 + (at % 5)} percent of the price for each week.\n\n# Payment\n\nEach invoice is due ${days} days after its date. Two percent are taken off when it is paid within 7 days.\n\n# Notice\n\nThis contract ends with a notice of ${1 + (at % 6)} months.`
  const noOf = ({ account_no }: PaperCustomer): string => String(Number(account_no.slice(2)))
  add('number and name', 25, (one, days, at) => ({
    title: `Frame contract ${2024 + (at % 3)}-${101 + at}`,
    text: `# Parties\n\nThis contract is made between us and ${one.account_name}, ${one.street}, ${one.town} (${pick(['customer no. ', 'Customer number: ', 'our customer '], at)}${at % 2 ? one.account_no : noOf(one)}).\n\n${terms(days, at)}`,
  }))
  add('name and address', 15, (one, days, at) => ({
    title: `Delivery contract ${201 + at}`, text: `# Parties\n\n${one.account_name}\n${one.street}\n${one.town}\n\nagrees with us as follows.\n\n${terms(days, at + 25)}`,
  }))
  add('number', 10, (one, days, at) => ({ title: `Terms of order, sheet ${301 + at}`, text: `Customer number: ${at % 2 ? noOf(one) : one.account_no}\nSheet ${at + 1} of 10, version 2\n\n${terms(days, at + 40)}` }))
  add('short name', 10, (one, days, at) => ({
    title: `Note of a call, ${1 + at} March`, text: `${shortOf(one.account_name)} called in the morning. They want to pay after ${days} days from now on, and hall ${at + 51} is closed in August.\n\nI have said that we call back.`,
  }))
  add('another language', 19, (one, days, at) => {
    if (at < 8) return { title: `Rahmenvertrag ${401 + at}`, text: `Zwischen uns und der Firma ${one.account_name}, ${one.street}, ${one.town}, Kundennummer ${noOf(one).padStart(8, '0')}, wird vereinbart:\n\nJede Rechnung ist ${days} Tage nach ihrem Datum fällig. Die Kündigungsfrist beträgt ${1 + (at % 6)} Monate.` }
    if (at < 14) return { title: `Contrat-cadre ${401 + at}`, text: `Entre nous et ${one.account_name}, ${one.town}, numéro de client : ${noOf(one)}.\n\nChaque facture est payable ${days} jours après sa date.` }
    return { title: `Umowa ramowa ${401 + at}`, text: `Strony: my oraz ${one.account_name}, ${one.street}, ${one.town}. Numer klienta: ${one.account_no}.\n\nKażda faktura jest płatna w ciągu ${days} dni od daty wystawienia.` }
  })
  add('scan', 5, (one, days, at) => ({
    title: `Scan ${501 + at}`,
    text: `FRAME C0NTRACT\n${one.account_name.toUpperCase()}\n${one.street}, ${one.town}\nCustomer no. ${noOf(one).replace('0', 'O').replace('1', 'l')}\n\nEach invoice is due ${days} days after its date. Hall ${at + 61}.`,
  }))
  add('last line', 4, (one, days, at) => ({ title: `Minutes ${601 + at}`, text: `Both sides agree that an invoice is due after ${days} days. The goods go to hall ${at + 71}.\n\nNobody has asked for anything else.\n\n---\nPage 1 of 1 - ${one.account_name} - ${noOf(one)}` }))
  add('three customers', 3, (one, days, at) => {
    const [, second, third] = [one, customers[200 + at * 2]!, customers[201 + at * 2]!]
    return {
      title: `Minutes of the round table ${701 + at}`, about: [one.account_no, second!.account_no, third!.account_no],
      text: `There were people of ${one.account_name}, of ${second!.account_name} (customer no. ${noOf(second!)}), and of ${third!.account_name}.\n\nAll of them pay after ${days} days, and they share hall ${at + 81}.`,
    }
  })
  // the same name in two towns: with the town somebody can know which one it is, and without it nobody can
  add('two with one name', 4, (one, days, at) => ({ title: `Agreement ${801 + at}`, text: `${one.account_name}\n${one.street}\n${one.town}\n\nEach invoice is due ${days} days after its date. Hall ${at + 91}.` }), (at) => (at % 2 ? 290 + at : at))
  add('two with one name', 2, (one, days, at) => ({
    title: `Agreement ${811 + at}`, about: [], asks: [one.account_no, customers[290 + 4 + at]!.account_no], text: `We agree with ${one.account_name} that an invoice is due after ${days} days. Hall ${at + 95}.`,
  }), (at) => 4 + at)
  add('nobody', 3, (_, days, at) => ({
    title: pick(['General terms', 'How we write a contract', 'Rules for the gate'], at), about: [],
    text: pick([`Where no contract says something else, an invoice is due ${days} days after its date. Customers with open invoices get no goods.`, 'Write the customer number on the first page. A contract without a number is sent back to sales.', 'Trucks wait at gate 4711. The customer service opens at 8.'], at),
  }))
  return papers
}

/** What the answers have to say comes out of the rows and papers themselves. */
function questionsOf(customers: readonly PaperCustomer[], invoices: readonly PaperInvoice[], papers: readonly Paper[]): PaperQuestion[] {
  const byNo = new Map(customers.map((one) => [one.account_no, one]))
  const openOf = (one: PaperCustomer): PaperInvoice => invoices.find(({ customer_no, state }) => customer_no === Number(one.account_no.slice(2)) && state === 'open')!
  const amount = (text: string): string[] => {
    const [whole, rest] = text.split('.') as [string, string]
    const grouped = (by: string): string => whole.replace(/\B(?=(?:\d{3})+$)/gu, by)
    return [text, `${whole},${rest}`, `${grouped(',')}.${rest}`, `${grouped('.')},${rest}`, `${grouped(' ')}.${rest}`, `${grouped(' ')},${rest}`, ...(rest === '00' ? [whole, grouped(','), grouped('.'), grouped(' ')] : [])]
  }
  const of = (how: Paper['how'], at: number): { paper: Paper; one: PaperCustomer } => {
    const paper = papers.filter((candidate) => candidate.how === how)[at]!
    return { paper, one: byNo.get(paper.about[0]!)! }
  }
  const LIMIT = 'select credit_limit, account_no from account where account_no = \'$no\''
  const OPEN = 'select i.invoice_no, i.net_amount from invoice i join account a on a.account_no = i.customer_no where a.account_no = \'$no\' and i.state = \'open\' order by i.invoice_no'
  const questions: Array<Omit<PaperQuestion, 'id'>> = []
  // from a name to both
  for (const [how, at] of [['number and name', 0], ['number and name', 7], ['name and address', 2], ['name and address', 9], ['another language', 1], ['another language', 9], ['another language', 15], ['scan', 1]] as const) {
    const { paper, one } = of(how, at)
    questions.push({
      question: `How many days does ${shortOf(one.account_name)} have to pay an invoice, and what is their credit limit?`, search: { question: 'invoice due days payment', customer: shortOf(one.account_name) }, query: LIMIT,
      facts: [[String(paper.days)], amount(one.credit_limit)], paper: paper.title,
    })
  }
  // from a number to both
  for (const [how, at] of [['number', 1], ['number', 4], ['last line', 0], ['number and name', 12]] as const) {
    const { paper, one } = of(how, at)
    const no = String(Number(one.account_no.slice(2)))
    questions.push({
      question: `Customer ${no}: after how many days is an invoice due, and which invoice numbers are open now?`, search: { question: 'invoice due days', customer: no }, query: OPEN,
      facts: [[String(paper.days)], [String(openOf(one).invoice_no)]], paper: paper.title,
    })
  }
  // from a paper to its customer
  for (const [hall, how, at] of [[56, 'short name', 5], [63, 'scan', 2], [73, 'last line', 2], [91, 'two with one name', 0]] as const) {
    const { paper, one } = of(how, at)
    questions.push({
      question: `Which customer has the papers that speak of hall ${hall}, and what is the credit limit of this customer?`, search: { question: `hall ${hall}` }, query: LIMIT,
      facts: [[one.account_no, String(Number(one.account_no.slice(2)))], amount(one.credit_limit)], paper: paper.title,
    })
  }
  // from a record to the papers
  for (const [how, at] of [['number and name', 3], ['name and address', 5], ['number and name', 20], ['another language', 4]] as const) {
    const { paper, one } = of(how, at)
    const { invoice_no } = openOf(one)
    questions.push({
      question: `Who got the invoice ${invoice_no}, and after how many days does their contract say that an invoice is due?`, search: { question: 'invoice due days contract' }, first: true,
      query: `select a.account_no, a.account_name from invoice i join account a on a.account_no = i.customer_no where i.invoice_no = ${invoice_no}`,
      facts: [[one.account_no, shortOf(one.account_name)], [String(paper.days)]], paper: paper.title,
    })
  }
  return questions.map((one, at) => ({ id: `q${String(at + 1).padStart(2, '0')}`, ...one }))
}

export function papersOfCompany(): Papers {
  const customers = customersOf()
  const invoices = invoicesOf(customers)
  const papers = papersOf(customers)
  return { customers, invoices, papers, questions: questionsOf(customers, invoices, papers) }
}

/** What was found in the papers, against what they are about. `wrong`: a customer who is not in it. */
export function judgedPapers(papers: readonly Paper[], found: ReadonlyMap<string, { sure: readonly string[]; asked: ReadonlyArray<readonly string[]> }>): { right: number; asked: number; left: number; wrong: number; of: JsonObject[] } {
  const sum = { right: 0, asked: 0, left: 0, wrong: 0 }
  const of: JsonObject[] = []
  for (const paper of papers) {
    const { sure = [], asked = [] } = found.get(paper.key) ?? {}
    const isWrong = sure.some((key) => !paper.about.includes(key))
    const isRight = !isWrong && paper.about.every((key) => sure.includes(key)) && (paper.asks === undefined ? asked.length === 0 || paper.about.length > 0 : asked.some((keys) => paper.asks!.every((key) => keys.includes(key))))
    const is = isWrong ? 'wrong' : isRight ? 'right' : asked.length > 0 ? 'asked' : 'left'
    sum[is]++
    if (is !== 'right') of.push({ key: paper.key, how: paper.how, is, about: paper.about, sure: [...sure], asked: asked.map((keys) => [...keys]) })
  }
  return { ...sum, of }
}

/** Whether an answer says what is right, and names the paper and the record. */
export function judgedAnswer({ facts, paper }: PaperQuestion, answer: string, records: readonly string[]): { facts: boolean; paper: boolean; record: boolean } {
  const has = (part: string): boolean => new RegExp(`(?<![\\p{L}\\d])${part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?![\\p{L}\\d])`, 'iu').test(answer)
  return { facts: facts.every((ways) => ways.some(has)), paper: has(paper), record: records.some(has) }
}
