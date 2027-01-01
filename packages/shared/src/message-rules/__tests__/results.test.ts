/** CTL-13 (#2393): which texts of an answer are looked at, and where they come from. What the rules do with them: `apps/cloud-runner/src/message-rules/__tests__/in-chats.test.ts`. */
import { afterEach, describe, expect, test } from 'bun:test'
import { aboutCall, isSourceTool, keptUnderRules, type LookedAt, type MessageRulesInForce, placeOfTool, resultUnderRules, setMessageRules, type TextFrom } from '../index.ts'
import { textsOf, withTexts } from '../results.ts'

afterEach(() => setMessageRules(null))

const looks: Array<{ texts: readonly string[]; from: TextFrom }> = []
/** Every word BIRD is hidden. */
const rules = (over: Partial<MessageRulesInForce> = {}) => {
  looks.length = 0
  const done = new Set<string>()
  setMessageRules((id) => (id === 'without' ? null : ({
    look: async (_: string, texts: readonly string[], from: TextFrom): Promise<LookedAt[]> => {
      looks.push({ texts, from })
      return texts.map((text) => ({ then: text.includes('BIRD') ? 'hide' : 'pass', text: text.replaceAll('BIRD', '[own 1 abcde]'), rules: [], asked: [] }))
    },
    contact: () => '',
    isDone: (_: string, of: string) => done.has(of),
    isDoneWith: (_: string, of: string) => { done.add(of) },
    ...over,
  }) as MessageRulesInForce))
}

describe('the texts of an answer', () => {
  test('are those at any depth, without what a program reads; everything else stays, and an answer without a find is the same object', async () => {
    rules()
    const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'BIRD' } }
    const answer = { content: [{ type: 'text', text: 'a BIRD' }, picture], structuredPatch: [{ lines: ['-BIRD', '+x'], oldStart: 3 }], isImage: false, none: null, taskId: 'BIRD', at: new Date(0) }
    const next = await resultUnderRules('one', { tool: 'Read', id: 'c' }, answer)
    expect(next).toEqual({ ...answer, content: [{ type: 'text', text: 'a [own 1 abcde]' }, picture], structuredPatch: [{ lines: ['-[own 1 abcde]', '+x'], oldStart: 3 }] })
    expect(next.content[1]).toBe(picture)
    expect(looks).toEqual([{ texts: ['a BIRD', '-BIRD', '+x'], from: { place: 'file', of: 'c' } }])
    const plain = { stdout: 'nothing', deep: [['x']] }
    expect(await resultUnderRules('one', { tool: 'Bash', id: 'c' }, plain)).toBe(plain)
    expect(withTexts(plain, textsOf(plain))).toBe(plain)
  })

  test('nobody looks at an answer without words, nor in a chat without rules', async () => {
    rules()
    expect(await resultUnderRules('one', { tool: 'Bash', id: 'c' }, { stdout: '', code: 0, line: '---' })).toEqual({ stdout: '', code: 0, line: '---' })
    expect(await resultUnderRules('without', { tool: 'Bash', id: 'c' }, 'BIRD')).toBe('BIRD')
    expect(looks).toEqual([])
  })

  test('what the chat keeps is not looked at a second time once the call is done', async () => {
    rules()
    expect(await keptUnderRules('one', { tool: 'Bash', id: 'c' }, 'BIRD')).toBe('[own 1 abcde]')
    const { messageRulesOf } = await import('../index.ts')
    messageRulesOf('one')!.isDoneWith('one', 'c')
    expect(await keptUnderRules('one', { tool: 'Bash', id: 'c' }, 'BIRD')).toBe('BIRD')
    expect(await keptUnderRules('without', { tool: 'Bash', id: 'd' }, 'BIRD')).toBe('BIRD')
  })
})

test('the place of a tool, and what a question says that it is about', () => {
  expect(['Read', 'Grep', 'Bash', 'TaskOutput', 'WebFetch', 'mcp__github__get_issue', 'api_jira', 'mcp__session__config_validate', 'mcp__craft-agents-docs__search', 'Agent'].map(placeOfTool)).toEqual(['file', 'file', 'command', 'command', 'source', 'source', 'source', 'other', 'other', 'other'])
  expect(['mcp__github__get_issue', 'mcp__session__x', 'api_jira', 'WebFetch'].map(isSourceTool)).toEqual([true, false, true, false])
  expect(aboutCall({ tool: 'Bash', id: 'c', input: { command: 'cat x', description: 'Shows x' } })).toBe('cat x')
  expect(aboutCall({ tool: 'mcp__github__get_issue', id: 'c', input: { number: 3 } })).toBe('github · get_issue')
  expect(aboutCall({ tool: 'Bash', id: 'c', input: { command: 'x'.repeat(999) } })).toHaveLength(300)
})
