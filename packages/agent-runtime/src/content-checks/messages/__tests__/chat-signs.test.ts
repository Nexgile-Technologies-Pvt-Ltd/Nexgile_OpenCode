/** CTL-13: the signs of the chat without a workspace, whose history comes with each message. */
import { describe, expect, test } from 'bun:test'
import { checkText, type MeaningFinder, readyCheck, type RuleHere, SignsOfChat } from '../index.ts'

const NONE = { find: () => Promise.reject(new Error('no meaning is looked for here')), close: () => Promise.resolve() } as unknown as MeaningFinder
const RULES: RuleHere[] = [
  { id: 'e', name: 'Mail', what: { kind: 'personal', kinds: ['email'] }, then: 'hide' },
  { id: 'w', name: 'Words', what: { kind: 'words', words: ['Blue Heron', 'Red Fox'] }, then: 'hide' },
]
const say = async (secret: string, history: string[], text: string) =>
  (await checkText(text, readyCheck(RULES), { signs: new SignsOfChat(secret, history), meanings: NONE, isGiven: true, askSubjects: null, askService: () => Promise.reject(new Error('nobody is asked')) })).text

describe('the signs of a chat that comes with its history', () => {
  test('are the same for the same value in each message, and count on for the others', async () => {
    const history = [await say('one', [], 'anna@example.com about Blue Heron')]
    expect(history[0]).toMatch(/^\[email 1 [a-z]{5}\] about \[own 1 [a-z]{5}\]$/)
    const [anna, heron] = history[0]!.split(' about ')
    history.push(await say('one', history, 'carl@example.com and ANNA@example.com, about Red Fox'))
    const [carl, again, fox] = history[1]!.split(/ and |, about /)
    expect([again, carl!.startsWith('[email 2 '), fox!.startsWith('[own 2 ')]).toEqual([anna, true, true])
    expect(await say('one', history, 'carl@example.com, Blue Heron')).toBe(`${carl}, ${heron}`)
    // what stands there as a sign stays one
    expect(await say('one', history, `Write to ${carl}`)).toBe(`Write to ${carl}`)
  })

  test('give a value back to whoever let it through, for this message alone', async () => {
    const rules: RuleHere[] = [{ ...RULES[0]!, then: 'ask' }, RULES[1]!]
    const ask = (history: string[], through: string[]) => checkText('anna@example.com, Blue Heron', readyCheck(rules), {
      signs: new SignsOfChat('one', history), meanings: NONE, isGiven: true, askSubjects: null, askService: () => Promise.reject(new Error('nobody is asked')), isLetThrough: (key) => through.includes(key),
    })
    const { asked, passed } = await ask([], [])
    expect([asked, passed]).toEqual([['email:anna@example.com'], []])
    expect(await ask([], asked)).toMatchObject({ then: 'hide', text: expect.stringMatching(/^anna@example\.com, \[own 1 /), passed: [{ rule: 'e', name: 'Mail', kind: 'email', count: 1 }] })
  })

  test('say nothing of the value to whoever does not have the secret of the chat', async () => {
    const [one, two] = [await say('one', [], 'anna@example.com'), await say('two', [], 'anna@example.com')]
    expect(one).not.toBe(two)
    // a sign that somebody typed is no sign of a value, and takes no number from one
    expect(await say('one', ['[email 1 bcdfg] [email 7 zzzzz]'], 'anna@example.com')).toBe(one.replace('1', '8'))
  })
})
