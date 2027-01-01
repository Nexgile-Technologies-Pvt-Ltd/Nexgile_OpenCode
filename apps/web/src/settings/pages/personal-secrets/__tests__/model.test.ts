/** CTL-8: the form of what an organisation says to secrets of one person. */
import { describe, expect, test } from 'bun:test'
import { DEFAULT_PERSONAL_SECRET_RULES, PERSONAL_SECRET_LIMITS, PERSONAL_SECRET_STATES, SetPersonalSecretRulesBody } from '@nexgile/platform-client'
import { bodyOf, formOf, isSame, namesFault, patternsOf, stateKey } from '../model'

const RULES = { ...DEFAULT_PERSONAL_SECRET_RULES, names: ['DEV_*', 'TEST_?'], version: 4 }

describe('the rules', () => {
  test('one name in each line, each once, however it is written', () => {
    expect(patternsOf(' DEV_* \n\nTEST_?, DEV_*;X\n')).toEqual(['DEV_*', 'TEST_?', 'X'])
    const form = formOf(RULES)
    expect([form.names, isSame(form, RULES), isSame({ ...form, names: 'DEV_*,TEST_?\n' }, RULES)]).toEqual(['DEV_*\nTEST_?', true, true])
    expect([isSame({ ...form, allowed: false }, RULES), isSame({ ...form, wins: 'organization' }, RULES), isSame({ ...form, names: '' }, RULES)]).toEqual([false, false, false])
    const body = bodyOf({ ...form, wins: 'organization' }, 4)
    expect([body, SetPersonalSecretRulesBody.safeParse(body).success]).toEqual([{ allowed: true, names: ['DEV_*', 'TEST_?'], wins: 'organization', expectedVersion: 4 }, true])
  })

  test('what the platform would refuse is said before it goes out', () => {
    expect([namesFault(''), namesFault('DEV_*')]).toEqual([null, null])
    for (const names of ['dev-*', 'A B', 'X'.repeat(PERSONAL_SECRET_LIMITS.patternChars + 1), Array.from({ length: PERSONAL_SECRET_LIMITS.patterns + 1 }, (_, i) => `N${i}`).join('\n')]) expect(namesFault(names)?.key).toBe('web.settings.ownSecrets.namesFault')
  })

  test('every state but the one that counts has words', () => {
    expect(PERSONAL_SECRET_STATES.filter((state) => stateKey(state) === null)).toEqual(['counts'])
  })
})
