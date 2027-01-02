/** Documents of a made-up company in Knowledge, and a model that reads them as a test says: an honest one, which copies sentences, and one that does what it likes (DRF-3). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { JsonObject } from '@earendil-works/pi-ai'
import { PAPERS, readMeanings } from '../../../../../../infra/dev/company/papers.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import type { GotByModel, ModelSays } from '../../../../test/helpers/scripted-chat.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { chunkMarkdown } from '../../../knowledge/chunker.ts'
import type { DraftWorld } from './draft-world.ts'

export const HANDBOOK = 'sales-handbook.md'
export const GLOSSARY = 'glossary-of-finance.md'
export const textOf = (paper: string): string => readFileSync(join(PAPERS, paper), 'utf8')
export const MEANINGS = readMeanings()

export interface Paper { name: string; text?: string; by?: Person; projectId?: string | null; folderId?: string | null; changedAt?: string; /** The page on which each piece begins. */ page?: number }
export async function addPaper({ x, P }: Pick<DraftWorld, 'x' | 'P'>, { name, text = textOf(name), by = P.editor, projectId = null, folderId = null, changedAt = '2026-10-01T09:00:00Z', page }: Paper): Promise<string> {
  const sql = x.w.t.admin
  const chunks = chunkMarkdown(text)
  const id = await addKnowledgeFile(sql, { orgId: x.A, projectId, name, createdBy: by.userId, chunks: chunks.map(({ headingPath, text: words }) => ({ path: headingPath, text: words })), versions: [{ version: 1, uploadedAt: new Date(changedAt) }] })
  if (folderId) await sql`update knowledge_files set folder_id = ${folderId} where id = ${id}`
  if (page !== undefined) await sql`update knowledge_chunks set page = ${page} + ordinal, page_starts = '{}' where file_id = ${id}`
  return id
}
/** The text of a paper is another one from now on, as after somebody has put a new version in. */
export async function newText({ x }: Pick<DraftWorld, 'x'>, fileId: string, text: string): Promise<void> {
  const sql = x.w.t.admin
  await sql`update knowledge_files set current_version = current_version + 1 where id = ${fileId}`
  await sql`insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256, uploaded_by, uploaded_at) select org_id, file_id, version + 1, gen_random_uuid(), content_type, size_bytes, sha256, uploaded_by, now() from knowledge_versions where false`
  await sql`delete from knowledge_chunks where file_id = ${fileId}`
  for (const [at, { headingPath, text: words }] of chunkMarkdown(text).entries()) {
    await sql`insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text)
      select f.org_id, f.id, f.current_version, f.project_id, ${at}, (select coalesce(array_agg(v), '{}') from jsonb_array_elements_text((${{ v: headingPath }}::jsonb) -> 'v') as t(v)), ${headingPath.join(' > ')}, ${words} from knowledge_files f where f.id = ${fileId}`
  }
}

export type Asked = 'read' | 'place' | 'against' | 'leads' | 'rows' | 'numbers' | 'look' | 'ways' | 'agent'
/** What a question to the model is about. */
export const askedFor = ({ instructions }: GotByModel): Asked => (instructions.startsWith('You read a piece of a paper') ? 'read' : instructions.includes('to which entry each sentence belongs') ? 'place' : instructions.includes('where the papers do not fit together') ? 'against'
  : instructions.includes('which system is right') ? 'leads' : instructions.startsWith('You look at the tables of a company') ? 'rows' : instructions.startsWith('You write down the numbers') ? 'numbers' : instructions.startsWith('Somebody wrote down how the numbers') ? 'look' : instructions.startsWith('A company wrote down in its handbook which states') ? 'ways' : 'agent')
const json = (value: unknown): ModelSays => ({ text: JSON.stringify(value) })
export interface SaidMeaning { word: string; about?: 'word' | 'number' | 'table'; quote: string; more?: string[]; also?: string[]; tables?: string[] }
const flat = (text: string) => text.replace(/\s+/g, ' ')
/** Blocks of a question, by their numbers. */
export const blocksOf = ({ talk }: GotByModel): Map<number, string> => new Map(talk.join('\n').split(/^(?=\[\d+\])/m).flatMap((block) => { const [, number, text] = /^\[(\d+)\]([^]*)$/.exec(block) ?? []; return number === undefined ? [] : [[Number(number), flat(text!)] as const] }))
/** The sentences of a question that stand in this piece. */
export const reading = (got: GotByModel, said: readonly SaidMeaning[], more: JsonObject = {}): ModelSays => {
  const blocks = blocksOf(got)
  const blockOf = (quote: string) => [...blocks].find(([, text]) => text.includes(flat(quote)))?.[0]
  return json({
    meanings: said.flatMap(({ word, about = 'word', quote, more: others = [], also = [], tables = [] }) => { const block = blockOf(quote); return block === undefined ? [] : [{ word, about, quotes: [quote, ...others].map((one) => ({ block: blockOf(one) ?? block, quote: one })), also, tables }] }),
    dates: [], in_charge: [], ...more,
  })
}
/** The 30 meanings of the two papers of Lumina, each under the name of the entry that it belongs to. */
export const LUMINA: SaidMeaning[] = MEANINGS.map(({ of, sentence }) => ({ word: of.slice(of.indexOf('/') + 1).replaceAll('-', ' '), about: of.startsWith('number/') ? 'number' : 'word', quote: sentence }))
/** Reads honestly, and leaves the rest to the program: where a sentence belongs, and what two papers do not agree about. `agent`: what the agent of the databases does, one step after the other. */
export const honest = (said: readonly SaidMeaning[] = LUMINA, agent: (got: GotByModel, n: number) => ModelSays = () => ({ calls: [['finish', {}]] })) => {
  let n = 0
  return (got: GotByModel): ModelSays => {
    const what = askedFor(got)
    return what === 'read' ? reading(got, said) : what === 'place' ? json({ places: [] }) : what === 'against' ? json({ against: [] }) : what === 'ways' ? json({ states: [] }) : what === 'leads' ? json({ leads: [] }) : what === 'rows' ? json({ moved: [], first: [] }) : what === 'numbers' ? json({ rates: null, numbers: [] }) : what === 'look' ? json({ numbers: [] }) : agent(got, ++n)
  }
}
