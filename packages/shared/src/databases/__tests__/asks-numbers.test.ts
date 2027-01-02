/** USE-4 (#2468): what counts as a question about data in a chat program. What Home does with the same words is in apps/web/src/home/__tests__/words.test.ts. */
import { describe, expect, test } from 'bun:test'
import { askedInChat, withoutTaskSign } from '../asked-in-chat.ts'
import { isAboutNumbers } from '../asks-numbers.ts'

describe('a message to the bot', () => {
  test.each([
    'turnover of December', 'what is our turnover in December?', 'How many customers do we have?', 'Turnover by country this year', 'average order value last month', 'Wie viele Kunden haben wir?', 'Umsatz im Dezember',
    'Wie hoch war der Umsatz im Dezember?', '¿Cuántos clientes tenemos?', 'Combien de clients avons-nous ?', 'Quanti clienti abbiamo?', 'Quantos clientes temos?', '顧客は何人いますか？', '我们有多少客户？', '고객이 몇 명인가요?',
    'How often was an order cancelled in May?', 'the number of open claims per region',
  ])('asks for a number: %s', (text) => expect(askedInChat(text)).toBe(text))

  test.each([
    '', '   ', 'hello', 'help', 'Repair the total of orders with a voucher', 'Fix the turnover page', 'The turnover page crashes', 'the revenue chart is wrong', 'Show how many items are left beside the basket',
    'Add the number of open orders to the header', 'How many tests fail on main?', 'How many lines of code are in the repository?', 'The header must say how many messages wait', 'Write a letter about our revenue',
    'Schreibe einen Text über unseren Umsatz', 'Die Seite mit dem Umsatz ist kaputt', 'How much does a flight to Tokyo cost?', 'Who takes over from Anna?', 'rename turnover to revenue', 'Why does the average come out wrong?',
    'Work on this message: “the sum of the basket is off”', `How many? ${'It is long. '.repeat(40)}`, 'task: count how many customers we have and write it into the README', 'the error says how many retries are left',
  ])('is none: %s', (text) => expect(askedInChat(text)).toBeNull())

  test('whoever begins with "data:" decides it, and with "task:" the other way', () => {
    expect(askedInChat('data: the page with the most errors last week')).toBe('the page with the most errors last week')
    expect(askedInChat('Daten: Fehler pro Tag')).toBe('Fehler pro Tag')
    expect(askedInChat('data:')).toBeNull()
    expect(askedInChat('data migration of the customers')).toBeNull()
    expect(askedInChat('Task: how many customers do we have?')).toBeNull()
    expect([withoutTaskSign('task: how many customers?'), withoutTaskSign('a task: nothing')]).toEqual(['how many customers?', 'a task: nothing'])
  })
  test('a name that the organisation has explained, in a question or as its first words', () => {
    const names = ['MRR', 'active customer', 'C.R. (net)']
    for (const text of ['MRR of May', 'mrr', 'Who is an active customer?', 'which active customer bought most?', 'C.R. (net) of Q3']) expect(askedInChat(text, { names })).toBe(text)
    for (const text of ['We want to delight every active customer', 'write to each active customer', 'Add an active customer', 'mrrs of May', 'Is the weather good?', `MRR ${'of May '.repeat(20)}`]) expect(askedInChat(text, { names })).toBeNull()
    expect(askedInChat('MRR of May')).toBeNull()
    expect(askedInChat('a', { names: ['a', ''] })).toBeNull()
  })
  test('a thing of the company in a question with a time or money, and never by its name alone', () => {
    const things = ['Customers', 'Order', 'Parcel', 'Kunde']
    for (const text of ['What did customers with a running contract buy from us in 2026?', 'What are the orders worth whose parcel left us more than 30 days ago and has not arrived?', 'Which customer bought most last month?', 'Was haben die Kunden in diesem Jahr gekauft?']) {
      expect([askedInChat(text), askedInChat(text, { things })]).toEqual([null, text])
    }
    for (const text of ['What happens when a customer cancels an order?', 'Customers of 2026 get a letter', 'Can customers log in again?', 'Why does the page of a customer take a minute?', 'Should customers see orders of 2024?', 'Which customs apply in 2026?', 'In which file are the orders of 2026 counted?',
      `Which customer ${'of 2026 '.repeat(40)}?`]) expect(askedInChat(text, { things })).toBeNull()
  })
  test('what a company splits its numbers by is no part of the software', () => {
    for (const text of ['How many claims came in the fourth quarter of 2026, by branch of the customer?', 'Turnover by branch', 'How many parcels did each branch get?', 'How many orders per class?']) expect(askedInChat(text)).toBe(text)
    expect(askedInChat('What did each branch of customers buy for in the second half of 2026?', { things: ['Customer'] })).not.toBeNull()
    for (const text of ['How many tests fail on the branch main?', 'How many files did the branch change?', 'How many branches are not merged?', 'How many forms have no label?']) expect(askedInChat(text)).toBeNull()
  })
  test('below an answer a short text goes on from it, and work stays work', () => {
    for (const text of ['and in November?', 'by country', 'only in Berlin', 'show it by region', 'compare with November', 'Und im November?', 'Why so much?']) expect([askedInChat(text), askedInChat(text, { isBelowAnswer: true })]).toEqual([null, text])
    for (const text of ['Fix the query behind it', 'add this to the dashboard', 'task: by country', 'Thanks!', 'Show a warning when the basket is empty', 'Translate the letter', `and ${'more '.repeat(40)}`]) expect(askedInChat(text, { isBelowAnswer: true })).toBeNull()
  })
  test('who can start no work asks with any question', () => {
    for (const text of ['Which region sold best?', 'Wer hat zuletzt bestellt']) expect([askedInChat(text), askedInChat(text, { canOnlyAsk: true })]).toEqual([null, text])
    for (const text of ['hello', 'Fix the login?', 'Do it']) expect(askedInChat(text, { canOnlyAsk: text === 'Do it' ? false : true })).toBeNull()
  })
  test('nothing that Home takes for work is a question here', () => {
    for (const text of ['How much does it cost?', 'How many pull requests are open?', 'sum of']) expect(!isAboutNumbers(text) && askedInChat(text) !== null).toBe(false)
  })
})
