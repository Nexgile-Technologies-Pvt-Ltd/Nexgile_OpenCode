import { describe, expect, test } from 'bun:test'
import { draftOf, draftOfTool, fieldsOfTool, type Join, joinOf, type Offered, type OfferedTool, placeInForm, typedFor, valueIn } from '../join.ts'

const digest = (of: string): string => `sha256:${of.repeat(64)}`
const field = (name: string, more: Partial<OfferedTool['fields'][number]> = {}) => ({ name, description: null, isRequired: false, kinds: ['string'], choices: null, ...more })
const tool = (name: string, of: string, fields: OfferedTool['fields']): OfferedTool => ({ name, title: null, description: null, digest: digest(of), problem: null, fields })
const TOOLS = [
  tool('add', 'a', [field('content', { isRequired: true }), field('user'), field('infer', { kinds: ['boolean'] }), field('metadata', { kinds: ['object'] })]),
  tool('all', 'b', [field('user'), field('limit', { kinds: ['integer'] })]),
  tool('drop', 'c', [field('id', { isRequired: true, kinds: ['integer', 'string'] })]),
  tool('search', 'd', [field('q', { isRequired: true })]),
]
const PROPOSAL = {
  write: { tool: 'add', digest: digest('a'), give: { content: '{text}', user: '{owner}', infer: false, metadata: { of: '{area}' } } },
  list: { tool: 'all', digest: digest('b'), give: { limit: '{most}' } },
  delete: { tool: 'drop', digest: digest('c'), give: { id: '{id}' } },
  find: { tool: 'search', digest: digest('d'), give: { q: '{question}' } },
}
const offered = { tools: TOOLS, proposal: PROPOSAL } as unknown as Offered

describe('what somebody types for a field', () => {
  test.each([
    ['{owner}', ['integer'], '{owner}'], ['12', ['integer'], 12], ['12', ['number'], 12], ['12', ['string'], '12'], ['12', ['string', 'integer'], 12], ['12', [], 12], ['1.5', ['integer'], undefined],
    ['false', ['boolean'], false], ['no', ['boolean'], undefined], [' a text ', ['string'], 'a text'], ['of {owner}', ['string', 'null'], 'of {owner}'], ['null', ['string', 'null'], null],
    ['["{text}"]', ['array'], ['{text}']], ['{"a":"{area}"}', ['object'], { a: '{area}' }], ['{"a":', ['object'], undefined], ['"12"', ['string', 'integer'], '12'], ['', ['array'], undefined],
  ] as const)('%p for %p', (typed, kinds, value) => {
    expect(valueIn(typed, kinds)).toEqual(value as never)
  })

  test('and what is there already comes back as it was', () => {
    for (const kinds of [[], ['string'], ['string', 'integer'], ['object', 'array', 'boolean', 'number', 'null', 'string']]) {
      for (const value of ['{owner}', 'a text', '12', 'null', '"quoted"', '{"a":1}', 'true', ' a space', ...(kinds.length === 1 ? [] : [12]), ...(kinds.length === 0 || kinds.length > 2 ? [null, true, ['{text}'], { a: { b: '{area}' } }] : [])]) {
        const typed = typedFor(value, kinds)
        // a field that takes texts alone has no other way to say one with a space before it
        if (value === ' a space' && kinds.length === 1) continue
        if (kinds.length === 1 && typed !== value) throw new Error(`"${String(value)}" is typed as ${typed}`)
        expect([kinds, valueIn(typed, kinds)]).toEqual([kinds, value])
      }
    }
  })
})

describe('the form', () => {
  test('begins with the proposal and gives it back as it was', () => {
    const draft = draftOf(offered, null)
    expect(draft.write).toEqual({ tool: 'add', give: { content: '{text}', user: '{owner}', infer: 'false', metadata: '{"of":"{area}"}' }, at: {} })
    expect([draft.change, draft.forget]).toEqual([{ tool: '', give: {}, at: {} }, { tool: '', give: {}, at: {} }])
    const { join, wrong } = joinOf(draft, TOOLS)
    expect([join, wrong.size]).toEqual([PROPOSAL as unknown as Join, 0])
  })

  test('begins with what is joined already, except where the tool is another one now', () => {
    const known = { ...PROPOSAL, write: { ...PROPOSAL.write, give: { content: '{text}', user: 'one-for-all' } }, list: { ...PROPOSAL.list, digest: digest('9'), entries: 'old' }, find: undefined } as unknown as Join
    const draft = draftOf(offered, known)
    expect(draft.write.give).toEqual({ content: '{text}', user: 'one-for-all' })
    expect(draft.list).toEqual({ tool: 'all', give: { limit: '{most}' }, at: {} })
    // it was left out on purpose
    expect(draft.find.tool).toBe('')
    expect(draftOf(offered, { ...PROPOSAL, list: { ...PROPOSAL.list, entries: 'items', from: 0 } } as unknown as Join).list.at).toEqual({ entries: 'items', from: '0' })
  })

  test('with another tool nothing of the one before holds, and its own proposal comes back with it', () => {
    expect(draftOfTool('write', 'search', offered, null)).toEqual({ tool: 'search', give: {}, at: {} })
    expect(draftOfTool('write', 'add', offered, null).give.content).toBe('{text}')
    expect(draftOfTool('find', '', offered, null)).toEqual({ tool: '', give: {}, at: {} })
  })

  test('says everything that is missing or cannot be read', () => {
    const draft = draftOf(offered, null)
    const { wrong, join } = joinOf({
      ...draft, list: { ...draft.list, give: { limit: 'many' }, at: { entries: ' items ', from: '2' } }, delete: { tool: '', give: {}, at: {} }, find: { tool: 'search', give: { q: ' ' }, at: { likeness: '' } }, write: { ...draft.write, give: { ...draft.write.give, colour: 'red' } },
    }, TOOLS)
    expect([...wrong]).toEqual([
      ['list.give.limit', 'memoryService.join.field.otherKind'], ['list.at.from', 'memoryService.join.from.wrong'], ['delete.tool', 'memoryService.join.tool.missing'], ['find.give.q', 'memoryService.join.field.missing'],
    ])
    expect(join.list).toMatchObject({ entries: 'items' })
    // the tool has no such field, so it stays to be seen and the Runtime says it
    expect(join.write!.give.colour).toBe('red')
    expect(fieldsOfTool(TOOLS[3]!, { tool: 'search', give: { colour: 'red', gone: ' ' }, at: {} }).map(({ name }) => name)).toEqual(['q', 'colour'])
  })

  test('finds the field that the Runtime names', () => {
    const draft = draftOf(offered, null)
    const at = (name: string): string | null => placeInForm(name, draft)
    expect([at('join.write.give.user'), at('value.join.write.give.metadata.of.0'), at('join.write.give.colour'), at('join.list.entries'), at('value.join.delete'), at('join.list.tool'), at('join.nothing'), at('address'), at('value.join')]).toEqual([
      'write.give.user', 'write.give.metadata', 'write.give.colour', 'list.at.entries', 'delete.tool', 'list.tool', null, null, null,
    ])
  })
})
