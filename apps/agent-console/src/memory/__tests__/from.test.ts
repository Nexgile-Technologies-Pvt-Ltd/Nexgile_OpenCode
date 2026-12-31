import { describe, expect, test } from 'bun:test'
import { fromAsked, growthOf, nameOfWord, OF_PROGRAMS, wordOfAgent, wordOfSource } from '../from.ts'

const asked = (query: string) => fromAsked(new URLSearchParams(query))

describe('from whom the page shows entries', () => {
  test('everybody, all programs, all agents, one program and one agent', () => {
    expect(asked('')).toEqual({ from: '', which: {} })
    expect(asked('from=programs')).toEqual({ from: 'programs', which: { from: 'programs' } })
    expect(asked('from=agents')).toEqual({ from: 'agents', which: { from: 'agents' } })
    expect(asked('from=program%3ACRM')).toEqual({ from: 'program:CRM', which: { from: 'programs', source: 'CRM' } })
    expect(asked('from=agent%3Arefund%2Fletter-reader')).toEqual({ from: 'agent:refund/letter-reader', which: { package: 'refund', agent: 'letter-reader' } })
  })

  test('a name with every sign comes back out of the address as it went in', () => {
    for (const source of ['CRM: north / south', 'agent:a/b', 'programs', '100% & more', 'نظام', '<b>x</b>']) {
      const word = wordOfSource(source)
      expect(asked(new URLSearchParams({ from: word }).toString())).toEqual({ from: word, which: { from: 'programs', source } })
      expect(nameOfWord(word)).toBe(source)
    }
    const agent = { package: 'refund', agent: 'letter-reader' }
    expect(asked(new URLSearchParams({ from: wordOfAgent(agent) }).toString()).which).toEqual(agent)
    expect(nameOfWord(wordOfAgent(agent))).toBe('refund/letter-reader')
  })

  test('an older link names the agent alone, and the newer word goes first', () => {
    expect(asked('agent=refund/letter-reader')).toEqual({ from: 'agent:refund/letter-reader', which: { package: 'refund', agent: 'letter-reader' } })
    expect(asked('agent=refund/letter-reader&from=programs').which).toEqual({ from: 'programs' })
  })

  test('what asks for nothing that there is asks for everybody', () => {
    for (const from of ['x', 'program:', 'agent:', 'agent:refund', 'agent:/letter-reader', 'agent:a/b/c', 'Programs']) expect([from, asked(new URLSearchParams({ from }).toString())]).toEqual([from, { from: '', which: {} }])
    expect(asked('agent=refund')).toEqual({ from: '', which: {} })
  })

  test('the numbers beside the list are of the same ones', () => {
    expect([growthOf({ from: 'programs' }), growthOf({ from: 'programs', source: 'CRM' })]).toEqual([OF_PROGRAMS, OF_PROGRAMS])
    expect([growthOf({ package: 'refund', agent: 'letter-reader' }), growthOf({ from: 'agents' }), growthOf({})]).toEqual(['refund/letter-reader', '', ''])
  })
})
