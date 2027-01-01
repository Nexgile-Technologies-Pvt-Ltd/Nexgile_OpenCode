/** The languages of the examples, and the names that stand in all of them (TLK-3). */
import type { ProgramLibrary } from '../program-libraries/index.ts'

export const CODE_LANGUAGES = ['curl', 'python', 'typescript', 'java', 'csharp'] as const satisfies ReadonlyArray<ProgramLibrary | 'curl'>
export type CodeLanguage = (typeof CODE_LANGUAGES)[number]
export const CODE_VARIABLES = { key: 'NEXGILE_ACCESS_KEY', secret: 'NEXGILE_WEBHOOK_SECRET' } as const
/** The official kits of the protocol MCP with which the examples were run, each with the line that brings it. */
export const MCP_KITS: Readonly<Record<ProgramLibrary, { name: string; version: string }>> = {
  python: { name: 'mcp', version: '2.4.1' }, typescript: { name: '@modelcontextprotocol/client', version: '2.6.0' },
  java: { name: 'io.modelcontextprotocol.sdk:mcp', version: '2.2.1' }, csharp: { name: 'ModelContextProtocol.Core', version: '2.5.0' },
}
