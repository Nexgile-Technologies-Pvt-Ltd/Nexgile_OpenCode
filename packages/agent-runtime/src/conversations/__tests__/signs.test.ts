import { describe, expect, it } from 'bun:test'
import { asksAgain, signOf, wantsPerson } from '../signs.ts'

describe('the same question once more', () => {
  const answer = 'The trip is paid within ten days.'
  const again = (now: string, before: string, said = answer) => asksAgain(now, before, said)
  it('is the same with some words more or fewer, and in other signs', () => {
    expect(again('What does the trip to Rome cost?', 'What does the trip to Rome cost')).toBe(true)
    expect(again('I asked: what does the trip to Rome cost?!', 'What does the trip to Rome cost?')).toBe(true)
    expect(again('the trip to Rome', 'What does the trip to Rome cost?')).toBe(true)
    expect(again('WAS KOSTET DIE REISE NACH KÖLN', 'Was kostet die Reise nach Köln?')).toBe(true)
    expect(again('返品はどうすればいいですか', '返品はどうすればいいですか？')).toBe(true)
  })
  it('is another one with another name or number, or with much more in it', () => {
    expect(again('What does the trip to Oslo cost?', 'What does the trip to Rome cost?')).toBe(false)
    expect(again('Cancel order 4711 and 4712', 'Cancel order 4711')).toBe(false)
    expect(again('What does the trip to Rome cost when three of us go there by train and stay for two nights?', 'What does the trip to Rome cost?')).toBe(false)
    expect(again('Thank you.', 'Thank you.')).toBe(false)
    expect(again('And then?', 'What does the trip to Rome cost?')).toBe(false)
    expect(again('', '')).toBe(false)
  })
  it('is none when the program has asked something', () => {
    expect(again('Yes, book the train.', 'Yes, book the train.', 'Shall I book the seat, too?')).toBe(false)
    expect(again('Yes, book the train.', 'Yes, book the train.', 'Shall I book it? (“yes” or “no?”)')).toBe(false)
    expect(again('Yes, book the train.', 'Yes, book the train.', 'It is booked.')).toBe(true)
  })
})

describe('somebody who wants a person', () => {
  it('is understood in six languages', () => {
    for (const text of [
      'I want to talk to a real person.', 'Can I speak with someone, please', 'connect me to a colleague', 'Put me through to your team!', 'Are you a human being?', 'Ich möchte mit einem Menschen sprechen.', 'Bitte mit jemandem verbinden', 'Kann ich mit einer Mitarbeiterin telefonieren?', 'Ich will einen echten Menschen!',
      'Je voudrais parler à quelqu’un.', 'parler avec un conseiller', 'Quiero hablar con una persona', 'Vorrei parlare con un operatore', 'Ik wil iemand spreken, met een medewerker praten',
    ]) expect({ text, wants: wantsPerson(text) }).toEqual({ text, wants: true })
  })
  it('is not everybody who speaks of people', () => {
    for (const text of ['Who is the person in charge of trips?', 'Send it to a colleague.', 'Welche Person hat das genehmigt?', 'The team is in Rome.', 'Une personne voyage avec moi.', 'Hablo de una persona', 'Speak up, please.', '']) expect({ text, wants: wantsPerson(text) }).toEqual({ text, wants: false })
  })
})

describe('what a message says of the answer before it', () => {
  const before = { said: 'What does the trip to Rome cost?', answer: 'I do not know.' }
  it('is one of two signs, or nothing', () => {
    expect(signOf('What does the trip to Rome cost?', before)).toBe('asked_again')
    expect(signOf('I want to talk to a person.', before)).toBe('handed_over')
    expect(signOf('And the trip to Oslo?', before)).toBeNull()
  })
  it('is nothing without an answer before it', () => {
    expect(signOf('I want to talk to a person.', null)).toBeNull()
    expect(signOf('What does the trip to Rome cost?', { ...before, answer: '' })).toBeNull()
  })
  it('takes no time with a long message', () => {
    const long = 'Kann ich mit einem echten '.repeat(20_000)
    const at = performance.now()
    signOf(long, { said: long, answer: 'No.' })
    expect(performance.now() - at).toBeLessThan(500)
  })
})
