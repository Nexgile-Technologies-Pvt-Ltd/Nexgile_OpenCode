/** SHW-4: what the pages of shared chats say. */
import { describe, expect, test } from 'bun:test'
import i18next from 'i18next'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { chatInWorkspacePath, dayWords, peopleWords, sharedProblem, stateWords, untilWords, whoWords } from '../shared-model'

const words = i18next.createInstance()
await words.init({ lng: 'en', keySeparator: false, resources: { en: { translation: en } }, interpolation: { escapeValue: false } })
const t = words.t
const NOW = new Date(2027, 0, 7, 12)
const person = (name: string | null, people: number | null = null) => ({ id: String(name), to: { userId: 'u' }, name, people, can: 'read' as const, until: null, givenBy: null, givenByName: null, givenAt: NOW.toISOString() })
const refusal = (status: number, code: string) => Object.assign(new Error(code), { status, code, details: {} })

describe('what the pages of shared chats say', () => {
  test('until when, with the year only when it is another one', () => {
    expect(dayWords(new Date(2027, 0, 13, 9).toISOString(), 'en', NOW)).toBe('January 13')
    expect(dayWords(new Date(2028, 0, 13, 9).toISOString(), 'en', NOW)).toBe('January 13, 2028')
    expect(untilWords(null, 'en', t, NOW)).toBe('no end')
    expect(untilWords(new Date(2027, 0, 13, 9).toISOString(), 'en', t, NOW)).toBe('until January 13')
  })

  test('with whom: people, groups with how many are in them, and somebody without a name', () => {
    expect([whoWords(person('Victor Viewer'), t), whoWords(person('Support', 6), t), whoWords(person('Alone', 1), t), whoWords(person('Empty', 0), t), whoWords(person(null), t), whoWords(person(''), t)])
      .toEqual(['Victor Viewer', 'Support (6 people)', 'Alone (1 person)', 'Empty (0 people)', 'Somebody without a name', 'Somebody without a name'])
    expect(whoWords(person('x'.repeat(200)), t).length).toBeLessThanOrEqual(60)
    // a name is never read as a pattern of the words around it
    expect(whoWords(person('{{count}} $t(cloud.sharedChat.asks)', 2), t)).toBe('{{count}} $t(cloud.sharedChat.asks) (2 people)')
  })

  test('everybody in one line: four, or the first three of more', () => {
    const names = ['Ann', 'Ben', 'Cem', 'Dina', 'Eli', 'Fay']
    expect(peopleWords(names.slice(0, 1).map((n) => person(n)), 'en', t)).toBe('Ann')
    expect(peopleWords(names.slice(0, 4).map((n) => person(n)), 'en', t)).toBe('Ann, Ben, Cem, and Dina')
    expect(peopleWords(names.map((n) => person(n)), 'en', t)).toBe('Ann, Ben, Cem, and 3 more')
  })

  test('what it does now: a question comes before the work', () => {
    const at = new Date().toISOString()
    expect(stateWords({ isWorking: true, isAsking: true, changedAt: at }, 'en', t)).toBe('Waits for an answer')
    expect(stateWords({ isWorking: true, isAsking: false, changedAt: at }, 'en', t)).toBe('Works now')
    expect(stateWords({ isWorking: false, isAsking: false, changedAt: at }, 'en', t)).toStartWith('Last change ')
  })

  test('the address of the chat in its workspace keeps every sign of its id', () => {
    const at = new URL(chatInWorkspacePath('acme', '01a2', 'chat 1&x=#?'), 'https://app.test')
    expect(at.pathname).toContain('01a2')
    expect([...at.searchParams.values()]).toEqual(['allSessions/session/chat 1&x=#?'])
    expect(at.hash).toBe('')
  })

  test('a chat that is not there is over for its reader; that the feature is off is something else', () => {
    expect(sharedProblem(refusal(404, 'not_found'))).toEqual({ key: 'cloud.sharedChat.problem.over' })
    expect(sharedProblem(refusal(404, 'feature_disabled')).key).not.toBe('cloud.sharedChat.problem.over')
    expect(sharedProblem(refusal(503, 'unavailable')).key).not.toBe('cloud.sharedChat.problem.over')
  })
})
