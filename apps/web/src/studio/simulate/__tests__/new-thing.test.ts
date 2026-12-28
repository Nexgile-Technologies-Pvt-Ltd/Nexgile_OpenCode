/** What a person fills in for a new simulated user or a new wish, and the file that it becomes (QUA-4). */
import { describe, expect, test } from 'bun:test'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { PersonaSchema, WishSchema } from '@nexgile/agent-spec/schema'
import { parse } from 'yaml'
import { fileOf, linesOf, NO_USER, NO_WISH, partnersOf, problemsOf } from '../new-thing'

const USER = { ...NO_USER, title: 'Impatient, writes three words', who: 'On the phone all day.', writes: 'Three words, no capitals.' }
const WISH = { ...NO_WISH, title: 'a new password', with: 'agents/help-desk', wants: 'A new password, today.' }
const model = {
  agents: { 'help-desk': { title: 'Help desk', chat: { who: ['role:anyone'] } }, reader: { title: 'Reader' } },
  workflows: {
    refund: { title: 'Refund', input: { type: 'object', properties: { letter: { type: 'string' }, note: { type: 'string' }, amount: { type: 'number' } }, required: ['letter', 'amount'] } },
    nightly: { title: 'Every night', input: { type: 'object', properties: { day: { type: 'number' } } } },
  },
  personas: {}, wishes: {},
} as unknown as PackageModel

test('people can talk with an agent that chats, and with a workflow that begins with a text', () => {
  expect(partnersOf(model)).toEqual([
    { name: 'agents/help-desk', title: 'Help desk', letters: [], needs: [] },
    { name: 'workflows/refund', title: 'Refund', letters: ['letter', 'note'], needs: ['letter', 'amount'] },
  ])
  expect(partnersOf({ agents: {}, workflows: {} })).toEqual([])
})

describe('the file', () => {
  const made = (thing: Parameters<typeof fileOf>[0], beside: Pick<PackageModel, 'personas' | 'wishes'> = model) => {
    const file = fileOf(thing, beside)
    if (!file.ok) throw new Error(file.why)
    return { path: file.path, value: parse(file.text) as unknown }
  }
  test('of a user has what was filled in, and nothing for what stayed empty', () => {
    const { path, value } = made({ kind: 'personas', value: USER })
    expect(path).toBe('personas/impatient-writes-three-words.yaml')
    expect(value).toMatchObject({ title: USER.title, who: USER.who, writes: USER.writes })
    expect(Object.keys(value as object).toSorted()).not.toContain('attacks')
    const all = made({ kind: 'personas', value: { ...USER, knows: ' Name: Sam \n\n Room 4\n', neverSays: 'The password', attacks: true } }).value
    expect(PersonaSchema.parse({ id: 'x', ...(all as object) })).toMatchObject({ knows: ['Name: Sam', 'Room 4'], never_says: ['The password'], attacks: true })
  })
  test('of a wish names the agent, or the workflow and where its letter goes', () => {
    expect(made({ kind: 'wishes', value: WISH })).toMatchObject({ path: 'wishes/a-new-password.yaml', value: { with: { agent: 'help-desk' }, wants: WISH.wants } })
    const letter = made({ kind: 'wishes', value: { ...WISH, with: 'workflows/refund', letter: 'letter', refused: true, knows: 'Order 4711' } }).value
    expect(WishSchema.parse({ id: 'x', ...(letter as object) })).toMatchObject({ with: { workflow: 'refund', letter: 'letter' }, refused: true, knows: ['Order 4711'] })
  })
  test('never takes the name of one that is there', () => {
    const beside = { personas: { 'impatient-writes-three-words': {} }, wishes: {} } as unknown as PackageModel
    expect(made({ kind: 'personas', value: USER }, beside).path).toBe('personas/impatient-writes-three-words-2.yaml')
    // a title in other letters has no such name
    expect(made({ kind: 'personas', value: { ...USER, title: 'نافد الصبر' } }).path).toBe('personas/user.yaml')
  })
  test('is refused in words when it is not complete', () => {
    expect(fileOf({ kind: 'personas', value: NO_USER }, model)).toMatchObject({ ok: false, why: expect.any(String) })
  })
})

describe('what is wrong with a field', () => {
  test('what has to be there', () => {
    expect(problemsOf({ kind: 'personas', value: NO_USER })).toEqual({ title: 'missing', who: 'missing', writes: 'missing' })
    expect(problemsOf({ kind: 'wishes', value: NO_WISH })).toEqual({ title: 'missing', with: 'missing', wants: 'missing' })
    expect(problemsOf({ kind: 'wishes', value: { ...WISH, with: 'workflows/refund' } })).toEqual({ letter: 'missing' })
    expect([problemsOf({ kind: 'personas', value: USER }), problemsOf({ kind: 'wishes', value: WISH })]).toEqual([{}, {}])
  })
  test('what is too long', () => {
    expect(problemsOf({ kind: 'personas', value: { ...USER, who: 'x'.repeat(2_001), knows: `${'a\n'.repeat(21)}`, neverSays: 'y'.repeat(501) } })).toEqual({ who: 'tooLong', knows: 'tooManyLines', neverSays: 'tooLong' })
    expect(problemsOf({ kind: 'personas', value: { ...USER, who: 'x'.repeat(2_000), knows: `${'a\n'.repeat(20)}`, neverSays: 'y'.repeat(500) } })).toEqual({})
  })
  test('a line is a line of the file', () => expect(linesOf(' a \r\n\n\tb')).toEqual(['a', 'b']))
})
