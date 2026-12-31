import { expect, test } from 'bun:test'
import { COWORK_MCP_TOOLS } from '@nexgile/platform-client/cowork-mcp-tools'
import sentences from '../../../../bench/cowork-tools/sentences.json'

/** The measurement of bench/cowork-tools is not run here: it needs a real model. That its sentences fit the tools of today is. */
test('the 20 sentences of the measurement ask for each tool, by names and arguments that there are', () => {
  expect(sentences).toHaveLength(20)
  expect([...new Set(sentences.map(({ tool }) => tool))].sort()).toEqual(Object.keys(COWORK_MCP_TOOLS).sort())
  for (const { says, tool, has } of sentences as Array<{ says: string; tool: keyof typeof COWORK_MCP_TOOLS; has?: object }>) {
    const known = Object.keys((COWORK_MCP_TOOLS[tool].input as unknown as { shape: object }).shape)
    expect([says, Object.keys(has ?? {}).filter((name) => !known.includes(name))]).toEqual([says, []])
  }
})
