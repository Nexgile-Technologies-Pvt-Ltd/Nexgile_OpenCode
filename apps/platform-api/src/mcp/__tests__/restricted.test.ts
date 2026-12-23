/** TRC-9: every tool that writes says whether its text waits for the person when it rests on a restricted file. */
import { describe, expect, test } from 'bun:test'
import { SPECS_MCP_TOOLS, type SpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import { RESTRICTED_TOOL_RULES, restrictedWords } from '../restricted.ts'

const said = (over: Partial<Parameters<typeof restrictedWords>[0]> = {}): Parameters<typeof restrictedWords>[0] => ({ files: 1, limited: true, readers: 5, people: 23, label: null, ...over })

describe('the rules of the tools', () => {
  test('name every tool that writes, and no other', () => {
    const writes = (Object.keys(SPECS_MCP_TOOLS) as SpecsMcpToolName[]).filter((name) => SPECS_MCP_TOOLS[name].access === 'write')
    // a new tool that writes: say in restricted.ts whether others read its text as soon as it is made
    expect(writes.filter((name) => !(name in RESTRICTED_TOOL_RULES))).toEqual([])
    expect((Object.keys(RESTRICTED_TOOL_RULES) as SpecsMcpToolName[]).filter((name) => !writes.includes(name))).toEqual([])
  })

  test('a change of a status waits only with a note', () => {
    const rule = RESTRICTED_TOOL_RULES.update_work_item_status
    if (typeof rule !== 'function') throw new Error('a rule by its input')
    expect(rule({ item: 'NEX-1', status: 'done' })).toBe(false)
    expect(rule({ item: 'NEX-1', status: 'done', note: 'As the contract says.' })).toBe(true)
  })
})

test('the agent is told how many people may read it, and no name of a file', () => {
  expect(restrictedWords(said())).toBe('a knowledge file that only 5 of the 23 people of this project may read')
  expect(restrictedWords(said({ files: 3, readers: 0 }))).toBe('3 knowledge files that only 0 of the 23 people of this project may read')
  expect(restrictedWords(said({ limited: false, readers: null }))).toBe('a knowledge file with a confidentiality label')
  expect(restrictedWords(said({ readers: null }))).toBe('a knowledge file that not everybody of this project may read')
})
