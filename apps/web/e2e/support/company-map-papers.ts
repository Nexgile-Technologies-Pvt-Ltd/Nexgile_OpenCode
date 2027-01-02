/** Documents of Knowledge for the company map (DRF-3): one that is put in as the page does it, and a model that reads it as a test says. */
import { createHash, randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import type { FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import type { TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'

export interface Paper { name: string; text: string | Uint8Array; /** Of a project, and so only for its people. Left out: for the whole organisation. */ projectId?: string }
/** The same name once more is a new version. Comes back when it can be read. */
export async function putPaper(page: Page, org: TestOrg, { name, text, projectId }: Paper): Promise<string> {
  const client = platformClient(page.request)
  const bytes = Buffer.from(text)
  const files = [{ name, contentType: name.endsWith('.pdf') ? 'application/pdf' : 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }]
  const { uploads } = projectId === undefined
    ? await client.call('specs.knowledge.org.upload', { params: { orgId: org.id }, body: { files } }, { idempotencyKey: randomUUID() })
    : await client.call('specs.knowledge.project.upload', { params: { orgId: org.id, projectId }, body: { files } }, { idempotencyKey: randomUUID() })
  const to = uploads[0]!
  expect((await fetch(to.url, { method: 'PUT', headers: to.headers, body: bytes })).ok).toBe(true)
  await client.call('objects.complete', { params: { orgId: org.id, objectId: to.objectId } })
  await expect.poll(async () => {
    const { file } = await client.call('specs.knowledge.get', { params: { orgId: org.id, fileId: to.fileId } })
    return [file.status, file.currentVersion]
  }, { timeout: 90_000, intervals: [500] }).toEqual(['ready', to.version])
  return to.fileId
}

interface Turn { role: string; content?: unknown }
const wordsOf = ({ content }: Turn): string => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((part: { text?: string }) => part.text ?? '').join('\n') : '')
const flat = (text: string) => text.replace(/\s+/g, ' ')
export interface Said { word: string; about?: 'word' | 'number' | 'table'; quote: string; tables?: string[] }
/** What it says when it is asked for the numbers of the tables (DRF-2), out of what it got to read. */
export type SaysNumbers = (talk: string) => object[]
/** Takes each of these sentences out of the piece in which it stands, and leaves everything else to the program. Without `said`: each line of a table, `| Word | What it means |`. */
export const readsPapers = (said?: readonly Said[], more: object = {}, numbers: SaysNumbers = () => []) => (body: unknown): FakeTurn => {
  const { messages } = body as { messages: Turn[] }
  const [instructions, talk] = [(role: string) => role === 'system' || role === 'developer', (role: string) => role === 'user'].map((is) => messages.filter(({ role }) => is(role)).map(wordsOf).join('\n')) as [string, string]
  const json = (value: unknown): FakeTurn => ({ content: JSON.stringify(value), ...more })
  if (instructions.includes('to which entry each sentence belongs')) return json({ places: [] })
  if (instructions.includes('where the papers do not fit together')) return json({ against: [] })
  if (instructions.includes('which system is right')) return json({ leads: [] })
  if (instructions.includes('in which of them several rows are one')) return json({ moved: [], first: [] })
  if (instructions.includes('You write down the numbers that a company counts')) return json({ rates: null, numbers: numbers(talk) })
  if (instructions.includes('Somebody wrote down how the numbers')) return json({ numbers: [] })
  if (!instructions.includes('You read a piece of a paper')) return { toolCalls: [{ name: 'finish', arguments: {} }], ...more }
  const blocks = talk.split(/^(?=\[\d+\])/m).flatMap((block) => { const [, number, text] = /^\[(\d+)\]([^]*)$/.exec(block) ?? []; return number === undefined ? [] : [{ number: Number(number), text: text! }] })
  const found = said
    ? said.flatMap(({ word, about = 'word', quote, tables = [] }) => { const block = blocks.find(({ text }) => flat(text).includes(flat(quote))); return block ? [{ word, about, quotes: [{ block: block.number, quote }], also: [], tables }] : [] })
    : blocks.flatMap(({ number, text }) => [...text.matchAll(/^ ?\| (?!Word \||-)([^|]+) \| ([^|]+) \|$/gm)].map(([, word, quote]) => ({ word: word!, about: 'word', quotes: [{ block: number, quote: quote! }], also: [], tables: [] })))
  return json({ meanings: found, dates: [], in_charge: [] })
}
