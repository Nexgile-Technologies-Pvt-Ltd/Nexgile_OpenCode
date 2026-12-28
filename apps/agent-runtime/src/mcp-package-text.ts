/**
 * One tool or prompt of an MCP server as `try-read` prints it in a terminal (docs/agents/mcp.md): everything that the server says now, with the
 * digest. The page of a server gives a file for a package instead (mcp-package-file.ts).
 */
import type { SeenPrompt, SeenTool } from '@nexgile/agent-runtime/connectors/mcp'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { PromptAsk } from '@nexgile/agent-spec/mcp'
import { written } from '@nexgile/agent-spec/signs'
import { stringify } from 'yaml'

export interface PackageText {
  /** YAML. Signs that nobody can see are written out in it, because somebody reads it before they take it. */
  text: string
  /** Why it cannot be used, or null. */
  problem: string | null
}

/** Signs that a server can use to change what a screen shows are written out: "[U+001B]". */
const yaml = (value: JsonObject): string => written(stringify(value, { lineWidth: 0 }))

/** `tools`: all of the server with this name. Null: there is none. */
export function toolForPackage(tools: readonly SeenTool[]): PackageText | null {
  const [tool] = tools
  if (!tool) return null
  const { name, title, description, inputSchema, outputSchema, hints } = tool.definition
  const isTwice = tools.some(({ digest }) => digest !== tool.digest)
  return {
    text: yaml({ call: { tool: name, digest: tool.digest }, title, description, input: inputSchema, output: outputSchema, hints }),
    problem: isTwice ? 'There is another tool with this name.' : tool.problem,
  }
}

/** Every value that is not given now is filled in each case, from a field with the same name. */
export function promptForPackage({ name, fixed, open }: PromptAsk, { pinned, title, digest, problem }: SeenPrompt): PackageText {
  const values = Object.fromEntries([...Object.entries(fixed), ...open.map((one) => [one, `\${input.${one}}`])])
  return { text: yaml({ call: { prompt: name, digest, ...(Object.keys(values).length > 0 && { values }) }, title, description: pinned.description, values: pinned.values, text: pinned.parts } as unknown as JsonObject), problem }
}
