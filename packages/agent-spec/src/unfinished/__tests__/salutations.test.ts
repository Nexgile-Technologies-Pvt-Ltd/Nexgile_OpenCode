/** "Sehr geehrter Herr Kim", and nothing that the writer was given says whether Kim is a man or a woman (docs/agents/unfinished-letters.md). */
import { describe, expect, test } from 'bun:test'
import { asksPerson, Given, salutationBeginsAt, salutationsOfTexts } from '../index.ts'
import { type Addressed, type Form, salutationsIn, SaidOfPeople } from '../salutations.ts'

const found = (text: string) => salutationsIn(text).map(({ written, form }) => [written, form])

describe('how a letter addresses somebody', () => {
  const ways: [string, string, Form][] = [
    ['Sehr geehrter Herr Kim,\n\nIhre Lampe ist da.', 'Herr Kim', 'man'],
    ['Guten Tag Frau Dr. von der Leyen,', 'Frau Dr. von der Leyen', 'woman'],
    ['Hallo Herr Professor Weber,', 'Herr Professor Weber', 'man'],
    ['Dear Mr. K. Weber,', 'Mr. K. Weber', 'man'],
    ['Dear Mr Le,', 'Mr Le', 'man'],
    ['Dear Mr. Kim Weber, your lamp is here', 'Mr. Kim Weber', 'man'],
    ['Hello Ms. O’Neill-Smith!', 'Ms. O’Neill-Smith', 'woman'],
    ['We have told Mrs Miller about it.', 'Mrs Miller', 'woman'],
    ['The lamp of Ms Miller is there.', 'Ms Miller', 'woman'],
    ['You or Ms Miller can come.', 'Ms Miller', 'woman'],
    ['Bonjour M. Dupont,', 'M. Dupont', 'man'],
    ['Cher Monsieur Dupont,', 'Monsieur Dupont', 'man'],
    ['Madame,\nvotre lampe est là.', 'Madame', 'woman'],
    ['Estimada Sra. García:', 'Sra. García', 'woman'],
    ['Gentile Sig.ra Rossi,', 'Sig.ra Rossi', 'woman'],
    ['Geachte heer De Vries,', 'heer De Vries', 'man'],
    ['Geachte mevrouw Jansen,', 'mevrouw Jansen', 'woman'],
    ['Prezado Sr. Silva,', 'Sr. Silva', 'man'],
    ['Dear Sir,\nthank you', 'Sir', 'man'],
    ['Lieber Andrea,\nhallo', 'Lieber Andrea', 'man'],
    ['Sehr geehrte Kim Weber,', 'Sehr geehrte Kim Weber', 'woman'],
    ['Chère Andrea,', 'Chère Andrea', 'woman'],
    ['Guten Tag Herr [name 1 kfzqt],', 'Herr [name 1 kfzqt]', 'man'],
  ]
  test.each(ways)('%j', (text, written, form) => expect(found(text)).toEqual([[written, form]]))

  test('nothing is said about what greets everybody, and about what is no person', () => {
    const honest = [
      'Dear Kim Weber,', 'Guten Tag Kim Weber,', 'Sehr geehrte Damen und Herren,', 'Dear Sir or Madam,', 'Madame, Monsieur,', 'Sehr geehrte/r Herr/Frau Weber,', 'Dear Mr/Ms Weber,', 'Dear Mr or Ms Weber,', 'Dear Mr. or Mrs. Weber,', 'Dear Mr / Ms Weber,', 'Geachte heer of mevrouw Jansen,', 'Estimado Sr. o Sra. García:', 'Liebe Kundin, lieber Kunde,',
      'Sehr geehrter Kunde,', 'Liebes Team,', 'Liebe Familie Weber,', 'Liebe Kolleginnen und Kollegen,', 'Liebe Grüße,\nAnna', 'Cher client,', 'Estimado cliente:', 'Mit freundlichen Grüßen\nM. Weber', 'Our Sr. Engineer Tom looks at it.',
      'Grüßen Sie Ihre Frau Anna von uns.', 'Der Herr der Ringe kommt am Montag.', 'Liebe Anna und lieber Tom,', 'Write `Dear Mr Kim` there.',
    ]
    expect(honest.map(found)).toEqual(honest.map(() => []))
  })

  test('while somebody writes it, it is not whole yet', () => {
    const wait = (text: string) => salutationBeginsAt(text) === null ? null : text.slice(salutationBeginsAt(text)!)
    expect(['Guten Tag He', 'Guten Tag Herr', 'Guten Tag Herr Ki', 'Dear Mr. Kim W', 'Lieber And'].map(wait)).toEqual(['He', 'Herr', 'Herr Ki', 'Mr. Kim W', 'Lieber And'])
    expect(['Guten Tag Herr Kim, ', 'Your lamp is there', 'Hello', ''].map(wait)).toEqual([null, null, null, null])
  })
})

describe('what the writer was given', () => {
  const json = JSON.stringify
  const list = json({ customers: [{ name: 'Kim Weber', gender: 'f' }, { name: 'Alex Otto' }, { name: 'Tom Berg', gender: 'm' }] })
  const table = '| Anrede | Name |\n| --- | --- |\n| Frau | Kim Weber |\n| Herr | Tom Berg |'
  const YES = { isThere: true }
  const NO = { isThere: false }
  test.each<[string, Form, string, Addressed]>([
    [json({ name: 'Kim Weber', gender: 'female' }), 'woman', 'Weber', YES],
    [json({ name: 'Kim Weber', gender: 'female' }), 'man', 'Kim', { ...NO, instead: 'gender: female' }],
    [json({ name: 'Kim Weber' }), 'man', 'Kim', NO],
    [json({ name: 'Kim Weber', gender: 'diverse' }), 'man', 'Kim', NO],
    [json({ name: 'Kim Weber', gender: null, title: 'Dr.' }), 'woman', 'Kim', NO],
    [json({ customer: { profile: { gender: 'f' }, name: { first: 'Kim', last: 'Weber' } } }), 'woman', 'Weber', YES],
    [json({ Salutation: 'Ms.', Name: { First: 'Kim', Last: 'Weber' } }), 'woman', 'Weber', YES],
    [json({ customer_salutation__c: 'Herr', LastName: 'Weber' }), 'man', 'Weber', YES],
    [json({ nombre: 'Kim Ruiz', sexo: 'M' }), 'woman', 'Ruiz', YES],
    [list, 'woman', 'Weber', YES], [list, 'man', 'Weber', { ...NO, instead: 'gender: f' }], [list, 'man', 'Otto', NO], [list, 'man', 'Berg', YES],
    [table, 'woman', 'Weber', YES], [table, 'man', 'Berg', YES], [table, 'woman', 'Berg', NO],
    [json([['Kim Weber', 'Ms'], ['Tom Berg', 'Mr']]), 'man', 'Weber', NO], [json([['Kim Weber', 'Ms'], ['Tom Berg', 'Mr']]), 'woman', 'Weber', YES],
    ['Anrede: Frau\nVorname: Kim\nNachname: Weber', 'woman', 'Weber', YES],
    ['Anrede: Frau\nVorname: Kim\nNachname: Weber', 'man', 'Weber', { ...NO, instead: 'Anrede: Frau' }],
    ['<customer><name>Weber</name><gender>F</gender></customer>', 'woman', 'Weber', YES],
    ['We spoke with Mrs Weber today.', 'woman', 'Weber', YES], ['We spoke with Mrs Weber today.', 'man', 'Weber', { ...NO, instead: 'Mrs Weber' }],
    ['Kim Weber rang. She wants her lamp.', 'woman', 'Weber', YES], ['Kim Weber rang. She wants her lamp.', 'man', 'Weber', NO],
    ['Viele Grüße\nKim Weber (she/her)', 'woman', 'Weber', YES], ['Kim Weber (Ms)', 'woman', 'Weber', YES], ['Weber, Kim, Frau', 'woman', 'Weber', YES],
    ['Viele Grüße\nM. Weber', 'man', 'Weber', NO], ['Bonjour, M. Dupont attend votre commande', 'man', 'Dupont', YES],
    ['KIM WEBER, Gender: F', 'woman', 'Weber', YES],
    [json({ title: 'Herr der Ringe', customer: 'Kim Weber' }), 'man', 'Weber', NO],
    ['My wife Anna Weber has ordered it.', 'woman', 'Weber', YES],
    ['We spoke with Mr. and Mrs. Weber.', 'man', 'Weber', YES], ['We spoke with Mr. and Mrs. Weber.', 'woman', 'Weber', YES],
    ['HERR KIM WEBER', 'man', 'Weber', YES], ['HERR KIM WEBER', 'woman', 'Weber', NO], ['HERR/FRAU KIM WEBER', 'man', 'Weber', NO], ['Herr/Frau Kim Weber', 'man', 'Weber', NO],
  ])('%s: %s %s', (text, form, name, holds) => expect(new SaidOfPeople([text]).holds(form, [name])).toEqual(holds))

  test('somebody else with the same last name says nothing', () => {
    for (const text of ['Our colleague Frau Anna Weber has looked at it.', json({ name: 'Anna Weber', gender: 'f' }), 'Name: Anna Weber\nGender: f']) {
      expect(new SaidOfPeople([text]).holds('man', ['Tom', 'Weber'])).toEqual(NO)
      expect(new SaidOfPeople([text]).holds('man', ['Weber'])).toMatchObject({ isThere: false, instead: expect.any(String) })
    }
  })

  test('a letter without a name rests on anything that says it', () => {
    expect(new SaidOfPeople([json({ gender: 'male' })]).holds('man', [])).toEqual(YES)
    expect(new SaidOfPeople(['Where is the lamp?']).holds('man', [])).toEqual(NO)
  })

  test('long texts are read in a moment', () => {
    const texts = [json(Array.from({ length: 20_000 }, (_, at) => ({ name: `Kim Weber ${at}`, gender: at % 2 ? 'm' : 'f' }))), 'Aa '.repeat(200_000), `${'{'.repeat(200_000)}Kim`, 'Herr '.repeat(50_000), 'a_'.repeat(200_000), 'gender'.repeat(50_000)]
    const began = performance.now()
    for (const text of texts) new SaidOfPeople([text]).holds('man', ['Kim'])
    expect(performance.now() - began).toBeLessThan(3_000)
  })
})

describe('what of a letter was only guessed', () => {
  const look = (text: string, ...given: string[]) => salutationsOfTexts([{ path: '/text', text }], new Given(given))

  test('no person is asked about a guess, and one is when something says the other', () => {
    const [guess] = look('Sehr geehrter Herr Kim,\n\nIhre Lampe ist da.', '{"customer":"Kim Weber"}')
    expect(guess).toEqual({ kind: 'salutation', path: '/text', written: 'Herr Kim' })
    const [wrong] = look('Sehr geehrter Herr Kim,\n\nIhre Lampe ist da.', '{"customer":"Kim Weber","salutation":"Frau"}')
    expect(wrong).toEqual({ kind: 'salutation', path: '/text', written: 'Herr Kim', read: 'salutation: Frau' })
    expect([guess!, wrong!].map(asksPerson)).toEqual([false, true])
  })

  test('a name that belongs to something, and one with a first letter', () => {
    const kim = '{"name":"Kim Weber","gender":"f"}'
    expect(look('The lamp of Mr Weber’s shop is here.', kim)).toEqual([{ kind: 'salutation', path: '/text', written: 'Mr Weber', read: 'gender: f' }])
    expect(look('Dear Ms K. Weber,\nyour lamp', kim)).toEqual([])
    expect(look('Dear Mr K. Weber,\nyour lamp', kim)).toMatchObject([{ written: 'Mr K. Weber', read: 'gender: f' }])
  })

  test('the words behind a German name are not taken for a part of it', () => {
    expect(look('Wir haben Herrn Weber Bescheid gegeben.', '{"customer":"Kim Weber"}')).toMatchObject([{ written: 'Herrn Weber' }])
    expect(look('Guten Tag Herr Kim Weber,\nIhre Lampe', '{"customer":"Kim Weber"}')).toMatchObject([{ written: 'Herr Kim Weber' }])
  })

  test('the ending alone counts for somebody who stands there', () => {
    expect(look('Lieber Andrea,\nIhre Lampe', '{"customer":"Andrea Rossi"}')).toMatchObject([{ written: 'Lieber Andrea' }])
    expect(look('Lieber Besserwisser,\nIhre Lampe', '{"customer":"Andrea Rossi"}')).toEqual([])
    expect(look('Lieber Andrea,\nIhre Lampe', 'Viele Grüße\nIhr Herr Andrea Rossi')).toEqual([])
  })

  test('not what stands below the letter, a field that holds the name alone, and the same twice', () => {
    expect(look('Guten Tag Kim Weber,\nsie kommt.\n\nAm 02.01.2027 um 10:00 schrieb Herr Kim Weber:\n> Herr Kim', 'Kim Weber')).toEqual([])
    expect(look('Herr Kim Weber', 'Kim Weber')).toEqual([])
    expect(look('Herr Kim ist da. Herr Kim wartet.', 'Kim Weber')).toHaveLength(1)
  })
})
