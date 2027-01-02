/**
 * AGT-4.3: what a question points the agent at, and the files it carries, without React.
 *
 * - **References** (`AgentChatReference`) come from the `@` picker (a document or one of its headings, a work item, a
 *   feedback item, a theme, a knowledge file, a member of the project) and from **Add to chat** (a passage the person
 *   selected in a document, work items, feedback items). The box keeps them as chips until the question is sent: the
 *   same item once, at most `referencesPerMessage` (30), and the passages at most `passageBytes` (64 KB in UTF-8) in
 *   all, as the platform takes them (`SendAgentChatMessageBody`).
 * - **Files** are refused in the box before anything is sent when the platform would refuse them: a type it does not
 *   take, an empty file, one over `attachmentMaxBytes` (25 MB), or one past `attachmentsPerMessage` (20) files that
 *   still count (refused and failed ones do not). The server checks the same again.
 * - A sent question's chips (`AgentChatMessageReference`, `AgentChatMessageAttachment`) link to the item, and a file to
 *   its download (`specs.agentChats.readAttachment`, a redirect to a signed URL).
 */
import { AGENT_CHAT_LIMITS, withoutBidiControls, type AgentChatMessageAttachment, type AgentChatMessageReference, type AgentChatReference, type AgentChatTurnChange, type MentionTarget } from '@nexgile/platform-client'
import type { PickedHeading } from '../../design-docs/mentions-model'
import { nameAndTell, tellTwins } from '../../by-name'
import { canBecomeSmaller } from '../../../host/files/photos'
import { knowledgeContentTypeOf } from '../../knowledge/model'
import { feedbackItemPath, knowledgePath, projectSettingsPath, themePath, workItemPath } from '../../paths'
import type { ChatPlace } from './answer'
import { documentPath } from './answer-changes'
import type { DraftFile } from './store'

/** What a chip names, for its kind word (a document's heading and passage have their own). */
export type ReferenceKind = AgentChatReference['kind'] | 'heading' | 'passage'

/** A chip of the box: an item the next question points the agent at. */
export interface DraftReference {
  /** The same item gives the same key (a passage: its document and its text). */
  key: string
  ref: AgentChatReference
  kind: ReferenceKind
  /** What the chip says. */
  label: string
  /** The platform answered that it is gone, or that the person may no longer read it (`reference_not_found`). */
  gone?: boolean
}

/** Why an item was not added to the box. */
export type ReferenceRefusal = 'duplicate' | 'tooMany' | 'passageTooLong' | 'passageEmpty'

const HEADING_SLUG = /^[\p{L}\p{N}-]{1,100}$/u
/** The start of a passage its chip shows. */
export const PASSAGE_CHIP_CHARS = 60

const utf8 = new TextEncoder()
export const utf8Bytes = (s: string): number => utf8.encode(s).length

/** A short hash of a passage's text, for its key (two passages of one document are two chips). */
function fnv1a(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

/** The key of a reference: its kind and id, a document's heading or passage too. */
export function referenceKey(ref: AgentChatReference): string {
  if (ref.kind !== 'document') return `${ref.kind}:${ref.id}`
  if (ref.passage !== undefined) return `document:${ref.id}~${ref.passage.length}.${fnv1a(ref.passage)}`
  return `document:${ref.id}#${ref.headingId ?? ''}`
}

/** A document's words in a chip and in the picker: its spec and title. */
export function documentLabel(target: Pick<MentionTarget, 'title' | 'specTitle'>): string {
  return target.specTitle ? `${target.specTitle}: ${target.title}` : target.title
}

/** The chip of what the picker offers (a component is no reference: null), or null without the item's id. `tell`: what tells it from another one of its name. */
export function refOfTarget(target: MentionTarget, heading: PickedHeading | null = null, tell: string | null = null): DraftReference | null {
  if (target.kind === 'document') {
    if (!target.documentId) return null
    const label = nameAndTell(documentLabel(target), tell)
    const headingId = heading && HEADING_SLUG.test(heading.slug) ? heading.slug : null
    const ref: AgentChatReference = headingId ? { kind: 'document', id: target.documentId, headingId } : { kind: 'document', id: target.documentId }
    return { key: referenceKey(ref), ref, kind: headingId ? 'heading' : 'document', label: headingId ? `${label} › ${heading!.text}` : label }
  }
  const id = target.itemId
  if (!id) return null
  const keyed = (kind: 'workItem' | 'feedbackItem' | 'theme'): DraftReference => {
    const ref = { kind, id } as AgentChatReference
    return { key: referenceKey(ref), ref, kind, label: target.ref ? `${target.ref} ${target.title}` : target.title }
  }
  switch (target.kind) {
    case 'work_item':
      return keyed('workItem')
    case 'feedback':
      return keyed('feedbackItem')
    case 'theme':
      return keyed('theme')
    case 'knowledge':
      return refOfFile({ id, name: nameAndTell(target.title, tell) })
    default:
      return null
  }
}

/** A file of the project's knowledge. */
export function refOfFile(file: { id: string; name: string }): DraftReference {
  const ref: AgentChatReference = { kind: 'knowledgeFile', id: file.id }
  return { key: referenceKey(ref), ref, kind: 'knowledgeFile', label: file.name }
}

/** A member of the project the picker offers. */
export interface PickedPerson {
  userId: string
  name: string
}

export function refOfMember(person: PickedPerson): DraftReference {
  const ref: AgentChatReference = { kind: 'member', id: person.userId }
  return { key: referenceKey(ref), ref, kind: 'member', label: person.name }
}

/** A work item, feedback item or theme Add to chat names from its list (its key, such as `NEX-12` or `FB-7`, and title). */
export function refOfItem(kind: 'workItem' | 'feedbackItem' | 'theme', item: { id: string; key: string; title: string }): DraftReference {
  const ref = { kind, id: item.id } as AgentChatReference
  return { key: referenceKey(ref), ref, kind, label: `${item.key} ${item.title}`.trim() }
}

/**
 * Text PostgreSQL can store (`isStorableText`): no NUL and no half of a surrogate pair (a selection's edge can cut an
 * emoji only in odd editors, but a pasted one may carry one).
 */
export function storableText(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === 0) continue
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += text[i]! + text[i + 1]!
        i++
      }
      continue
    }
    if (c >= 0xdc00 && c <= 0xdfff) continue
    out += text[i]!
  }
  return out
}

/** The start of a passage, on one line, for its chip. */
export function passageQuote(passage: string, max = PASSAGE_CHIP_CHARS): string {
  const line = passage.replace(/\s+/g, ' ').trim()
  const chars = [...line]
  return chars.length <= max ? line : `${chars.slice(0, max).join('').trimEnd()}…`
}

/**
 * Add to chat on a selected passage: the chip of the document with the passage (null when the selection holds only
 * white space). A passage over `passageBytes` is kept whole here and refused by `addReference` with a sentence.
 */
export function refOfPassage(documentId: string, documentTitle: string | null, text: string): DraftReference | null {
  const passage = storableText(text)
  if (!passage.trim()) return null
  const ref: AgentChatReference = { kind: 'document', id: documentId, passage }
  const quote = `“${passageQuote(passage)}”`
  return { key: referenceKey(ref), ref, kind: 'passage', label: documentTitle ? `${documentTitle}: ${quote}` : quote }
}

/** The UTF-8 bytes of the passages of a box's references. */
export function passageBytesOf(refs: readonly DraftReference[]): number {
  return refs.reduce((n, r) => n + (r.ref.kind === 'document' && r.ref.passage ? utf8Bytes(r.ref.passage) : 0), 0)
}

/** The box's references with `next` added, or why it was not. */
export function addReference(refs: readonly DraftReference[], next: DraftReference): { refs: DraftReference[]; refused: ReferenceRefusal | null } {
  if (refs.some((r) => r.key === next.key)) return { refs: [...refs], refused: 'duplicate' }
  if (refs.length >= AGENT_CHAT_LIMITS.referencesPerMessage) return { refs: [...refs], refused: 'tooMany' }
  if (next.ref.kind === 'document' && next.ref.passage !== undefined) {
    if (!next.ref.passage.trim()) return { refs: [...refs], refused: 'passageEmpty' }
    if (passageBytesOf(refs) + utf8Bytes(next.ref.passage) > AGENT_CHAT_LIMITS.passageBytes) return { refs: [...refs], refused: 'passageTooLong' }
  }
  return { refs: [...refs, next], refused: null }
}

const REFUSAL_KEYS: Readonly<Record<ReferenceRefusal, string>> = {
  duplicate: 'specs.agent.chat.refs.refused.duplicate',
  tooMany: 'specs.agent.chat.refs.refused.tooMany',
  passageTooLong: 'specs.agent.chat.refs.refused.passageTooLong',
  passageEmpty: 'specs.agent.chat.refs.refused.passageEmpty',
}

/** The sentence of a refused reference (its chip's words in it). */
export function referenceRefusalKey(refused: ReferenceRefusal): string {
  return REFUSAL_KEYS[refused]
}

/** A sent question's chip: where it leads (null: text only). */
export function messageRefHref(ref: AgentChatMessageReference, place: ChatPlace | null): string | null {
  if (!place) return null
  switch (ref.kind) {
    case 'document': {
      const path = documentPath({ documentId: ref.id, specSlug: ref.specSlug, kind: ref.documentKind as AgentChatTurnChange['kind'], name: ref.documentName }, place)
      if (path === null) return null
      return ref.headingId ? `${path}#${encodeURIComponent(ref.headingId)}` : path
    }
    case 'workItem':
      return workItemPath(place.orgSlug, place.projectKey, ref.key)
    case 'feedbackItem':
      return feedbackItemPath(place.orgSlug, place.projectKey, `FB-${ref.number}`)
    case 'theme':
      return themePath(place.orgSlug, place.projectKey, `THM-${ref.number}`)
    case 'knowledgeFile':
      // DOC-4: the knowledge page marks the file `?file=<id>` names
      return `${knowledgePath(place.orgSlug, place.projectKey)}?file=${encodeURIComponent(ref.id)}`
    case 'member':
      return projectSettingsPath(place.orgSlug, place.projectKey, 'members')
  }
}

/**
 * An item of a sent question, to send again. Of a passage only its start was kept, so the document stands for it.
 */
export function refOfSent(sent: AgentChatMessageReference): DraftReference {
  const whole = sent.kind === 'document' && sent.passage ? { ...sent, passage: null } : sent
  const ref: AgentChatReference = whole.kind === 'document' && whole.headingId ? { kind: 'document', id: whole.id, headingId: whole.headingId } : { kind: whole.kind, id: whole.id }
  return { key: referenceKey(ref), ref, kind: messageRefKind(whole), label: messageRefLabel(whole) }
}

/** A sent question's chip: its words. */
export function messageRefLabel(ref: AgentChatMessageReference): string {
  switch (ref.kind) {
    case 'document':
      if (ref.passage) return `${ref.title}: “${passageQuote(ref.passage.quote)}”`
      return ref.heading ? `${ref.title} › ${ref.heading}` : ref.title
    case 'workItem':
      return `${ref.key} ${ref.title}`
    case 'feedbackItem':
      return `FB-${ref.number} ${ref.title}`
    case 'theme':
      return `THM-${ref.number} ${ref.title}`
    case 'knowledgeFile':
    case 'member':
      return ref.name
  }
}

/** The words of a sent question's chips: of two documents that would say the same ("Requirements"), each with the short name of its spec or its own. */
export function messageRefLabels(refs: readonly AgentChatMessageReference[]): string[] {
  const told = tellTwins(refs, messageRefLabel, [(ref) => (ref.kind === 'document' ? ref.specSlug ?? ref.documentName ?? '' : '')], (ref) => `${ref.kind}:${ref.id}`)
  return refs.map((ref) => nameAndTell(messageRefLabel(ref), ref.kind === 'document' ? told.get(ref) : null))
}

/** A sent question's chip: its kind word. */
export function messageRefKind(ref: AgentChatMessageReference): ReferenceKind {
  if (ref.kind !== 'document') return ref.kind
  return ref.passage ? 'passage' : ref.headingId ? 'heading' : 'document'
}

const KIND_KEYS: Readonly<Record<ReferenceKind, string>> = {
  document: 'specs.agent.chat.refs.kind.document',
  heading: 'specs.agent.chat.refs.kind.heading',
  passage: 'specs.agent.chat.refs.kind.passage',
  workItem: 'specs.agent.chat.refs.kind.workItem',
  feedbackItem: 'specs.agent.chat.refs.kind.feedbackItem',
  theme: 'specs.agent.chat.refs.kind.theme',
  knowledgeFile: 'specs.agent.chat.refs.kind.knowledgeFile',
  member: 'specs.agent.chat.refs.kind.member',
}

/** A chip's kind word. */
export function referenceKindKey(kind: ReferenceKind): string {
  return KIND_KEYS[kind]
}

/** Where a sent file opens: the platform answers with a redirect to the file (signed for 5 minutes). */
export function attachmentFileHref(orgId: string, chatId: string, attachment: Pick<AgentChatMessageAttachment, 'id'>): string {
  return `/api/v1/orgs/${encodeURIComponent(orgId)}/agent-chats/${encodeURIComponent(chatId)}/attachments/${encodeURIComponent(attachment.id)}/file`
}

// ---- files ----

/** Why a picked, dropped or pasted file is not added. */
export type FileRefusal = 'type' | 'cannotReadHere' | 'empty' | 'tooLarge' | 'tooMany' | 'photo'

/** The largest file, in MB (its refusal's sentence says it). */
export const ATTACHMENT_MAX_MB = Math.round(AGENT_CHAT_LIMITS.attachmentMaxBytes / (1024 * 1024))

/** Why the platform would refuse `file` as the `count + 1`th file of the question, or null. */
export function fileRefusal(file: { name: string; type: string; size: number }, count: number): FileRefusal | null {
  if (!knowledgeContentTypeOf(file)) return 'type'
  if (file.size === 0) return 'empty'
  // a photo is made smaller on its way
  if (file.size > AGENT_CHAT_LIMITS.attachmentMaxBytes && !canBecomeSmaller(file)) return 'tooLarge'
  if (count >= AGENT_CHAT_LIMITS.attachmentsPerMessage) return 'tooMany'
  return null
}

const FILE_REFUSAL_KEYS: Readonly<Record<FileRefusal, string>> = {
  type: 'specs.agent.chat.files.refused.type',
  // DRD-11: a type that is taken, but not on this server
  cannotReadHere: 'specs.agent.chat.files.refused.cannotReadHere',
  empty: 'specs.agent.chat.files.refused.empty',
  tooLarge: 'specs.agent.chat.files.refused.tooLarge',
  tooMany: 'specs.agent.chat.files.refused.tooMany',
  photo: 'specs.project.errors.photoUnreadable',
}

export function fileRefusalKey(refused: FileRefusal): string {
  return FILE_REFUSAL_KEYS[refused]
}

/**
 * The name an attachment is created with (`AttachmentName`): one line without control characters or those that turn a name around, at most
 * `attachmentNameChars`, the end of a long name cut before its extension. A pasted screenshot without a name is
 * `image.png`, as browsers name it.
 */
export function attachmentNameOf(name: string, fallback = 'file'): string {
  const clean = withoutBidiControls(storableText(name))
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const out = clean || fallback
  const max = AGENT_CHAT_LIMITS.attachmentNameChars
  if (out.length <= max) return out
  const dot = out.lastIndexOf('.')
  const ext = dot > 0 && out.length - dot <= 16 ? out.slice(dot) : ''
  let base = out.slice(0, max - ext.length)
  // not half of a surrogate pair
  const last = base.charCodeAt(base.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) base = base.slice(0, -1)
  return `${base.trimEnd()}${ext}`
}

const FILE_STATUS_KEYS: Readonly<Record<Exclude<DraftFile['status'], 'refused' | 'failed'>, string>> = {
  waiting: 'specs.agent.chat.files.status.waiting',
  hashing: 'specs.agent.chat.files.status.hashing',
  uploading: 'specs.agent.chat.files.status.uploading',
  processing: 'specs.agent.chat.files.status.processing',
  ready: 'specs.agent.chat.files.status.ready',
  interrupted: 'specs.agent.chat.files.status.interrupted',
}

/** Why a file was refused or failed: the platform's reasons, then the box's own. */
const FILE_REASON_KEYS: Readonly<Record<string, string>> = {
  upload_rejected: 'specs.agent.chat.files.reason.upload_rejected',
  secret_in_attachment: 'specs.agent.chat.files.reason.secret_in_attachment',
  personal_data_in_attachment: 'specs.personalData.chat.refused',
  timeout: 'specs.agent.chat.files.reason.timeout',
  too_large: 'specs.agent.chat.files.reason.too_large',
  convert_error: 'specs.agent.chat.files.reason.convert_error',
  // DRD-13: a locked file; its password is entered for a knowledge file only
  needs_password: 'specs.agent.chat.files.reason.needs_password',
  rights_protected: 'specs.agent.chat.files.reason.rights_protected',
  upload: 'specs.agent.chat.files.reason.upload',
  disabled: 'specs.agent.chat.files.reason.disabled',
  quota: 'specs.agent.chat.files.reason.quota',
  tooFast: 'specs.agent.chat.files.reason.tooFast',
  chatGone: 'specs.agent.chat.files.reason.chatGone',
  gone: 'specs.agent.chat.files.reason.gone',
}

/** The words of a file's state in its chip (a refused or failed one: why). */
export function fileStatusKey(file: Pick<DraftFile, 'status' | 'reason'>): string {
  if (file.status !== 'refused' && file.status !== 'failed') return FILE_STATUS_KEYS[file.status]
  return (file.reason !== null && Object.hasOwn(FILE_REASON_KEYS, file.reason) ? FILE_REASON_KEYS[file.reason] : undefined) ?? 'specs.agent.chat.files.reason.unknown'
}
