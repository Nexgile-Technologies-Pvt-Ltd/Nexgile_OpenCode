/**
 * A made-up contract of 40 clauses (SCP-2), as Markdown and as a Word file: 25 of them hand something over by a day, 15
 * do not. Days are written in four ways, as contracts by several hands do. Its amendment (version 2) moves one day, says one
 * clause in other words, and adds one.
 */
import { heading, p, wordFile } from '../../../knowledge/__tests__/word-file.ts'

export interface ContractClauseFixture {
  number: string
  text: string
  /** What it hands over, as the contract names it; null for a clause that hands nothing over. */
  deliverable: string | null
  due: string | null
  acceptance: string | null
  penalty: boolean
}

const HANDED_OVER: ReadonlyArray<[deliverable: string, due: string]> = [
  ['Project plan', '2027-01-15'],
  ['List of roles and rights', '2027-01-29'],
  ['Description of the interfaces', '2027-02-12'],
  ['Security concept', '2027-02-26'],
  ['Test concept', '2027-03-12'],
  ['Design of the pages', '2027-03-26'],
  ['Test environment', '2027-04-09'],
  ['Import of the customers', '2027-04-23'],
  ['Import of the orders', '2027-05-07'],
  ['Order pages', '2027-05-21'],
  ['Invoice pages', '2027-06-04'],
  ['Search in all records', '2027-06-18'],
  ['Export for the accounts department', '2027-07-02'],
  ['Messages by email', '2027-07-16'],
  ['Report of the load test', '2027-07-30'],
  ['Report of the security test', '2027-08-13'],
  ['Handbook for users', '2027-08-27'],
  ['Handbook for administrators', '2027-09-10'],
  ['Training of 20 people', '2027-09-24'],
  ['Trial run of four weeks', '2027-10-08'],
  ['Report of the trial run', '2027-10-22'],
  ['Production environment', '2027-11-05'],
  ['Migration of all data', '2027-11-19'],
  ['Handover to the service desk', '2027-12-03'],
  ['Final documentation', '2027-12-17'],
]
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** A day as one of four hands writes it. */
function written(day: string, hand: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  return [`${date} ${MONTHS[month - 1]} ${year}`, `${MONTHS[month - 1]} ${date}, ${year}`, day, `${String(date).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}`][hand % 4]!
}
const small = (text: string) => text.replace(/^./, (l) => l.toLowerCase())

const REST: ReadonlyArray<[number: string, text: string]> = [
  ['1.1', 'The supplier builds and runs a system for the trading department of the town of Exampleville.'],
  ['1.2', 'This contract consists of this document and its annexes A to C, in this order.'],
  ['1.3', 'The customer names a person who answers questions of the supplier within three working days.'],
  ['1.4', 'The supplier must not hand work to another company without the written consent of the customer.'],
  ['1.5', 'Changes of this contract must be in writing.'],
  ['3.1', 'The system must be available for 99.5 per cent of each month, measured at its sign-in page.'],
  ['3.2', 'People must sign in with single sign-on through the directory of the customer (SAML 2.0).'],
  ['3.3', 'All data must be stored in data centres in the European Union.'],
  ['3.4', 'The supplier must answer an incident of the highest priority within 30 minutes, day and night.'],
  ['3.5', 'The pages must meet the level AA of the WCAG 2.2.'],
  ['3.6', 'The system must keep a record of every change to an order for ten years.'],
  ['4.1', 'The customer pays each invoice within 30 days after it was received.'],
  ['4.2', 'The liability of the supplier is limited to the yearly fee, except for intent and gross negligence.'],
  ['4.3', 'Each side can end this contract with six months of notice to the end of a year.'],
  ['4.4', 'The law of the Federal Republic of Germany applies.'],
]

/** The day the amendment gives to the clause 2.10. */
export const NEW_DAY = '2027-06-11'

export function contractClauses(version: 1 | 2 = 1): ContractClauseFixture[] {
  const handedOver = HANDED_OVER.map(([deliverable, day], i): ContractClauseFixture => {
    const due = version === 2 && i === 9 ? NEW_DAY : day
    const acceptance = i % 2 === 0 ? 'signed by the project lead of the customer' : null
    const penalty = i % 5 === 4
    const text = `The supplier shall hand over by ${written(due, i)}: ${small(deliverable)}.${acceptance ? ` It is accepted once it is ${acceptance}.` : ''}${penalty ? ' For each week of delay a penalty of one per cent of the yearly fee is due.' : ''}`
    return { number: `2.${i + 1}`, text, deliverable, due, acceptance: acceptance && small(acceptance), penalty }
  })
  const rest = REST.map(([number, text]): ContractClauseFixture => ({ number, text: version === 2 && number === '3.1' ? text.replace('99.5', '99.9') : text, deliverable: null, due: null, acceptance: null, penalty: false }))
  if (version === 2) rest.push({ number: '4.5', text: 'The supplier must tell the customer about a security incident within 24 hours.', deliverable: null, due: null, acceptance: null, penalty: false })
  return [...rest.filter((c) => c.number.startsWith('1.')), ...handedOver, ...rest.filter((c) => !c.number.startsWith('1.'))]
}

const CHAPTERS = ['Subject of the contract', 'What is handed over', 'How the system works', 'Payment, liability and end']
const chaptersOf = (version: 1 | 2) => CHAPTERS.map((title, i) => ({ title: `${i + 1} ${title}`, clauses: contractClauses(version).filter((c) => c.number.startsWith(`${i + 1}.`)) }))

export const contractMarkdown = (version: 1 | 2 = 1): string => chaptersOf(version).flatMap(({ title, clauses }) => [`# ${title}`, ...clauses.map((c) => `${c.number} ${c.text}`)]).join('\n\n')

export const contractWord = (version: 1 | 2 = 1): Uint8Array =>
  wordFile({ body: chaptersOf(version).map(({ title, clauses }) => `${heading(title)}${clauses.map((c) => p(`${c.number} ${c.text}`)).join('')}`).join('') })
