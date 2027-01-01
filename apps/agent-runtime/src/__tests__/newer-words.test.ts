import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { withNewerWords } from '../http/newer-words.ts'

const Key = z.object({ name: z.string(), role: z.enum(['operator', 'auditor']), state: z.enum(['open', 'over']).nullable(), at: z.iso.datetime() })
const List = z.object({ keys: z.array(Key), more: z.boolean() })
const AT = '2027-01-01T08:00:00Z'
const read = (schema: z.ZodType, value: unknown) => withNewerWords(schema, value, schema.safeParse(value).error!)

describe('a word that this version does not know', () => {
  test('stands in the answer as it was written, and everything else is as the form wants it', () => {
    const value = { keys: [{ name: 'a', role: 'operator', state: null, at: AT }, { name: 'b', role: 'night_watch', state: 'asleep', at: AT, hash: 'never' }], more: false }
    expect(read(List, value)).toEqual({
      answer: { keys: [{ name: 'a', role: 'operator', state: null, at: AT }, { name: 'b', role: 'night_watch', state: 'asleep', at: AT }], more: false },
      words: ['keys.role: night_watch', 'keys.state: asleep'],
    })
    expect(value.keys[1]).toMatchObject({ role: 'night_watch', hash: 'never' })
  })

  test('is found in one of several forms, and in a list of words', () => {
    const Way = z.object({ by: z.union([z.object({ is: z.literal('mail'), to: z.string() }), z.object({ is: z.enum(['call', 'text']), number: z.string() })]), days: z.array(z.enum(['mon', 'tue'])) })
    expect(read(Way, { by: { is: 'carrier-pigeon', number: '12' }, days: ['mon', 'sun'] })).toEqual({ answer: { by: { is: 'carrier-pigeon', number: '12' }, days: ['mon', 'sun'] }, words: ['by.is: carrier-pigeon', 'days: sun'] })
  })
})

test('a field that a strict form does not name stays here, and does not take the answer away', () => {
  const Round = z.object({ agents: z.array(z.strictObject({ agent: z.string(), state: z.enum(['open', 'over']) })) })
  expect(read(Round, { agents: [{ agent: 'a', state: 'open', team: 'x' }, { agent: 'b', state: 'asleep', team: 'y' }] })).toEqual({
    answer: { agents: [{ agent: 'a', state: 'open' }, { agent: 'b', state: 'asleep' }] }, words: ['agents.state: asleep', 'agents.team left out'],
  })
  expect(read(Round, { agents: [{ state: 'open', team: 'x' }] })).toBeNull()
})

test('everything else that does not have its form stays a mistake', () => {
  const key = { name: 'a', role: 'night_watch', state: null, at: AT }
  for (const wrong of [
    { keys: [{ ...key, name: 7 }], more: false },
    { keys: [{ ...key, at: 'today' }], more: false },
    { keys: [key] },
    { keys: [{ ...key, role: 7 }], more: false },
    { keys: [{ ...key, role: null }], more: false },
    { keys: [{ ...key, role: 'Something that somebody wrote' }], more: false },
    { keys: [{ ...key, role: '<b>' }], more: false },
  ]) expect([wrong, read(List, wrong)]).toEqual([wrong, null])
  expect(read(z.enum(['a', 'b']), 'c')).toBeNull()
  // the form makes something else of the word
  expect(read(z.object({ role: z.enum(['a', 'b']).transform((role) => role.toUpperCase()) }), { role: 'c' })).toBeNull()
  // without the word, another rule of the form does not hold
  expect(read(z.object({ role: z.enum(['a', 'b']) }).refine(() => false), { role: 'c' })).toBeNull()
})
