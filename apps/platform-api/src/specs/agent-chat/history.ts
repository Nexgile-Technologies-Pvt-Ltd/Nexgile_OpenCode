/**
 * AGT-5: a person's chat history in Ask the agent: Rename, Pin, Archive (and their undoing), "read", and Download as
 * Markdown. Chats are personal, so this state is the chat's own (migration 0130: `pinned_at`, `archived_at`,
 * `last_read_at` on `spec_agent_chats`), and every function reads the chat through `ownChat` (404 for anyone but its
 * owner, a deleted chat and none alike).
 *
 * - `updateChat`: the title (one line, 1 to 200 characters, without bidirectional controls), `pinned` (at most
 *   `AGENT_CHAT_LIMITS.pinnedChats` per person and project, counted under an advisory lock of that person and project,
 *   so two tabs pinning at once cannot pass it: 422 `limit_reached`, `pinned_chats`) and `archived` (archiving unpins;
 *   pinning brings a chat back from the archive). Pressing Pin on a pinned chat, or Archive on an archived one, keeps
 *   its first time. None of it moves the chat in the list: `updated_at` is the last question or answer.
 *   LIV-6: `goOnDeclined` keeps when the person said "Not now" to going on in a new chat, so that they are asked once.
 * - `markChatRead`: every answer finished so far is read: `last_read_at` becomes the latest of now, the last answer's
 *   `finished_at` (an instance's clock may run ahead) and what it was.
 * - `chatMarkdown`: the chat as one Markdown file: its title, the project, then each message in order with its time
 *   (in the time zone the person asked for, UTC otherwise), a question's files and items by name, an answer's citations
 *   as links into the app (`PLATFORM_PUBLIC_URL` and the web app's paths, apps/web/src/specs/paths.ts), its proposals,
 *   and a Questions card's questions. LIV-6: a chat that goes on from another one begins with the summary of that one. AGT-9: a steer comes before the answer that read it, and a message that waits or
 *   could not start says so.
 *
 * None of these writes an audit row: they change only the person's own view of their own chats (and a title, which is
 * the start of a question: chat text is never audited). None is behind the kill switch `specs.agent_chat`.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, type AgentChatCitation, type AgentChatMessageReference, type UpdateAgentChatBody } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { sanitizeFileName } from '../../modules/storage/object-store.ts'
import { struckOf, takenMarkdown } from './asked.ts'
import { summaryAnswer } from './conversation.ts'
import { referenceJson } from './references.ts'
import { refuseUnofferedModel, refuseWord } from './models.ts'
import { ownChat, readChat, readMessages, steersBeforeTheirAnswers, type AgentChatMessageRow, type AgentChatRow } from './store.ts'

export interface ChatHistoryEnv {
  db: Db
  now: () => number
  /** AGT-7: the kill switch `specs.agent_chat_models` for the organisation and person (absent: on). */
  modelsOn?: boolean
  /** TIM-2: a chat may have a word in place of a named model (`chatWordsOn`). */
  wordsOn?: boolean
}

/** Line breaks and other control characters become one space; bidirectional controls go; at most 200 characters. */
export function cleanChatTitle(title: string): string {
  const line = title
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return [...line].slice(0, AGENT_CHAT_LIMITS.titleChars).join('')
}

/** AGT-5: Rename, Pin and Archive (and their undoing) of the person's own chat; the chat as it is now. */
export async function updateChat(env: ChatHistoryEnv, orgId: string, userId: string, chatId: string, body: UpdateAgentChatBody): Promise<AgentChatRow> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, chatId, userId, { lock: true })
      const at = new Date(env.now())
      let title = chat.title
      let pinnedAt = chat.pinnedAt
      let archivedAt = chat.archivedAt
      // AGT-7: a model the project's agent may use (models.ts), while choosing one is on; null is the default
      let modelConnection = chat.modelConnection
      let modelId = chat.modelId
      let modelWord = chat.modelWord
      if (body.model !== undefined) {
        if (env.modelsOn === false) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_chat_models' } })
        await refuseUnofferedModel(tx, chat.projectId, body.model)
        modelConnection = body.model?.connection ?? null
        modelId = body.model?.model ?? null
        if (body.model) modelWord = null
      }
      // TIM-2: a word takes the place of a named model, and the other way round
      if (body.modelWord !== undefined) {
        refuseWord(env.wordsOn === true, body.modelWord)
        modelWord = body.modelWord
        if (body.modelWord) {
          modelConnection = null
          modelId = null
        }
      }
      if (body.title !== undefined) {
        title = cleanChatTitle(body.title)
        if (title === '') throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.title', message: 'must not be empty' }] })
      }
      if (body.archived === true) {
        archivedAt ??= at
        pinnedAt = null
      } else if (body.archived === false) archivedAt = null
      if (body.pinned === false) pinnedAt = null
      else if (body.pinned === true) {
        archivedAt = null
        if (!pinnedAt) {
          await pinLock(tx, chat)
          const [row] = await tx.named('specs.agent_chat.pinned_count')<{ n: number }>`
            select count(*)::int as n from spec_agent_chats
            where org_id = ${tx.orgId} and project_id = ${chat.projectId} and user_id = ${userId} and deleted_at is null and pinned_at is not null and id <> ${chat.id}`
          if ((row?.n ?? 0) >= AGENT_CHAT_LIMITS.pinnedChats) {
            throw new ApiError('limit_reached', `At most ${AGENT_CHAT_LIMITS.pinnedChats} chats can be pinned in a project.`, {
              details: { limit: 'pinned_chats', max: AGENT_CHAT_LIMITS.pinnedChats },
            })
          }
          pinnedAt = at
        }
      }
      const goOnAnsweredAt = body.goOnDeclined ? (chat.goOnAnsweredAt ?? at) : chat.goOnAnsweredAt
      if (title !== chat.title || pinnedAt !== chat.pinnedAt || archivedAt !== chat.archivedAt || modelConnection !== chat.modelConnection || modelId !== chat.modelId || modelWord !== chat.modelWord || goOnAnsweredAt !== chat.goOnAnsweredAt) {
        await tx.named('specs.agent_chat.update')`
          update spec_agent_chats set title = ${title}, pinned_at = ${pinnedAt}, archived_at = ${archivedAt},
            model_connection = ${modelConnection}, model_id = ${modelId}, model_word = ${modelWord}, continue_offered_at = ${goOnAnsweredAt}
          where id = ${chat.id} and org_id = ${tx.orgId}`
      }
      const now = await readChat(tx, chat.id)
      if (!now) throw new Error('spec_agent_chats: the chat went away under its lock')
      return now
    },
    { userId, name: 'specs.agent_chat.update' },
  )
}

/** Pins of one person in one project are counted one change at a time. */
async function pinLock(tx: OrgTx, chat: Pick<AgentChatRow, 'projectId' | 'userId'>): Promise<void> {
  await tx.named('specs.agent_chat.pin_lock')`select pg_advisory_xact_lock(hashtextextended(${`spec_agent_chats.pins:${tx.orgId}:${chat.projectId}:${chat.userId}`}, 0))`
}

/** AGT-5: the person read their chat: every answer finished so far is read. */
export async function markChatRead(env: ChatHistoryEnv, orgId: string, userId: string, chatId: string): Promise<{ projectId: string }> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, chatId, userId)
      const at = new Date(env.now())
      await tx.named('specs.agent_chat.mark_read')`
        update spec_agent_chats c set last_read_at = greatest(c.last_read_at, ${at}::timestamptz,
          (select max(m.finished_at) from spec_agent_chat_messages m where m.org_id = c.org_id and m.chat_id = c.id and m.role = 'agent'))
        where c.id = ${chat.id} and c.org_id = ${tx.orgId}`
      return { projectId: chat.projectId }
    },
    { userId, name: 'specs.agent_chat.read_mark' },
  )
}

// ── Download as Markdown ────────────────────────────────────────────────────

export interface ChatExportPlace {
  /** `PLATFORM_PUBLIC_URL`, without a trailing slash. */
  publicUrl: string
  orgSlug: string
  projectKey: string
  projectName: string
}

export interface ChatMarkdownOptions {
  /** An IANA time zone (the person's); UTC when absent or unknown. */
  timeZone?: string | undefined
  /** When the file is made. */
  now: Date
}

/** The person's own chat as Markdown, with its file name; 404 for anyone else's. */
export async function exportChat(
  env: ChatHistoryEnv & { publicUrl: string },
  orgId: string,
  userId: string,
  chatId: string,
  timeZone: string | undefined,
): Promise<{ markdown: string; fileName: string; projectId: string }> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, chatId, userId)
      const [project] = await tx.named('specs.agent_chat.export_place')<{ key: string; name: string; orgSlug: string }>`
        select p.key, p.name, o.slug as "orgSlug" from spec_projects p join organizations o on o.id = p.org_id
        where p.org_id = ${tx.orgId} and p.id = ${chat.projectId}`
      if (!project) throw new ApiError('not_found')
      const messages = await readMessages(tx, chat.id)
      const place: ChatExportPlace = { publicUrl: env.publicUrl.replace(/\/+$/, ''), orgSlug: project.orgSlug, projectKey: project.key, projectName: project.name }
      return { markdown: chatMarkdown(chat, messages, place, { timeZone, now: new Date(env.now()) }), fileName: chatFileName(chat.title), projectId: chat.projectId }
    },
    { userId, name: 'specs.agent_chat.export_md' },
  )
}

/** `<title>.md` without characters a file system refuses (at most 80 characters of the title); `chat.md` without one. */
export function chatFileName(title: string): string {
  const base = [
    ...cleanChatTitle(title)
      .replace(/[<>:"/\\|?*]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+|(?<!\.)\.+$/g, ''),
  ]
    .slice(0, 80)
    .join('')
    .trim()
  return sanitizeFileName(`${base || 'chat'}.md`)
}

/** A known IANA time zone, or null. */
export function knownTimeZone(timeZone: string | undefined): string | null {
  if (!timeZone) return null
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone
  } catch {
    return null
  }
}

/** `2026-12-19 10:02` in the time zone. */
export function stamp(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}`
}

const enc = encodeURIComponent

/** A link's words in Markdown: brackets and backslashes escaped, one line. */
function linkText(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/([\\[\]])/g, '\\$1')
}

/** A link's address in Markdown: inside `<…>`, so spaces and parentheses need nothing more; `<`, `>` and spaces encoded. */
function linkUrl(url: string): string {
  return `<${url.replace(/[<>\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)}>`
}

function link(text: string, url: string | null): string {
  return url ? `[${linkText(text)}](${linkUrl(url)})` : linkText(text)
}

/** The project's page in the web app (apps/web/src/specs/paths.ts `projectPath`). */
function projectUrl(place: ChatExportPlace): string {
  return `${place.publicUrl}/o/${enc(place.orgSlug)}/specs/${enc(place.projectKey)}`
}

const SPEC_PAGE_KINDS = new Set(['requirements', 'design', 'tasks', 'bugfix'])

/** Where a citation leads in the app (the web app's `citationHref`, absolute), or null (an attached file). */
export function citationUrl(c: AgentChatCitation, place: ChatExportPlace): string | null {
  if (c.kind === 'code') return /^https?:\/\//i.test(c.url) ? c.url : null
  if (c.kind === 'file') return null
  // AGT-8: a web page the answer's tools listed or read (the server kept only those)
  if (c.kind === 'web') return /^https?:\/\//i.test(c.url) ? c.url : null
  const project = projectUrl(place)
  if (c.kind === 'kb') return `${project}/knowledge/${c.fileId}${c.version && c.passage ? `?version=${c.version}&passage=${c.passage}` : ''}`
  if (c.kind === 'item') return `${project}/items/${enc(c.key)}`
  const hash = c.blockId ? `#${enc(c.blockId)}` : ''
  if (c.specSlug && SPEC_PAGE_KINDS.has(c.documentKind)) return `${project}/s/${enc(c.specSlug)}/${c.documentKind}${hash}`
  // DSI-1: a spec has up to ten contracts, so one is opened by its document's id
  if (c.specSlug && c.documentKind === 'contract') return `${project}/s/${enc(c.specSlug)}/contract/${enc(c.documentId)}`
  if (c.documentName) return `${project}/product/${enc(c.documentName)}${hash}`
  return null
}

/** AGT-8: a web page's site, without `www.` (the web app's `webHost`); null when the address does not parse. */
function webHost(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || null
  } catch {
    return null
  }
}

/** A citation's words (the web app's `citationLabel`). */
export function citationText(c: AgentChatCitation): string {
  if (c.kind === 'web') {
    const host = webHost(c.url)
    return !host || c.title === host ? (host ?? c.url) : `${c.title} · ${host}`
  }
  if (c.kind === 'code') return `${c.repository}/${c.path}${c.line ? `:${c.line}` : ''}${c.release ? ` · ${c.release}` : ''}`
  if (c.kind === 'kb') return c.section ? `${c.title} › ${c.section}` : c.title
  if (c.kind === 'item') return `${c.key} ${c.title}`
  if (c.kind === 'file') return c.name
  return [c.specName, c.title, c.heading].filter(Boolean).join(' › ')
}

/** An item a question pointed the agent at, by name. */
function referenceText(r: AgentChatMessageReference): string {
  switch (r.kind) {
    case 'document':
      if (r.passage) return `${r.title}: “${r.passage.quote}”`
      return r.heading ? `${r.title} › ${r.heading}` : r.title
    case 'workItem':
      return `${r.key} ${r.title}`
    case 'feedbackItem':
      return `FB-${r.number} ${r.title}`
    case 'theme':
      return `THM-${r.number} ${r.title}`
    case 'knowledgeFile':
    case 'member':
      return r.name
  }
}

/**
 * An answer's text with each citation's marker made a link (each marker once, the longest first). A marker the agent
 * wrote as code (between backticks, as it writes paths) loses them: a link inside code would stand there as its source.
 */
export function linkedAnswerText(text: string, citations: readonly AgentChatCitation[], place: ChatExportPlace): string {
  let out = text
  for (const c of [...citations].sort((a, b) => b.marker.length - a.marker.length)) {
    if (!out.includes(c.marker)) continue
    const cited = link(citationText(c), citationUrl(c, place))
    out = out.split(`\`${c.marker}\``).join(cited).split(c.marker).join(cited)
  }
  return out
}

const KB = 1024

function size(bytes: number): string {
  if (bytes < KB) return `${bytes} B`
  if (bytes < KB * KB) return `${Math.round(bytes / KB)} KB`
  return `${(bytes / KB / KB).toFixed(1)} MB`
}

/** The chat as one Markdown file (see the module's comment). */
export function chatMarkdown(chat: AgentChatRow, all: readonly AgentChatMessageRow[], place: ChatExportPlace, opts: ChatMarkdownOptions): string {
  const messages = all.filter((m) => !m.isSummary)
  const summary = summaryAnswer(all)
  const zone = knownTimeZone(opts.timeZone) ?? 'UTC'
  const when = (at: Date) => `${stamp(at, zone)} (${zone})`
  const out: string[] = []
  out.push(`# ${(chat.title || 'Untitled chat').replace(/\s+/g, ' ')}`, '')
  out.push(`- Project: ${link(`${place.projectName} (${place.projectKey})`, projectUrl(place))}`)
  out.push(`- Started: ${when(chat.createdAt)}`)
  if (chat.automationName) out.push(`- Started by the automation: ${linkText(chat.automationName)}`)
  out.push(`- Downloaded: ${when(opts.now)}`)
  out.push(`- Messages: ${messages.length}`, '')
  if (summary?.status === 'done') out.push('---', '', `## Summary of the chat before this one · ${when(summary.editedAt ?? summary.finishedAt ?? summary.createdAt)}`, '', linkedAnswerText(summary.text, summary.citations, place), '')
  // AGT-9: a steer comes right before the answer that read it, and what still waits comes last, in the order it is asked
  const waits = (m: AgentChatMessageRow) => m.status === 'queued'
  const waiting = messages.filter(waits).sort((a, b) => (a.queuedAt ?? a.createdAt).getTime() - (b.queuedAt ?? b.createdAt).getTime())
  for (const m of [...steersBeforeTheirAnswers(messages.filter((m) => !waits(m))), ...waiting]) {
    out.push('---', '')
    if (m.role === 'person') {
      // AGT-9: a message sent while an answer streamed is dated when it was sent
      out.push(`## You · ${when(m.queuedAt ?? m.createdAt)}`, '')
      if (m.steeredInto) out.push('_Sent while the agent answered; the answer below read it._', '')
      else if (m.status === 'queued' || m.status === 'steering') out.push('_Waiting for the answer before it to end when this file was made._', '')
      else if (m.status === 'failed') out.push(`_Could not start after the answer before it${m.errorCode ? ` (${m.errorCode})` : ''}._`, '')
      if (m.text.trim()) out.push(m.text, '')
      if (m.references.length > 0) out.push(`Items: ${m.references.map((r) => linkText(referenceText(referenceJson(r)))).join('; ')}`, '')
      if (m.attachments.length > 0) out.push(`Files: ${m.attachments.map((a) => `${linkText(a.name)} (${size(a.sizeBytes)})`).join('; ')}`, '')
      if (m.skills.length > 0) out.push(`Skill: ${m.skills.map((s) => linkText(s.title)).join('; ')}`, '')
      continue
    }
    out.push(`## Agent · ${when(m.finishedAt ?? m.createdAt)}`, '')
    const text = linkedAnswerText(m.text, m.citations, place)
    if (text.trim()) out.push(text, '')
    for (const c of m.citations) {
      if (c.kind === 'code' && c.misquoted) out.push(`_Of the ${c.misquoted.lines} lines of code beside ${link(citationText(c), citationUrl(c, place))}, ${c.misquoted.missing} ${c.misquoted.missing === 1 ? 'is' : 'are'} not in that file._`, '')
    }
    if (m.status === 'streaming') out.push('_Still being written when this file was made._', '')
    else if (m.status === 'failed') out.push(`_The answer failed${m.errorCode ? ` (${m.errorCode})` : ''}._`, '')
    else if (m.status === 'canceled') out.push('_Canceled._', '')
    if (m.proposals.length > 0) {
      out.push('Proposed:', '')
      for (const p of m.proposals) out.push(`- ${linkText(p.summary)}${p.applied ? ' (applied)' : 'takenBack' in p && p.takenBack ? ' (taken back)' : ''}`)
      out.push('')
    }
    if (m.taken) out.push(takenMarkdown(m.taken, struckOf(m.id, messages)), '')
    if (m.questions && m.questions.length > 0) {
      out.push('Questions:', '')
      m.questions.forEach((q, i) => {
        out.push(`${i + 1}. ${q.text.replace(/\s+/g, ' ')}`)
        if (q.kind === 'choice') for (const o of q.options) out.push(`   - ${linkText(o.label)}${q.recommended === o.id ? ' (recommended)' : ''}`)
      })
      out.push('')
    }
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}
