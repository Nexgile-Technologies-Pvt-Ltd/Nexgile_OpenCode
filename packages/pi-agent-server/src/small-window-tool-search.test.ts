import { describe, expect, it } from 'bun:test'
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { createSizedToolSearchExtension, toolsThatFit } from './small-window-tool-search.ts'

const LABELS = ['labels', 'labels_of_chat', 'labels_of_team', 'labels_of_page', 'labels_of_task'] as const

/** Pi's side of an extension: `read` is declared, five tools about labels (`size` characters each) and `depot_lamp` are deferred. */
function fakePi(size: number) {
  const deferred = [...LABELS.map(name => ({ name: `mcp__session__${name}`, description: `Set the labels. ${'x'.repeat(size)}` })), { name: 'mcp__session__depot_lamp', description: 'Read a lamp of the depot' }]
  const all = [
    { name: 'read', description: 'Read a file', parameters: { type: 'object', properties: {} }, exposure: 'direct' },
    ...deferred.map(tool => ({ ...tool, parameters: { type: 'object', properties: {} }, exposure: 'deferred' })),
  ]
  let active = ['read']
  let search: Parameters<ExtensionAPI['registerTool']>[0] | undefined
  const pi = {
    registerTool: (definition: Parameters<ExtensionAPI['registerTool']>[0]) => { search = definition },
    getAllTools: () => all,
    getActiveTools: () => active,
    setActiveTools: (names: string[]) => { active = names },
  } as unknown as ExtensionAPI
  createSizedToolSearchExtension()(pi)
  return {
    active: () => active,
    async search(params: { query: string; limit?: number }, contextWindow: number | undefined) {
      const result = await search!.execute('call-1', params, undefined, undefined, { model: contextWindow ? { contextWindow } : undefined } as never)
      return (result.content[0] as { text: string }).text
    },
  }
}

describe('toolsThatFit', () => {
  const tool = (name: string, tokens: number) => ({ name, tokens })

  it('always loads the best match, then what fits, and the tools found first give way first', () => {
    expect(toolsThatFit([tool('best', 5_000), tool('second', 100)], [tool('old', 10)], 4_000)).toEqual({ loaded: ['best'], kept: [], unloaded: ['old'] })
    expect(toolsThatFit([tool('best', 1_000), tool('large', 3_500), tool('small', 500)], [tool('first', 2_000), tool('newer', 2_000)], 4_000))
      .toEqual({ loaded: ['best', 'small'], kept: ['newer'], unloaded: ['first'] })
  })
})

describe('tool_search with a small context window (#1258)', () => {
  it('loads at most three tools of a search, whatever limit the model asks for', async () => {
    for (const limit of [undefined, 8]) {
      const pi = fakePi(10)
      const text = await pi.search({ query: 'labels', ...(limit ? { limit } : {}) }, 32_000)
      expect(text).toStartWith('Loaded 3 tools. They are available from your next call:\n- mcp__session__labels')
      expect(pi.active()).toHaveLength(4)
      expect(pi.active()[0]).toBe('read')
    }
  })

  it('keeps the found tools within an eighth of the window and says which it unloaded', async () => {
    const pi = fakePi(8_000) // about 2,000 tokens a tool; an eighth of 32,000 is 4,000
    await pi.search({ query: 'lamp of the depot' }, 32_000)
    expect(pi.active()).toContain('mcp__session__depot_lamp')
    const first = await pi.search({ query: 'labels' }, 32_000)
    expect(first).toStartWith('Loaded 1 tool.')
    const loaded = pi.active().find(name => name.includes('labels'))!
    const second = await pi.search({ query: 'labels' }, 32_000)
    expect(second).toContain(`Unloaded to make room (search again when you need one): ${loaded}`)
    expect(pi.active().filter(name => name.includes('labels'))).toHaveLength(1)
    // The small one still fits
    expect(pi.active()).toContain('mcp__session__depot_lamp')
    expect(pi.active()).toContain('read')
  })

  it('leaves the search of a larger window, or of an unknown one, to Pi', async () => {
    for (const window of [128_000, undefined]) {
      const pi = fakePi(8_000)
      expect(await pi.search({ query: 'labels' }, window)).toStartWith('Loaded 5 tools.')
      expect(pi.active()).toHaveLength(6)
    }
  })

  it('says when nothing matches', async () => {
    const pi = fakePi(10)
    expect(await pi.search({ query: 'zebra' }, 32_000)).toBe('No matching tools found.')
    expect(pi.active()).toEqual(['read'])
  })
})
