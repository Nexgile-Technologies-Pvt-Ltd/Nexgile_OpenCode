/** Who has written how they want to be reached, and whose an address or a number is. The whole way is in `gateway/__tests__/how-to-reach.integration.ts`. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { wishesOfAnswer, wishesOfInput, wishesOfWords } from '../heard-in.ts'
import { isAboutWriter, knownBy, lettersOfCase, recordsWith, type SaidHere, WishesKept } from '../letters.ts'

const NO_CALLS = 'Please do not call me, I am at work.'
const PHONE = '+49 30 5550111'
const mail = (body: string, more: Record<string, Json> = {}): Json => ({ from: 'Anna Miller <anna@one.test>', subject: 'My lamp', body, date: '2027-01-02T09:00:00Z', ...more })
const system = (value: Json): SaidHere => ({ by: 'system', texts: [], value })

describe('the letters of a case', () => {
  test('each with its writer, its day and its wishes', () => {
    const [anna, bert] = lettersOfCase([system([mail(NO_CALLS), mail('Where is it? You can call me.', { from: 'bert@two.test', date: '2027-01-03T09:00:00Z' })])])
    expect(anna).toMatchObject({ wishes: [{ kind: 'ways', ways: ['call'], sentence: NO_CALLS }], asks: [], isHidden: false })
    expect([...anna!.from]).toEqual(['email:anna@one.test'])
    expect(anna!.words).toContain('anna miller')
    expect([bert!.wishes, bert!.asks, [...bert!.from]]).toEqual([[], ['call'], ['email:bert@two.test']])
    expect(anna!.at!.getTime()).toBeLessThan(bert!.at!.getTime())
  })

  test('what an agent, a rule or a colleague says is no letter, and what a visitor writes is one', () => {
    const texts = [NO_CALLS]
    expect(lettersOfCase([{ by: 'agent', texts }, { by: 'rule', texts }, { by: 'person', texts }, { by: 'answer', texts }])).toEqual([])
    expect(lettersOfCase([{ by: 'person', texts, isOutside: true }, { by: 'others', texts }]).map(({ wishes }) => wishes.length)).toEqual([1, 1])
  })

  test('the head of a mail calls its writer by name, and an address alone does not', () => {
    const words = (from: string) => lettersOfCase([system(mail(NO_CALLS, { from }))])[0]!.words
    expect(words('"Miller, Anna" <anna@one.test>')).toContain('miller, anna')
    expect([words('anna@one.test'), words('<anna@one.test>'), words(`${'a'.repeat(50_000)} ${'b'.repeat(50_000)}`)].map((one) => one.includes('miller'))).toEqual([false, false, false])
  })

  test('what a colleague has passed on is the wish of whoever has written it, and only when it is a colleague', () => {
    const passed = mail(`Please answer.\n\n---------- Forwarded message ---------\nFrom: Anna Miller <anna@one.test>\nDate: Sat, Jan 2, 2027 at 9:12 AM\nSubject: My lamp\nTo: <eddie@shop.test>\n\nIt flickers. ${NO_CALLS}`, { from: 'Eddie <eddie@shop.test>', subject: 'Fwd: My lamp' })
    const [anna] = lettersOfCase([system(passed)], undefined, (address) => address === 'eddie@shop.test')
    expect([[...anna!.from], anna!.wishes.map(({ sentence }) => sentence), anna!.words.includes('anna miller')]).toEqual([['email:anna@one.test'], [NO_CALLS], true])
    expect([...lettersOfCase([system(passed)], undefined, () => false)[0]!.from]).toEqual(['email:eddie@shop.test'])
    expect([wishesOfAnswer(passed, passed, (address) => address === 'eddie@shop.test'), wishesOfAnswer(passed), wishesOfInput({ mail: passed }, true), wishesOfInput({ mail: passed })].map((one) => one.length)).toEqual([1, 0, 1, 0])
  })

  test('with the access of a person', () => expect(lettersOfCase([{ ...system(mail(NO_CALLS)), isHidden: true }])[0]!.isHidden).toBe(true))

  test('a number that the area hides is known by its true digits, and the sentence stays as it is shown', () => {
    const [one] = lettersOfCase([{ ...system(mail(`My number is [phone 1]. ${NO_CALLS}`)), raw: mail(`My number is ${PHONE}. ${NO_CALLS}`) }])
    expect(one!.forms.has('phone:+49305550111')).toBe(true)
    expect(one!.wishes[0]!.sentence).toBe(NO_CALLS)
  })

  test('the same text is looked at once', () => {
    const kept = new WishesKept()
    expect(kept.of(NO_CALLS)).toBe(kept.of(NO_CALLS))
    for (let n = 0; n < 600; n++) kept.of(`Letter ${n}`)
    expect(kept.of(NO_CALLS).wishes).toHaveLength(1)
  })
})

test('an answer, the input of a run, and the words of a visitor', () => {
  expect(wishesOfAnswer(mail(NO_CALLS))).toMatchObject([{ kind: 'ways' }])
  expect(wishesOfInput({ letter: `Dear team,\nmy lamp flickers. ${NO_CALLS}\nAnna Miller` })).toMatchObject([{ kind: 'ways' }])
  expect(wishesOfWords(NO_CALLS)).toMatchObject([{ kind: 'ways' }])
  expect([wishesOfAnswer(null), wishesOfAnswer([]), wishesOfAnswer(mail('Please call me.')), wishesOfWords('')]).toEqual([[], [], [], []])
})

describe('what a value is known by', () => {
  test('an address, a telephone in each spelling, and a number that names one thing', () => {
    expect([...knownBy(['Anna@One.test', PHONE, 'K-20417'])].toSorted()).toContain('email:anna@one.test')
    expect(knownBy(PHONE).has('phone:+49305550111')).toBe(true)
  })
  test('neither a day nor the number of a town', () => expect([...knownBy(['2027-01-02', '20270102', '10115', 'Hamburg'])]).toEqual([]))
})

describe('whose a number is', () => {
  const ANNA = { id: 'K-20417', name: 'Anna Miller', email: 'anna@one.test', phone: PHONE }
  const BERT = { id: 'K-20418', name: 'Bert Lamont', email: 'bert@two.test', phone: '+49 30 5550222' }
  const [letter] = lettersOfCase([system(mail(NO_CALLS))])
  const whoseIs = (value: Json, number: string) => {
    const forms = [...knownBy(number)]
    return recordsWith(value, forms).map((one) => isAboutWriter(one, letter!, forms))
  }

  test('the one in the record of its writer, and not the one in the next record', () => {
    const list = { customers: [ANNA, BERT] }
    expect([whoseIs(list, ANNA.phone), whoseIs(list, BERT.phone), whoseIs(list, '+49 30 5550999')]).toEqual([[true], [false], []])
  })

  test('also one level deeper, in a list of numbers, and in a record that knows only the name', () => {
    expect(whoseIs({ name: 'Anna Miller', contact: { phones: [PHONE] } }, PHONE)).toContain(true)
    expect(whoseIs([{ name: 'Anna Miller', phones: ['+49 30 5550001', PHONE] }, { name: 'Bert Lamont', phones: [BERT.phone] }], BERT.phone)).not.toContain(true)
  })

  test('two letters about the same thing are not of the same person', () => {
    const mails = { mails: [{ from: ANNA.email, subject: 'My lamp', body: NO_CALLS }, { from: BERT.email, subject: 'My lamp', body: 'Where is it?' }] }
    expect(whoseIs(mails, BERT.email)).toEqual([false])
  })

  test('a number that two people have in common is hers too', () => expect(whoseIs([ANNA, { ...BERT, phone: PHONE }], PHONE)).toEqual([true, false]))

  test('the number itself proves nothing', () => {
    const [with_] = lettersOfCase([system(mail(`${NO_CALLS} Ask the plumber at ${BERT.phone}.`))])
    const forms = [...knownBy(BERT.phone)]
    expect(recordsWith(BERT, forms).map((one) => isAboutWriter(one, with_!, forms))).toEqual([false])
  })

  test('something very deep ends, and does not hang', () => {
    let deep: Json = ANNA
    for (let n = 0; n < 5_000; n++) deep = { in: deep }
    expect(whoseIs(deep, PHONE)).toEqual([])
  })
})
