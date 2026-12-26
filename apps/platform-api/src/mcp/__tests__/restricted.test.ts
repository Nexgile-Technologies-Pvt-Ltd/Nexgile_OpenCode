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

  test('a tool that reads without its list waits only with it', () => {
    // which of them can be called without what it proposes
    const lists: Partial<Record<SpecsMcpToolName, string>> = {
      propose_difference_reasons: 'reasons', propose_cutover: 'steps', propose_closing: 'points', propose_merge: 'rows',
      propose_question_sets: 'sets', propose_goal_links: 'links', suggest_from_copy: 'suggest', check_platform_upgrade: 'findings',
    }
    for (const [name, list] of Object.entries(lists) as Array<[SpecsMcpToolName, string]>) {
      const rule = RESTRICTED_TOOL_RULES[name]
      if (typeof rule !== 'function') throw new Error(`${name}: a rule by its input`)
      expect([name, rule({ plan: 'Shop to new shop' }), rule({ [list]: [] }), rule({ [list]: [{}] })]).toEqual([name, false, false, true])
    }
    // the next tool of that kind: its description begins with what it does without the list
    const reads = (Object.keys(SPECS_MCP_TOOLS) as SpecsMcpToolName[]).filter((name) => SPECS_MCP_TOOLS[name].access === 'write' && /^Without /.test(SPECS_MCP_TOOLS[name].description))
    expect(reads.filter((name) => typeof RESTRICTED_TOOL_RULES[name] !== 'function')).toEqual([])
  })
})

test('the agent is told how many people may read it, and no name of a file', () => {
  expect(restrictedWords(said())).toBe('a knowledge file that only 5 of the 23 people of this project may read')
  expect(restrictedWords(said({ files: 3, readers: 0 }))).toBe('3 knowledge files that only 0 of the 23 people of this project may read')
  expect(restrictedWords(said({ limited: false, readers: null }))).toBe('a knowledge file with a confidentiality label')
  expect(restrictedWords(said({ readers: null }))).toBe('a knowledge file that not everybody of this project may read')
})
