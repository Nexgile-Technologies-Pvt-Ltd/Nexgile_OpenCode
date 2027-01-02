/**
 * NXT-2: what every one of the models reads for a question, the same for all of them (docs/specs/ask-the-agent.md#ask-several).
 *
 * They have no tool: a model that looked for itself would read something else than its neighbour, and nobody could say whether the two differ
 * or only read different pages. So the platform reads for them, as the person who asks:
 *
 * - first what the question is about: the page that is open, what the person pointed at, and the files of the chat;
 * - then the documents and the files of Knowledge: all of them where they fit, else those that a search with the words of the question finds;
 * - then the code that such a search finds, where the project has an index of it.
 *
 * Of a text that is too long the parts are taken that share the most words with the question (parts.ts). How many documents were left out is said
 * to the models and to the person. A file that its label keeps from one of the models is given to none, and what somebody keeps for
 * themselves goes to several providers only where their question points at it.
 */
import { withPrivateArea, type ModelReader, type OrgTx } from '@nexgile/db'
import { SPECS_SEARCH_DOCUMENT_KINDS, type AgentChatMessageContext } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { agentChatHeadingSection, type AgentChatPromptReference } from '@nexgile/shared/specs/agent-chat-prompt'
import type { DepthSourceKind } from '@nexgile/spec-model/depth-shown'
import type { AskedQuestion, SharedSource } from '@nexgile/spec-model/several-answers'
import { hasOwnText } from '@nexgile/spec-model/starter-text'
import { OF_A_WORD } from '@nexgile/spec-model/word-edges'
import { memberStanding } from '../../authz/own-roles.ts'
import { isOpenTo, knowledgeReadScopes } from '../../knowledge/authz.ts'
import { keptAmong, keptNotes } from '../../knowledge/labels/kept.ts'
import { modelOfConnection } from '../../knowledge/labels/model.ts'
import { countsInstead, inScopes } from '../../knowledge/shared/rule.ts'
import { knowledgeFileText } from '../../knowledge/text.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { questionAttachments } from '../agent-chat/attachments.ts'
import { promptContextOf, type ContextReader } from '../agent-chat/context.ts'
import { conversationOf, conversationSwitches, keptInChat, summaryOf } from '../agent-chat/conversation.ts'
import { namedModel } from '../agent-chat/models.ts'
import { promptReferencesOf, type StoredReference } from '../agent-chat/references.ts'
import { opensOnDemand } from '../agent-jobs/project-repositories.ts'
import { narrowFacts } from '../agent-jobs/person-scope.ts'
import { projectRunnerFacts } from '../agent-jobs/dispatcher.ts'
import type { AgentChatMessageRow } from '../agent-chat/store.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { hiddenSearchTypes, searchSpecs } from '../search/query.ts'
import { PRODUCT_STARTER_LINES } from '../where-to-begin.ts'
import type { SeveralEnv } from './env.ts'
import { bestParts, tellingWords } from './parts.ts'
import type { KeptSource } from './store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** `S3` as a word of a text. */
const KEY_AS_WORD = new RegExp(String.raw`(?<!${OF_A_WORD}|_)S\d+(?!${OF_A_WORD}|_)`, 'gu')

/** Characters of each part, and of one text in it. The whole is about 35,000 tokens. */
const ROOM = { pointed: 40_000, documents: 36_000, files: 30_000, code: 12_000, chat: 6_000 } as const
const ONE = { pointed: 24_000, document: 8_000, file: 8_000 } as const
const MOST = { documents: 14, files: 14, hits: 50, code: 6, name: 200 } as const
/** Files of Knowledge whose length is asked for. */
const MEASURED = 1_000
/** Words of the question that a search gets. */
const SEARCH_CHARS = 200

export interface QuestionAsked {
  projectId: string
  userId: string
  text: string
  context: AgentChatMessageContext | null
  references: readonly StoredReference[]
  /** The models that will read it. */
  connections: readonly string[]
  /** What was said in the chat before, and the files that its questions carry. */
  before: readonly AgentChatMessageRow[]
  /** The question itself, once it is stored. */
  question: AgentChatMessageRow | null
}

export interface Collected {
  asked: AskedQuestion
  kept: KeptSource[]
  sha: string
  /** Files whose words are among them, and those that a label keeps from one of the models. */
  given: string[]
  keptFiles: string[]
}

interface Found {
  /** What it is, so that nothing stands there twice. */
  id: string
  name: string
  kind: DepthSourceKind
  date: string | null
  text: string
  marker: string | null
  fileId?: string
}

const day = (d: Date | string | null): string | null => (d === null ? null : typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10))
const nameOf = (name: string) => Array.from(name.replace(/\s+/g, ' ').trim()).slice(0, MOST.name).join('') || '…'

/** Everything that the models of `asked` get. Nothing is written. Throws `not_found` when the person cannot see the project any more. */
export async function collectSources(env: SeveralEnv, orgId: string, asked: QuestionAsked): Promise<Collected> {
  const words = tellingWords([asked.text, ...asked.references.map((r) => ('title' in r && typeof r.title === 'string' ? r.title : ''))].join(' '))
  const read = await withPrivateArea(() => env.db.withOrg(orgId, (tx) => tx.readFilesAs({ userId: asked.userId }, () => readProject(env, tx, asked, words)), { userId: asked.userId, areas: true, name: 'specs.several_answers.sources' }))
  const code = read.seesCode ? await codeFor(env, orgId, asked, words) : []
  const names = new Map<string, number>()
  const nameOnce = (name: string) => {
    const n = (names.get(name) ?? 0) + 1
    names.set(name, n)
    return n === 1 ? name : `${name} (${n})`
  }
  const all = [...read.found, ...code].map((f, i) => ({ ...f, key: `S${i + 1}`, name: nameOnce(nameOf(f.name)), text: redactSecretsInText(f.text) }))
  const sources = all.map(({ key, name, kind, date, text }): SharedSource => ({ key, name, kind, date, text }))
  const open = all.find((f) => f.id === read.openId)
  const question: AskedQuestion = { question: redactSecretsInText(asked.text), before: read.before, open: open ? `${open.key} ("${open.name}")` : null, sources, leftOut: read.leftOut }
  const ownWords = new Set([question.question, ...question.before.map((m) => m.text), ...sources.flatMap((s) => [s.name, s.text])].flatMap((text) => text.match(KEY_AS_WORD) ?? []))
  return {
    asked: question,
    kept: all.map(({ key, name, marker }) => ({ key, name, marker, ...(ownWords.has(key) ? { isWord: true as const } : {}) })),
    sha: new Bun.CryptoHasher('sha256').update(JSON.stringify(question)).digest('hex'),
    given: all.flatMap((f) => f.fileId ?? []),
    keptFiles: read.keptFiles,
  }
}

interface ReadProject {
  found: Found[]
  openId: string | null
  before: AskedQuestion['before']
  leftOut: number
  keptFiles: string[]
  seesCode: boolean
}

async function readProject(env: SeveralEnv, tx: OrgTx, asked: QuestionAsked, words: ReadonlySet<string>): Promise<ReadProject> {
  const { projectId, userId } = asked
  const nothing: ReadProject = { found: [], openId: null, before: [], leftOut: 0, keptFiles: [], seesCode: false }
  const project = await findLiveProject(tx, projectId)
  if (!project) return nothing
  const { allowed, areas, guest } = await allowedSpecsActions(tx, { userId }, project)
  if (!allowed.includes('project.view')) return nothing
  const who = { orgId: tx.orgId, userId }
  const reader: ContextReader = { userId, projectId, knowledgeOn: env.flagEnabled('specs.knowledge', who), testsOn: env.flagEnabled('specs.tests', who), ownArea: true }
  const models: ModelReader[] = []
  for (const connection of new Set(asked.connections)) models.push(await modelOfConnection(tx, namedModel({ connection, model: '' }).llmConnection))
  const [first, ...others] = [...new Set(models)]
  return tx.readForModel(first ?? null, async () => {
    // what the first of them may not read the transaction does not see; the others are asked for each file
    const keptFrom = async (ids: readonly string[]): Promise<string[]> => {
      const out = new Set(await keptAmong(tx, ids))
      for (const other of others) for (const id of await tx.readForModel(other, () => keptAmong(tx, ids))) out.add(id)
      return [...out]
    }
    const notesKept = async (ids: readonly string[]): Promise<Set<string>> => {
      const out = new Set((await keptNotes(tx, ids)).keys())
      for (const other of others) for (const id of (await tx.readForModel(other, () => keptNotes(tx, ids))).keys()) out.add(id)
      return out
    }
    const pointed = await pointedAt(env, tx, reader, asked, words)
    const documents = allowed.includes('document.read') ? await documentsFor(env, tx, asked, words, new Set(pointed.found.map((f) => f.id))) : { found: [], leftOut: 0 }
    const files = reader.knowledgeOn ? await filesFor(env, tx, asked, words, new Set(pointed.found.map((f) => f.id)), keptFrom) : { found: [], leftOut: 0, kept: [] }
    const pointedFiles = pointed.found.flatMap((f) => f.fileId ?? [])
    const kept = new Set([...(await keptFrom([...pointedFiles, ...pointed.files])), ...files.kept])
    const notes = await notesKept(pointed.found.filter((f) => f.kind === 'page').map((f) => f.id))
    return {
      found: [...pointed.found.filter((f) => !(f.fileId && kept.has(f.fileId)) && !notes.has(f.id)), ...documents.found, ...files.found],
      openId: pointed.openId,
      before: await saidBefore(env, tx, asked),
      leftOut: documents.leftOut + files.leftOut,
      keptFiles: [...kept],
      // SGN-7, SGN-10: code belongs to no part of a project, and no guest sees it
      seesCode: areas !== true && guest !== true,
    }
  })
}

// ── what the question is about ──────────────────────────────────────────────

async function pointedAt(env: SeveralEnv, tx: OrgTx, reader: ContextReader, { context, references, before, question }: QuestionAsked, words: ReadonlySet<string>): Promise<{ found: Found[]; openId: string | null; files: string[] }> {
  const who = { orgId: tx.orgId, userId: reader.userId }
  const found: Found[] = []
  let room: number = ROOM.pointed
  const add = (f: Omit<Found, 'text'> & { text: string | null }) => {
    if (!f.text?.trim() || room <= 0) return
    const there = found.find((x) => x.id === f.id)
    if (there?.text.includes(f.text.trim())) return
    const text = bestParts(f.text, words, Math.min(ONE.pointed, room))
    room -= text.length
    if (there) there.text = `${there.text}\n\n${text}`
    else found.push({ ...f, text })
  }
  const loaded = context ? await promptContextOf(tx, reader, context) : null
  let openId: string | null = null
  if (loaded?.kind === 'document') {
    const [doc] = await tx.named('specs.several_answers.open_document')<{ title: string; markdown: string; at: Date }>`select title, markdown, updated_at as at from spec_documents where org_id = ${tx.orgId} and id = ${loaded.documentId} and deleted_at is null`
    if (doc) {
      openId = loaded.documentId
      const near = loaded.headingId ? agentChatHeadingSection(doc.markdown, loaded.headingId) : null
      const chosen = loaded.selection?.exact.trim()
      // the place where they are comes first: of a long page it may be what would be left out
      const text = [...(chosen ? [`The person selected: ${chosen}`] : []), ...(near && doc.markdown.length > ONE.pointed ? [near.slice(0, ONE.pointed / 2)] : []), doc.markdown].join('\n\n')
      add({ id: loaded.documentId, name: doc.title, kind: 'page', date: day(doc.at), text, marker: `[doc:${loaded.documentId}]` })
    }
  } else if (loaded) {
    const f = ofThing(loaded.kind === 'workItem' ? { kind: 'workItem', item: loaded.item } : loaded.kind === 'feedbackItem' ? { kind: 'feedbackItem', item: loaded.item } : loaded.kind === 'theme' ? { kind: 'theme', theme: loaded.theme } : loaded.kind === 'knowledgeFile' ? { kind: 'knowledgeFile', file: loaded.file } : null)
    if (f) {
      openId = f.id
      add(f)
    } else if (loaded.kind === 'testBug') add({ id: loaded.bug.key, name: `${loaded.bug.key} ${loaded.bug.title}`, kind: 'ticket', date: null, text: loaded.bug.description, marker: null })
  }
  const pointers = env.flagEnabled('specs.agent_chat_references', who) ? (await promptReferencesOf(tx, reader, references)).references : []
  for (const ref of pointers) {
    const f = ofThing(ref)
    if (f) add(f)
  }
  if (env.flagEnabled('specs.agent_chat_attachments', who)) {
    // the newest question's first: "Ask again" has the files of the one before
    for (const q of [...(question ? [question] : []), ...before.filter((m) => m.role === 'person' && m.id !== question?.id).reverse()]) {
      if (q.attachments.length === 0 || room <= 0) continue
      const { attachments } = await questionAttachments(tx, { id: q.id, attachmentIds: q.attachments.map((a) => a.id) }, ONE.pointed * 4)
      for (const a of attachments) add({ id: a.id, name: a.name, kind: 'file', date: null, text: a.text, marker: `[file:${a.id}]` })
    }
  }
  const files = [...(context?.kind === 'knowledgeFile' ? [context.fileId] : []), ...references.flatMap((r) => (r.kind === 'knowledgeFile' ? [r.id] : []))]
  return { found, openId, files }
}

/** One thing that a question names, as a source. A person who is named is no source. */
function ofThing(ref: AgentChatPromptReference | null): (Omit<Found, 'text'> & { text: string | null }) | null {
  switch (ref?.kind) {
    case 'document': {
      const { id, title, specName, markdown } = ref.document
      const part = ref.passage ?? (ref.heading ? agentChatHeadingSection(markdown ?? '', ref.heading) : null)
      return { id, name: specName ? `${specName}: ${title}` : title, kind: 'page', date: null, text: part ?? markdown, marker: `[doc:${id}${ref.heading ? `#${ref.heading}` : ''}]` }
    }
    case 'workItem':
      return { id: ref.item.id, name: `${ref.item.key} ${ref.item.title}`, kind: 'ticket', date: null, text: [ref.item.title, ref.item.purpose, ...ref.item.acceptance.map((a) => `- ${a}`), ref.item.outOfScope && `Not part of it: ${ref.item.outOfScope}`].filter(Boolean).join('\n'), marker: `[item:${ref.item.key}]` }
    case 'feedbackItem':
      return { id: ref.item.id, name: ref.item.title, kind: 'message', date: null, text: ref.item.body, marker: null }
    case 'theme':
      return { id: ref.theme.id, name: ref.theme.title, kind: 'message', date: null, text: [ref.theme.description, ...ref.theme.items.map((i) => `- ${i.title}`)].filter(Boolean).join('\n'), marker: null }
    case 'knowledgeFile':
      return { id: ref.file.id, fileId: ref.file.id, name: ref.file.name, kind: 'file', date: null, text: ref.file.text, marker: `[kb:${ref.file.id}]` }
    default:
      return null
  }
}

async function saidBefore(env: SeveralEnv, tx: OrgTx, { before, userId }: QuestionAsked): Promise<AskedQuestion['before']> {
  if (before.length === 0) return []
  const labels = await keptInChat(tx, before, null)
  const summary = summaryOf(before, labels)
  const said = [...(summary ? [{ role: 'agent' as const, text: summary }] : []), ...conversationOf(before.filter((m) => !m.isSummary), labels, conversationSwitches(env.flagEnabled, { orgId: tx.orgId, userId }))]
  const out: Array<AskedQuestion['before'][number]> = []
  let room: number = ROOM.chat
  for (const m of said.reverse()) {
    if (room <= 0) break
    if (!m.text.trim()) continue
    const text = redactSecretsInText(m.text).slice(0, Math.min(room, ROOM.chat / 2))
    out.unshift({ by: m.role, text })
    room -= text.length
  }
  return out
}

// ── the project's documents ─────────────────────────────────────────────────

interface DocumentRow {
  id: string
  title: string
  specName: string | null
  chars: number
  at: Date
}

/** The texts of these documents, in this order, as far as they fit; `empty`: so many say nothing, nobody filled them in. */
async function withText(tx: OrgTx, docs: readonly DocumentRow[], words: ReadonlySet<string>, whole: boolean): Promise<{ found: Found[]; empty: number }> {
  const texts = new Map((await tx.named('specs.several_answers.document_texts')<{ id: string; markdown: string }>`select id, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${textArray(docs.map((d) => d.id))}::uuid[])`).map((r) => [r.id, r.markdown]))
  let room: number = ROOM.documents
  let empty = 0
  const found = docs.flatMap((d): Found[] => {
    const markdown = texts.get(d.id) ?? ''
    if (!hasOwnText(markdown, PRODUCT_STARTER_LINES)) {
      empty++
      return []
    }
    if (room <= 0) return []
    const text = bestParts(markdown, words, whole ? room : Math.min(ONE.document, room))
    room -= text.length
    return [{ id: d.id, name: d.specName && d.specName !== d.title ? `${d.specName}: ${d.title}` : d.title, kind: 'page', date: day(d.at), text, marker: `[doc:${d.id}]` }]
  })
  return { found, empty }
}

async function documentsFor(env: SeveralEnv, tx: OrgTx, { projectId, userId }: QuestionAsked, words: ReadonlySet<string>, there: ReadonlySet<string>): Promise<{ found: Found[]; leftOut: number }> {
  const live = tx.fragment`from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null) and d.kind not in ('knowledge', 'skill') and d.retired_at is null and not d.id = any(${textArray([...there])}::uuid[])`
  const [all] = await tx.named('specs.several_answers.documents_size')<{ n: number; chars: number }>`select count(*)::int as n, coalesce(sum(char_length(d.markdown)), 0)::float8 as chars ${live}`
  const rows = (only: readonly string[] | 'own' | null) => tx.named('specs.several_answers.documents')<DocumentRow>`
    select d.id, d.title, s.title as "specName", char_length(d.markdown) as chars, d.updated_at as at ${live} ${only === 'own' ? tx.fragment`and d.spec_id is null` : only ? tx.fragment`and d.id = any(${textArray(only)}::uuid[])` : tx.fragment``}
    order by (d.spec_id is not null), ${nameOrder(tx, tx.fragment`s.title`)} nulls first, d.kind, ${nameOrder(tx, tx.fragment`d.title`)}, d.id limit 200`
  if (all!.n === 0) return { found: [], leftOut: 0 }
  if (all!.chars <= ROOM.documents && all!.n <= 200) return { found: (await withText(tx, await rows(null), words, true)).found, leftOut: 0 }
  // more than fits: those that a search for the words of the question finds, the best first. Without the skills: every project has fifty of them, and
  // their many words would fill the page of results
  const q = [...words].join(' ').slice(0, SEARCH_CHARS).trim()
  const kinds = SPECS_SEARCH_DOCUMENT_KINDS.filter((k) => k !== 'skill').map((k) => `kind:${k}`).join(' ')
  const hits = q === '' ? [] : (await searchSpecs(tx, { userId, who: await memberStanding(tx, userId) }, { q: `${kinds} ${q}`, projectId, type: 'document', partly: true, limit: MOST.hits, without: hiddenSearchTypes((flag) => env.flagEnabled(flag, { orgId: tx.orgId, userId })) }, { languages: env.flagEnabled('specs.search_languages', { orgId: tx.orgId }) })).items
  const ids = [...new Set(hits.flatMap((h) => h.documentId ?? []))].filter((id) => !there.has(id)).slice(0, MOST.documents)
  const byId = new Map((await rows(ids)).map((r) => [r.id, r]))
  // and what is left of the room is for the pages of the project itself: what one of them says holds for every question, also where it is written in
  // another language or with other words
  const own = (await rows('own')).filter((r) => !byId.has(r.id))
  const { found, empty } = await withText(tx, [...ids.flatMap((id) => byId.get(id) ?? []), ...own], words, false)
  return { found, leftOut: all!.n - found.length - empty }
}

// ── the files of Knowledge ──────────────────────────────────────────────────

interface FileRow {
  id: string
  name: string
  date: string | null
}

/** Whether all the words of these files fit into the room. So many files never do, and are not measured. */
async function allFit(tx: OrgTx, files: readonly FileRow[]): Promise<boolean> {
  if (files.length > MEASURED) return false
  const [all] = await tx.named('specs.several_answers.files_size')<{ chars: number }>`
    select coalesce(sum(length(c.text)), 0)::float8 as chars from knowledge_chunks c join knowledge_files f on f.org_id = c.org_id and f.id = c.file_id and f.current_version = c.version
    where c.org_id = ${tx.orgId} and c.file_id = any(${textArray(files.map((f) => f.id))}::uuid[])`
  return all!.chars <= ROOM.files
}

async function filesFor(env: SeveralEnv, tx: OrgTx, { projectId, userId }: QuestionAsked, words: ReadonlySet<string>, there: ReadonlySet<string>, keptFrom: (ids: readonly string[]) => Promise<string[]>): Promise<{ found: Found[]; leftOut: number; kept: string[] }> {
  const scopes = await knowledgeReadScopes(tx, userId, projectId)
  if (!scopes.org && !scopes.projectId) return { found: [], leftOut: 0, kept: [] }
  // the files that count now and that the person may open. All of them: one that the search finds may stand anywhere in the alphabet
  const counting = () => tx.named('specs.several_answers.files')<FileRow>`
    select f.id, f.name, f.valid_from::text as date
    from knowledge_files f
    where f.org_id = ${tx.orgId} and f.status = 'ready' and f.withdrawn_at is null and ${inScopes(tx, scopes, projectId)} and ${isOpenTo(tx, userId)}
      and not exists (select 1 from knowledge_files w where w.org_id = f.org_id and w.id = f.superseded_by and w.status = 'ready' and ${countsInstead(tx)})
      and exists (select 1 from knowledge_chunks c where c.org_id = f.org_id and c.file_id = f.id and c.version = f.current_version and c.text <> '')
    order by f.project_id is null, ${nameOrder(tx, tx.fragment`f.name`)}, f.id`
  const everyone = await tx.readForModel(null, counting)
  const kept = new Set(await keptFrom(everyone.map((f) => f.id)))
  const open = everyone.filter((f) => !kept.has(f.id) && !there.has(f.id))
  const whole = async (f: FileRow, room: number): Promise<Found[]> => {
    const text = (await knowledgeFileText(tx, f.id))?.markdown ?? ''
    return text.trim() ? [{ id: f.id, fileId: f.id, name: f.name, kind: 'file', date: day(f.date), text: bestParts(text, words, room), marker: `[kb:${f.id}]` }] : []
  }
  if (await allFit(tx, open)) {
    const found: Found[] = []
    for (const f of open) found.push(...(await whole(f, ROOM.files)))
    return { found, leftOut: 0, kept: [...kept] }
  }
  const query = [...words].join(' ')
  const hits = env.retriever && query ? (await env.retriever.searchCounting(tx, { projectId, viewerId: userId, query, limit: 20, match: 'any', maxChars: ROOM.files })).hits : []
  const byId = new Map(open.map((f) => [f.id, f]))
  const best = [...new Set(hits.map((h) => h.fileId))].flatMap((id) => byId.get(id) ?? []).slice(0, MOST.files)
  const found: Found[] = []
  let room: number = ROOM.files
  for (const f of best) {
    if (room <= 0) break
    const [one] = await whole(f, Math.min(ONE.file, room))
    if (!one) continue
    found.push(one)
    room -= one.text.length
  }
  return { found, leftOut: open.length - found.length, kept: [...kept] }
}

// ── the code ────────────────────────────────────────────────────────────────

/** Passages of the code that share the words of the question. No index, no hit, or a search that fails: none. */
async function codeFor(env: SeveralEnv, orgId: string, { projectId, userId }: QuestionAsked, words: ReadonlySet<string>): Promise<Found[]> {
  const jobs = env.jobs()
  if (!jobs.searchCode || words.size === 0) return []
  const facts = await env.db.withOrg(orgId, (tx) => projectRunnerFacts(tx, projectId, opensOnDemand(jobs.flagEnabled, orgId)), { userId, name: 'specs.several_answers.repositories' })
  if (facts.repositoryIds.length === 0) return []
  try {
    // BRN-4: only the repositories that the person may open
    const own = narrowFacts(facts, jobs.personScope ? await jobs.personScope({ orgId, projectId, userId }) : null)
    if (own.repositoryNames.length === 0) return []
    const hits = (await jobs.searchCode({ orgId, projectId, workspaceId: facts.workspaceId, repositories: own.repositoryNames, query: [...words].join(' ').slice(0, 500), maxHits: MOST.code, maxChars: ROOM.code, actingFor: { userId } })) ?? []
    return hits.map((h) => ({ id: `${h.repository}/${h.path}:${h.startLine}`, name: `${h.path}:${h.startLine}-${h.endLine}`, kind: 'code', date: null, text: h.text, marker: `[code:${h.repository}/${h.path}:${h.startLine}]` }))
  } catch (err) {
    env.logger.warn('Ask several: the code could not be searched, the question goes on without it', { event: 'specs.several_answers.code_search_failed', org_id: orgId, error: err instanceof Error ? err.name : 'error' })
    return []
  }
}
