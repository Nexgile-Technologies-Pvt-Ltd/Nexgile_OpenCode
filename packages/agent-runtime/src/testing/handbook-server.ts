/**
 * What the made-up handbook of a shop offers over MCP: a tool that finds pages, the pages themselves as texts, and a prompt that says how the
 * shop answers. packages/agent-spec/fixtures/v1/servers is written for it, so its digests are those of the definitions here (a test compares them).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { MadeUpContent } from './made-up-mcp-server.ts'

/** The example package that uses it. Each time a new one, which a test can change. */
export function handbookPackage(): AgentPackage {
  const folder = join(import.meta.dir, '../../../agent-spec/fixtures/v1/servers')
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
  const read = readPackage(new Map(files.map((file) => [file.slice(folder.length + 1).replaceAll('\\', '/'), new Uint8Array(readFileSync(file))] as const)))
  if (!read.ok) throw new Error('The example package "servers" cannot be read.')
  return structuredClone(read.package.model) as AgentPackage
}

const PAGES: Record<string, { title: string; text: string }> = {
  returns: { title: 'Returns', text: '# Returns\n\nA lamp can be returned within 30 days. After that it can be exchanged, and no money is given back.\n' },
  holidays: { title: 'Holidays', text: '# Holidays\n\nTell your lead four weeks before a holiday of more than three days.\n' },
}

export const HANDBOOK_SERVER: MadeUpContent = {
  tools: [
    {
      name: 'search_pages',
      description: 'Finds pages of the handbook by words.',
      inputSchema: { type: 'object', properties: { words: { type: 'string', description: 'What to look for.' } }, required: ['words'] },
      outputSchema: { type: 'object', properties: { pages: { type: 'array', items: { type: 'object', properties: { topic: { type: 'string' }, title: { type: 'string' } }, required: ['topic', 'title'] } } }, required: ['pages'] },
      annotations: { readOnlyHint: true },
    },
  ],
  run: (_name, { words }) => {
    const looked = String(words).toLowerCase()
    const pages = Object.entries(PAGES).filter(([, { title, text }]) => `${title} ${text}`.toLowerCase().includes(looked)).map(([topic, { title }]) => ({ topic, title }))
    return { result: { content: [{ type: 'text', text: JSON.stringify({ pages }) }], structuredContent: { pages } } }
  },
  resources: Object.entries(PAGES).map(([topic, { title, text }]) => ({ uri: `docs://handbook/${topic}`, name: topic, title, mimeType: 'text/markdown', size: Buffer.byteLength(text) })),
  templates: [{ uriTemplate: 'docs://handbook/{topic}', name: 'page', title: 'A page of the handbook', description: 'One page, by its topic.', mimeType: 'text/markdown' }],
  read: (uri) => {
    const page = PAGES[/^docs:\/\/handbook\/(\w+)$/.exec(uri)?.[1] ?? '']
    return page ? [{ uri, mimeType: 'text/markdown', text: page.text }] : null
  },
  prompts: [
    {
      name: 'answer_in_house_style',
      title: 'How the shop answers',
      description: 'How an answer to an employee is written.',
      arguments: [{ name: 'language', description: 'The language of the answer.', required: true }, { name: 'tone', description: 'How the answer sounds.' }],
    },
  ],
  ask: (_name, { language, tone = 'friendly' }) => [
    { role: 'user', content: { type: 'text', text: `Write in this language: ${language}. The answer sounds ${tone}.\n\nBegin with the answer itself. Then name the page of the handbook on which it stands. When no page says it, say so, and do not guess.` } },
  ],
}
