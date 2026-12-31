/** TIM-2: what kind of work a message asks for, by its words. */
import { describe, expect, test } from 'bun:test'
import { workOfQuestion, type QuestionWork } from '../question-work.ts'

const SAID: Record<QuestionWork, string[]> = {
  build: [
    'Write a deep specification for trying a payment again. Read the handbook and the code first.',
    'Write the page Failed payment retry',
    'Schreibe die Anforderungen für den Warenkorb',
    'Check the page and write what is missing',
    'Draft requirements for the export of invoices',
  ],
  check: [
    'Check this page for contradictions',
    'Is anything missing here?',
    'What is missing in the basket page?',
    'Review the design of the checkout',
    'Compare this page with the code',
    'Prüfe, ob sich die Regeln widersprechen',
    'Fehlt etwas auf dieser Seite?',
    'Vérifie les exigences du panier',
  ],
  sort: ['Sort these requests by theme', 'Group the feedback of this week', 'Sortiere die Rückmeldungen nach Thema', 'Regroupe ces demandes'],
  read: [
    'Where is the retry of a payment described?',
    'Which pages talk about vouchers?',
    'Find the rule for the delivery address',
    'Who approved the page Basket?',
    'List the open requirements',
    'Wo steht, wie lange ein Warenkorb bleibt?',
    'Welche Seiten sprechen von Gutscheinen?',
    'Où se trouve la règle des bons ?',
    'How many tests have no rule?',
  ],
  other: [
    '',
    'Hello',
    'Why does the shop keep the order for 30 minutes?',
    'Explain the difference between the two pages',
    'What should happen when the bank gives no reason?',
    'Wo sollte die Regel stehen, und warum?',
    'Shorter, please',
    '請解釋這一頁',
  ],
}

describe('what a message asks for', () => {
  for (const [work, all] of Object.entries(SAID))
    for (const text of all)
      test(`${work}: ${text || 'nothing yet'}`, () => expect(workOfQuestion(text)).toBe(work as QuestionWork))

  test('a long message is not sent to a small model because it has "find" in it', () => {
    expect(workOfQuestion('Find the rule for the delivery address')).toBe('read')
    expect(workOfQuestion(`Find the rule for the delivery address. ${'The customer told us a long story about it. '.repeat(8)}`)).toBe('other')
  })

  test('words are read as words, not as letters inside of others', () => {
    expect(workOfQuestion('The checkbox of the wizard is blue')).toBe('other')
    expect(workOfQuestion('Our listing has a sorted heading')).toBe('other')
  })

  test('8,000 characters are read in a moment', () => {
    const long = 'which is it and why does nobody say so '.repeat(205)
    const from = performance.now()
    for (let i = 0; i < 20; i++) workOfQuestion(long)
    expect((performance.now() - from) / 20).toBeLessThan(20)
  })
})
