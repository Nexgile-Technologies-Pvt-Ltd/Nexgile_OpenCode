/**
 * DPH-5: what the agents of a check read beside a page: the project's knowledge files, what the person asked for in the chat, and the code that
 * the page names.
 *
 * - **Only what everybody who reads the project may open** (`knowledgeToRead`): what the agents write goes into a page that others read. A file for
 *   some people, one that its label keeps from the model, and one that counts no more are left out; the agents are told how many.
 * - **Of a product without code also what people wrote in the project itself** (`written`): its pages rest on that as much as on a file.
 * - **What people decided under Open points of a project** (`decisions`), in its own words: a decision changes no document. And what they decided at
 *   the comments of the pages themselves (`answered`).
 * - **Whole, as long as they fit** (`SOURCE_CHARS`): a mistake stands between two documents, and passages that a search found do not show it. Of more
 *   than that, first the files that the page names, then the passages that share its words.
 */
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { DepthSourceKind, ShownSource } from '@nexgile/spec-model/depth-shown'
import { keptAmong } from '../../knowledge/labels/kept.ts'
import type { KnowledgeRetriever } from '../../knowledge/retrieve.ts'
import { knowledgeFileText } from '../../knowledge/text.ts'
import type { Written } from '../recovery/new-product.ts'
import { knowledgeToRead, openSources } from '../recovery/reading-documents.ts'
import type { CheckedSource } from './check-store.ts'
import { compareNames } from '../../text-search/name-order.ts'

/** Characters of the files together, and of what else is shown. */
const SOURCE_CHARS = 60_000
const CHAT_CHARS = 8_000
const CODE_CHARS = 20_000
/** Passages of files that do not fit whole. */
const PASSAGES = 20
const NAME_CHARS = 200

/** What a line of a page rests on, as its card or its document keeps it. */
export interface Cited {
  fileId?: string | null | undefined
  code?: { path: string; text?: string | null } | null | undefined
}

export interface SourcesAsked {
  userId: string
  projectId: string
  /** The answer whose chat says what was asked for. */
  messageId: string | null
  /** What the pages rest on already. */
  cited: ReadonlyArray<Cited>
  /** Words of the pages: their titles, and those of their requirements. */
  words: readonly string[]
  /** WLK-1: what people decided under Open points: the documents still say the other thing. */
  decisions?: string | null
  /** The same of the comments on these pages (`decidedOn`). */
  answered?: string | null
  /** WHL-7: what people wrote of a product without code in the project itself: its description, its pages, what they answered in Get started. */
  written?: ReadonlyArray<Pick<Written, 'source' | 'text' | 'date'>>
}

export interface SourcesRead {
  shown: ShownSource[]
  /** The files among them, when all of the project's are there whole: reading them is worth keeping for the next check. */
  files: ShownSource[]
  sha: string
  leftOut: number
  kept: CheckedSource[]
}

const KIND: Readonly<Record<string, DepthSourceKind>> = { recording: 'meeting', tickets: 'ticket', message: 'message', document: 'file' }
const nameOf = (name: string) => Array.from(name.replace(/\s+/g, ' ').trim()).slice(0, NAME_CHARS).join('') || '…'

export async function sourcesToRead(tx: OrgTx, retriever: KnowledgeRetriever | null, asked: SourcesAsked): Promise<SourcesRead> {
  const { userId, projectId } = asked
  const cited = new Set(asked.cited.flatMap((s) => s.fileId ?? []))
  const { files, closed, more = 0 } = await knowledgeToRead(tx, userId, projectId, new Set(), cited)
  const toOpen = async (of: typeof files) => {
    const kept = new Set(await tx.readFilesAs({ userId }, () => keptAmong(tx, of.map((f) => f.id))))
    return of.filter((f) => f.chars > 0 && !kept.has(f.id))
  }
  const open = (await toOpen(files)).sort((a, b) => Number(cited.has(b.id)) - Number(cited.has(a.id)))
  const isWhole = more === 0 && open.reduce((n, f) => n + f.chars, 0) <= SOURCE_CHARS
  const kinds = await openSources(tx, open.map((f) => f.id))
  const chosen: Array<{ id: string; name: string; kind: DepthSourceKind; date: string | null; text: string }> = []
  const add = (id: string, text: string) => {
    const file = open.find((f) => f.id === id)!
    if (text.trim()) chosen.push({ id, name: file.title, kind: KIND[kinds.get(id)?.kind ?? 'document'] ?? 'file', date: file.date, text })
  }
  const whole = async (id: string) => (await tx.readFilesAs({ userId }, () => knowledgeFileText(tx, id)))?.markdown ?? ''
  if (isWhole) for (const f of open) add(f.id, await whole(f.id))
  else {
    let room = SOURCE_CHARS
    for (const f of open) {
      if (!cited.has(f.id) || f.chars > room / 2) continue
      add(f.id, await whole(f.id))
      room -= f.chars
    }
    const there = new Set(chosen.map((c) => c.id))
    const hits = retriever && asked.words.length > 0 ? (await tx.readFilesAs({ userId }, () => retriever.searchCounting(tx, { projectId, viewerId: userId, query: asked.words.join(' '), limit: PASSAGES, match: 'any', maxChars: room }))).hits : []
    // what the search found may stand behind the files that were looked at
    const behind = new Set(more === 0 ? [] : hits.flatMap((h) => (files.some((f) => f.id === h.fileId) ? [] : [h.fileId])))
    if (behind.size > 0) {
      const found = await toOpen((await knowledgeToRead(tx, userId, projectId, new Set(), behind)).files.filter((f) => behind.has(f.id)))
      for (const [id, kind] of await openSources(tx, found.map((f) => f.id))) kinds.set(id, kind)
      open.push(...found)
    }
    const byFile = Map.groupBy(hits.filter((h) => !there.has(h.fileId) && open.some((f) => f.id === h.fileId)), (h) => h.fileId)
    for (const [id, some] of byFile) add(id, some.map((h) => h.snippet).join('\n\n[…]\n\n'))
  }
  // in an order of their own, so that the same files make the same beginning of a prompt and the same sha
  chosen.sort((a, b) => compareNames(a.name, b.name) || (a.id < b.id ? -1 : 1))
  const names = new Map<string, number>()
  const nameOnce = (name: string) => {
    const n = (names.get(name) ?? 0) + 1
    names.set(name, n)
    return n === 1 ? name : `${name} (${n})`
  }
  const shown: ShownSource[] = []
  const sources: CheckedSource[] = []
  const show = (name: string, kind: DepthSourceKind, date: string | null, text: string, fileId: string | null, isDecision = false) => {
    const own = nameOnce(nameOf(name))
    shown.push({ key: `S${shown.length + 1}`, name: own, kind, date, text, ...(isDecision ? { isDecision: true } : {}) })
    sources.push({ name: own, kind, fileId })
  }
  for (const c of chosen) show(c.name, c.kind, c.date, c.text, c.id)
  const inFiles = [...shown]
  const chat = asked.messageId === null ? '' : await askedFor(tx, asked.messageId)
  if (chat) show('Chat', 'message', null, chat, null)
  if (asked.decisions) show('Open points', 'page', null, asked.decisions, null, true)
  if (asked.answered) show('Answers at the comments of the page', 'page', null, asked.answered, null, true)
  let room = SOURCE_CHARS
  for (const w of asked.written ?? []) {
    if (room <= 0) break
    const isAnswered = w.source.kind === 'answers'
    show(w.source.title, isAnswered ? 'message' : 'page', w.date, w.text.slice(0, room), null, isAnswered)
    room -= w.text.length
  }
  for (const { path, text } of codeOf(asked.cited)) show(path, 'code', null, text, null)
  return {
    shown,
    files: isWhole ? inFiles : [],
    sha: new Bun.CryptoHasher('sha256').update(JSON.stringify(inFiles.map((s) => [s.name, s.kind, s.date, s.text]))).digest('hex'),
    leftOut: closed + more + files.length - chosen.length - files.filter((f) => f.chars === 0).length,
    kept: sources,
  }
}

/** What the person wrote in the chat until this answer, the newest last. */
async function askedFor(tx: OrgTx, messageId: string): Promise<string> {
  const rows = await tx.named('specs.depth_check.asked_for')<{ text: string }>`
    select q.text from spec_agent_chat_messages m join spec_agent_chat_messages q on q.org_id = m.org_id and q.chat_id = m.chat_id and q.role = 'person' and q.created_at <= m.created_at
    where m.org_id = ${tx.orgId} and m.id = ${messageId} and q.text <> '' order by q.created_at desc, q.id desc limit 10`
  const out: string[] = []
  let room = CHAT_CHARS
  for (const { text } of rows) {
    const words = redactSecretsInText(text).slice(0, room)
    if (!words) break
    out.unshift(words)
    room -= words.length
  }
  return out.join('\n\n')
}

/** The lines of code that the page rests on, those of one file together. */
function codeOf(cited: SourcesAsked['cited']): Array<{ path: string; text: string }> {
  const byPath = new Map<string, Set<string>>()
  let room = CODE_CHARS
  for (const s of cited) {
    const { code } = s
    if (!code?.text || code.text.length > room) continue
    const own = byPath.get(code.path) ?? new Set()
    if (own.has(code.text)) continue
    room -= code.text.length
    byPath.set(code.path, own.add(code.text))
  }
  return [...byPath].map(([path, texts]) => ({ path, text: redactSecretsInText([...texts].join('\n…\n')) }))
}
