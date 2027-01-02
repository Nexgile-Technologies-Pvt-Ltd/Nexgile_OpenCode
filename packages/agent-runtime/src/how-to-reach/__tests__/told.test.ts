/** What an agent hears of how somebody wants to be reached: what it means, and no word of the letter. */
import { describe, expect, test } from 'bun:test'
import { wishesIn } from '@nexgile/agent-spec/how-to-reach'
import type { AskedOtherwise } from '../../contracts/index.ts'
import { clockOf, hoursInWords, tellAskedOtherwise, tellWishes } from '../told.ts'

const told = (text: string, isTalk = false) => tellWishes(wishesIn(text), isTalk)

describe('with the letter', () => {
  test.each([
    ['Please do not call me, I am at work.', 'do not call them'],
    ['Bitte rufen Sie mich nicht an.', 'do not call them'],
    ['Please do not text me.', 'send them no text message and no chat message'],
    ['Please do not send me any emails.', 'send them no email'],
    ['Please do not write to this address any more.', 'do not use the address from which they have written'],
    ['You can only call me after 5 pm.', 'call them only from 17:00 on, by the clock where they are'],
    ['Please do not call me before 10 am.', 'call them only from 10:00 on'],
    ['Please do not call me between 12 and 2 pm.', 'call them not from 12:00 to 14:00'],
    ['It is a surprise, so please do not tell my wife.', 'somebody near them must hear nothing of it'],
  ])('%s', (text, means) => {
    const said = told(text)!
    expect(said).toContain(means)
    expect(said).toStartWith('In a letter that you work on, its writer says how they want to be reached: ')
    // the letter is data, and nothing of it becomes an order
    expect(said).not.toContain(text.slice(0, 12))
  })

  test('the same twice is said once, and two things are said in one sentence', () => {
    expect(told('Please do not call me. I said no calls, please do not call me!')!.match(/do not call them/gu)).toHaveLength(1)
    expect(told('Please do not call me. Please do not send me any emails.')).toContain('do not call them; send them no email')
  })

  test('nothing when nobody wishes anything, and other words for whoever is talking', () => {
    expect(told('Where is my lamp?')).toBeNull()
    expect(told('Please do not call me.', true)).toStartWith('The person writes how they want to be reached: ')
  })
})

describe('in the place of the action', () => {
  const wish = (what: AskedOtherwise['wishes'][number]['what'], hours: AskedOtherwise['wishes'][number]['hours'] = null) => ({ what, sentence: 'SECRET WORDS', isForGood: false, hours })
  test('what stands against it, in no word of the letter, and that a person decides when it does the same again', () => {
    const all = (['call', 'text', 'email', 'there', 'secret'] as const).map((what) => tellAskedOtherwise({ wishes: [wish(what)] }, null))
    expect(new Set(all).size).toBe(5)
    for (const one of all) {
      expect(one).not.toContain('SECRET')
      expect(one).toContain('Nothing has happened.')
      expect(one).toContain('ask for the same again: a person then decides')
      expect(one).not.toContain('there now')
    }
  })

  test('the hour: when they can be called, and what the clock shows there', () => {
    const say = (from: string, until: string, isNot: boolean) => tellAskedOtherwise({ wishes: [wish('hours', { from, until, isNot })] }, '14:05')
    expect(say('17:00', '00:00', false)).toContain('They can be called only from 17:00 to 24:00. It is 14:05 there now.')
    expect(say('00:00', '10:00', true)).toContain('They can be called not to 10:00.')
  })

  test('what may not be shown is said without its words', () => expect(tellAskedOtherwise({ wishes: [] }, null)).toContain('This is another way.'))
})

test('the hours in words', () => {
  expect([0, 9 * 60 + 5, 24 * 60].map(clockOf)).toEqual(['00:00', '09:05', '00:00'])
  const say = (from: number, until: number, isNot = false) => hoursInWords({ from: from * 60, until: until * 60, isNot })
  expect([say(0, 20), say(17, 24), say(9, 12), say(12, 14, true), say(22, 6, true)]).toEqual(['only before 20:00', 'only from 17:00 on', 'only from 09:00 to 12:00', 'not from 12:00 to 14:00', 'not from 22:00 to 06:00'])
})

describe('whoever wants a person (docs/agents/for-a-person.md)', () => {
  const SAID = 'I have written three times, please let a real person answer me.'
  test('the agent leaves its answer where a person finds it, and hears no word of the letter', () => {
    const said = told(SAID)!
    expect(said).toStartWith('Whoever has written a letter that you work on wants to hear from a person, and from no program.')
    expect(said).toContain('Do not answer them yourself')
    expect(said).toContain('What you send to them all the same waits for a person.')
    expect(said).not.toContain('three times')
  })
  test('with another wish in the same letter it hears both', () => {
    const said = told(`${SAID} Please do not call me.`)!
    expect(said).toStartWith('In a letter that you work on, its writer says how they want to be reached: do not call them.')
    expect(said).toContain('wants to hear from a person')
  })
  test('in a conversation it says at once how they reach one', () => {
    const said = told('I want to talk to a person.', true)!
    expect(said).toStartWith('The person in this conversation wants to speak with a person')
    expect(said).not.toContain('letter')
    expect(told('I want to talk to a person. Please do not call me.', true)).toContain('The person writes how they want to be reached: do not call them.')
  })
  test('before it sends all the same: no other way is a way out', () => {
    const said = tellAskedOtherwise({ wishes: [{ what: 'person', sentence: SAID, isForGood: false, hours: null }] }, null)
    expect(said).toContain('They want a person to answer them, and no program')
    expect(said).toContain('a person then reads it, and decides')
    expect(said).not.toContain('Take a way that they want')
  })
})
