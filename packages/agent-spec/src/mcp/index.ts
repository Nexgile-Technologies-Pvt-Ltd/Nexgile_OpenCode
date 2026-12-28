/**
 * What the tools, texts and prompts of an MCP server are to a package: their definition, whether they can be used, and the digest that pins them.
 *
 * Whoever approves a tool and whoever calls it have to come to the same digest, so both take it from here. (docs/agents/mcp.md)
 */
export { MAX_TOOL_BYTES, readTool, toolDigest } from './tool.ts'
export type { HeaderParameter, PinnedTool, ReadTool, ToolDefinition } from './tool.ts'
export { TOOL_EFFECTS, toolEffect } from './effect.ts'
export type { ToolEffect } from './effect.ts'
export { addressFields, addressProblem, addressWith, MAX_ADDRESS, readResource } from './resource.ts'
export type { ReadResource } from './resource.ts'
export { askedWith, MAX_PROMPT_BYTES, placeOf, promptAskOf, promptDigest, promptKey, promptParts, promptText, readPrompt } from './prompt.ts'
export type { PinnedPrompt, PromptAsk, PromptPart, PromptValue, ReadPrompt } from './prompt.ts'
