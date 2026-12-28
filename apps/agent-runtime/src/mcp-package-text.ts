/**
 * One tool, text or prompt of an MCP server in the form in which a package names it, for whoever writes the package: with the digest of what the
 * server says now. `try-read` prints it in a terminal, and the page of a server shows it (docs/agents/mcp.md).
 */
import type { SeenPrompt, SeenTool } from '@nexgile/agent-runtime/connectors/mcp'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { PromptAsk, ReadResource } from '@nexgile/agent-spec/mcp'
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
/** A connection has a name only where it is saved: `try-read` leaves it out. */
const on = (connection: string | null): JsonObject => (connection === null ? {} : { connection })

/** `tools`: all of the server with this name. Null: there is none. */
export function toolForPackage(connection: string | null, tools: readonly SeenTool[]): PackageText | null {
  const [tool] = tools
  if (!tool) return null
  const { name, title, description, inputSchema, outputSchema, hints } = tool.definition
  const isTwice = tools.some(({ digest }) => digest !== tool.digest)
  return {
    text: yaml({ ...on(connection), call: { tool: name, digest: tool.digest }, title, description, input: inputSchema, output: outputSchema, hints }),
    problem: isTwice ? 'There is another tool with this name.' : tool.problem,
  }
}

/** A text has no digest: it is content, and may change every day. */
export function textForPackage(connection: string | null, text: ReadResource | undefined): PackageText | null {
  if (!text) return null
  const { address, title, name, description, fields, problem } = text
  return {
    text: yaml({
      ...on(connection), call: { resource: address }, title: title ?? name, description,
      ...(fields.length > 0 && { input: { type: 'object', properties: Object.fromEntries(fields.map((field) => [field, { type: 'string', maxLength: 200 }])), required: fields } }),
      output: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    }),
    problem,
  }
}

/** Every value that is not given now is filled in each case, from a field with the same name. */
export function promptForPackage(connection: string | null, { name, fixed, open }: PromptAsk, { pinned, title, digest, problem }: SeenPrompt): PackageText {
  const values = Object.fromEntries([...Object.entries(fixed), ...open.map((one) => [one, `\${input.${one}}`])])
  return { text: yaml({ ...on(connection), call: { prompt: name, digest, ...(Object.keys(values).length > 0 && { values }) }, title, description: pinned.description, values: pinned.values, text: pinned.parts } as unknown as JsonObject), problem }
}
