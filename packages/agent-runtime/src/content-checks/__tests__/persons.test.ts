/** SAF-3: the same person keeps one number in a case. Every name is made up. */
import { describe, expect, test } from 'bun:test'
import { numberOfPerson, People, personOf } from '../persons.ts'

/** `person.spelling` for each name, in their order. */
const numbers = (...names: string[]): string[] => {
  const people = new People([], 0)
  return names.map((name) => {
    const { person, spelling } = personOf(people.numberFor(name).number)
    return `${person}.${spelling}`
  })
}

describe('one person', () => {
  test('in many spellings', () => {
    expect(numbers('Petra Klein', 'Klein', 'P. Klein', 'KLEIN, PETRA', 'petra klein', 'Petra')).toEqual(['1.1', '1.2', '1.3', '1.4', '1.5', '1.6'])
    expect(numbers('Klein', 'Petra Klein', 'Petra Maria Klein', 'P. M. Klein')).toEqual(['1.1', '1.2', '1.3', '1.4'])
    expect(numbers('Karl-Heinz Müller', 'Mueller')).toEqual(['1.1', '2.1'])
    expect(numbers('Étienne de la Tour', 'Etienne Tour', 'M. de la Tour'.slice(3))).toEqual(['1.1', '1.2', '1.3'])
    expect(numbers("Siobhan O'Malley", "O'Malley")).toEqual(['1.1', '1.2'])
    expect(numbers('Анна Иванова', 'Иванова')).toEqual(['1.1', '1.2'])
  })

  test('with the ending that says whose something is, before and after the name alone', () => {
    const numbers = (...names: string[]) => names.map((name) => personOf(one(name)).person)
    let people = new People([], 0)
    const one = (name: string) => people.numberFor(name).number
    expect(numbers('Kim Schneider', 'Kim Schneiders', 'Schneiders', "Schneider's", 'Kim Schneider’s', 'Schneider')).toEqual([1, 1, 1, 1, 1, 1])
    people = new People([], 0)
    expect(numbers('Kim Schneiders', 'Kim Schneider', 'Schneider')).toEqual([1, 1, 1])
    people = new People([], 0)
    expect(numbers('Hans', "Hans'", 'Kim', 'Kims')).toEqual([1, 1, 2, 2])
    people = new People([], 0)
    // a first name with an `s` is another person's family name, and `Voss` is not the genitive of `Vos`
    expect(numbers('Peter Klein', 'Peters', 'Anna Vos', 'Anna Voss')).toEqual([1, 2, 3, 4])
    people = new People([], 0)
    // two of that name: nobody can say whose it is
    expect(numbers('Kim Schneider', 'Lea Schneider', 'Schneiders')).toEqual([1, 2, 3])
  })
  test('mother and daughter are two, and `Klein` alone then is nobody known', () => {
    expect(numbers('Petra Klein', 'Hanna Klein', 'Klein', 'H. Klein')).toEqual(['1.1', '2.1', '3.1', '2.2'])
  })

  test('a first name does not join two people', () => {
    expect(numbers('Klein', 'Petra Klein', 'Petra Rose', 'Petra')).toEqual(['1.1', '1.2', '2.1', '3.1'])
  })

  test('an initial alone is nobody', () => {
    expect(numbers('Petra Klein', 'P. K.', 'K.')).toEqual(['1.1', '2.1', '3.1'])
    expect(numbers('P. Klein', 'Paul Klein', 'Petra Klein')).toEqual(['1.1', '1.2', '2.1'])
  })
})

describe('what the case knows already', () => {
  test('goes on where it was, also when the names are gone', () => {
    expect(new People([{ number: numberOfPerson(4, 2), value: 'Petra Klein' }], 4).numberFor('Klein')).toEqual({ number: numberOfPerson(4, 3), last: 4 })
    expect(new People([], 7).numberFor('Klein')).toEqual({ number: numberOfPerson(8, 1), last: 8 })
  })

  test('nobody is taken for a person whose name cannot be read here', () => {
    const people = new People([{ number: numberOfPerson(1, 1), value: null }, { number: numberOfPerson(1, 2), value: 'Petra Klein' }], 1)
    expect(people.numberFor('Klein')).toEqual({ number: numberOfPerson(2, 1), last: 2 })
  })

  test('a person has at most a thousand spellings', () => {
    const people = new People([{ number: numberOfPerson(1, 1000), value: 'Petra Klein' }], 1)
    expect(people.numberFor('Klein')).toEqual({ number: numberOfPerson(2, 1), last: 2 })
    expect(personOf(numberOfPerson(1, 1000))).toEqual({ person: 1, spelling: 1000 })
  })
})

test('a list of 20,000 people takes no time that anybody notices', () => {
  const people = new People([], 0)
  const since = performance.now()
  for (let i = 0; i < 20_000; i++) people.numberFor(`${String.fromCharCode(65 + (i % 26))}nna${i} Klein`)
  expect(performance.now() - since).toBeLessThan(2_000)
})
