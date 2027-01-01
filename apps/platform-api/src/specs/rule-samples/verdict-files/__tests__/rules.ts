/** EAS-6: twelve rules as a table goes out with them, for the tests of what comes back. Their words and their ids never change: `files/` holds tables that other programs saved. */
import { writeVerdictFile, type FileToSend } from '../send.ts'

const TEXTS = [
  'An order below 15 euros costs 2.50 euros more.',
  'An order above 15 euros costs 2.50 euros more.',
  '=1+1 is how the first line of a report begins.',
  'Bäume über 3 m („große Bäume“) werden nur montags geliefert.',
  'A <b>gift</b> has no price on its "delivery note" & none on the box 🎁.',
  '-5 °C or less: plants are not sent.',
  'A customer who has not paid for 30 days gets a letter.',
  // two rules with the same words, in two parts of the system
  'The fee is 5 %.',
  'The fee is 5 %.',
  '+49 stands before every telephone number.',
  '@home orders are packed twice; see https://garden.test/pack?a=1&b=2.',
  `A parcel is weighed.\n${'It is weighed again after it was closed, and the higher weight counts. '.repeat(20).trim()}`,
]
const id = (i: number) => `01a2c9a6-0000-7000-8000-0000000000${String(i + 10)}`

export const RULES: FileToSend['rules'] = TEXTS.map((text, i) => ({
  id: id(i),
  place: i + 1,
  money: i % 2 === 0,
  isDouble: false,
  ruleId: id(i + 40),
  documentId: id(80),
  title: i === 8 ? 'Returns' : 'Orders and their prices',
  ref: `REQ-ORD-${String(i + 1).padStart(3, '0')}`,
  heading: 'Prices',
  text,
  textKey: String(i),
  codeKey: String(i),
}))

/** The table as it goes out. */
export const written = (more: Partial<FileToSend> = {}): Uint8Array<ArrayBuffer> =>
  writeVerdictFile({ rules: RULES, language: 'en', examples: new Map(), handbook: new Map(), code: null, ...more }, { system: 'Garden Lane', drawnAt: new Date('2026-12-30T10:00:00Z') })
