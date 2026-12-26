/**
 * SRC-6 (#908): who can read the files that a connection copies, in words, and what an Admin chooses about it: the same
 * people as at the source, people they name, or everyone where the files go.
 */
import { KNOWLEDGE_COMPANY_RIGHTS, KNOWLEDGE_KINDS_WITHOUT_READERS, KNOWLEDGE_READERS_MAX_PEOPLE, type KnowledgeConnectionKind, type KnowledgeFileReaders, type KnowledgeReadersBody, type KnowledgeReadersResult, type KnowledgeReadersRule, type KnowledgeReaderStand, type KnowledgeSource } from '@nexgile/platform-client'
import { mergeSettings } from '../../settings/merge-settings'
import { codeOf, detailString } from '../../shell/errors'
import type { SpecsProblem } from '../specs-errors'
import { sourceProblem } from './sources-model'

export interface ReadersDraft {
  rule: KnowledgeReadersRule
  /** Kept when another answer is looked at. */
  people: readonly string[]
  /** The second yes that `everyone` needs. */
  sure: boolean
}

export const NEW_READERS: ReadersDraft = { rule: 'source', people: [], sure: false }

const SYSTEMS: Readonly<Record<string, string>> = { confluence_cloud: 'Confluence', confluence_datacenter: 'Confluence', sharepoint: 'SharePoint', google_drive: 'Google Drive', notion: 'Notion', slack: 'Slack', teams: 'Microsoft Teams' }
/** What people call the place a source reads; null for a kind this page does not know. */
export const systemOf = (kind: string): string | null => (Object.hasOwn(SYSTEMS, kind) ? SYSTEMS[kind]! : null)

/** Whether the source tells who may open a file there; of one that does not, an Admin has to say it. */
export const tellsReaders = (kind: string): boolean => !KNOWLEDGE_KINDS_WITHOUT_READERS.includes(kind as KnowledgeConnectionKind)

/**
 * The answer that is shown first where "the same people as at the source" is none of the answers: the narrower one of the
 * others. `alone`: a personal space, which has nobody to choose.
 */
export const withoutSourceRule = (draft: ReadersDraft, alone: boolean): ReadersDraft => (draft.rule === 'source' ? { ...draft, rule: alone ? 'everyone' : 'people' } : draft)

/** What is missing before the answer can be sent; null when nothing is. */
export function readersFault(draft: ReadersDraft): { at: 'people' | 'sure'; key: string } | null {
  if (draft.rule === 'people' && draft.people.length === 0) return { at: 'people', key: 'specs.knowledge.readers.peopleMissing' }
  if (draft.rule === 'everyone' && !draft.sure) return { at: 'sure', key: 'specs.knowledge.readers.everyoneMissing' }
  return null
}

/** The answer as it is sent; only for one without a fault. */
export function readersBody(draft: ReadersDraft): KnowledgeReadersBody {
  if (draft.rule === 'people') return { rule: 'people', people: [...draft.people] }
  return draft.rule === 'everyone' ? { rule: 'everyone', confirmed: true } : { rule: 'source' }
}

/** Somebody else changed who reads the source meanwhile: their answer (`now`) with what this person changed in `before`. "Everyone" is asked again. */
export function readersOfBoth(draft: ReadersDraft, before: KnowledgeReadersResult, now: KnowledgeReadersResult): ReadersDraft {
  return { ...mergeSettings({ rule: draft.rule, people: draft.people }, before, now), sure: false }
}

export const isFull = (people: readonly string[]): boolean => people.length >= KNOWLEDGE_READERS_MAX_PEOPLE

export interface CountedWords {
  key: string
  count?: number
}

/** Who "everyone" is: SRC-8: of a source that is shared with projects, whoever can open one of them. */
const EVERYONE = {
  shared: { answer: 'specs.knowledge.readers.everyoneShared', warning: 'specs.knowledge.readers.everyoneSharedWarning', row: 'specs.knowledge.readers.row.everyoneShared', file: 'specs.knowledge.readers.file.everyoneShared' },
  org: { answer: 'specs.knowledge.readers.everyoneOrg', warning: 'specs.knowledge.readers.everyoneOrgWarning', row: 'specs.knowledge.readers.row.everyoneOrg', file: 'specs.knowledge.readers.file.everyoneOrg' },
  project: { answer: 'specs.knowledge.readers.everyoneProject', warning: 'specs.knowledge.readers.everyoneProjectWarning', row: 'specs.knowledge.readers.row.everyoneProject', file: 'specs.knowledge.readers.file.everyoneProject' },
} as const
export const everyoneWords = (projectId: string | null, shared: boolean) => EVERYONE[shared ? 'shared' : projectId === null ? 'org' : 'project']

/** Who reads the files of a source, for its row. */
export function rowReaders(source: Pick<KnowledgeSource, 'readers' | 'projectId' | 'shared'>): CountedWords | null {
  const { readers } = source
  if (!readers) return null
  if (readers.rule === 'source') return { key: 'specs.knowledge.readers.row.source' }
  if (readers.rule === 'people') return { key: 'specs.knowledge.readers.row.people', count: readers.people ?? 0 }
  return { key: everyoneWords(source.projectId, source.shared).row }
}

const STANDS: Readonly<Record<Exclude<KnowledgeReaderStand, 'known'>, string>> = {
  not_chosen: 'specs.knowledge.readers.you.notChosen',
  no_match: 'specs.knowledge.readers.you.noMatch',
  address_not_verified: 'specs.knowledge.readers.you.notVerified',
  not_read_yet: 'specs.knowledge.readers.you.notReadYet',
}
/**
 * Why the person who looks sees none of the files; null when they are one of the readers. Who may change the list is not sent to somebody else.
 * `closed`: the source that says who reads them cannot be asked any more, so nobody does, also who could before.
 */
export function standKey(stand: KnowledgeReaderStand, canChange: boolean, closed = false): string | null {
  if (closed) return canChange ? 'specs.knowledge.readers.you.letGoManager' : 'specs.knowledge.readers.you.letGo'
  if (stand === 'known') return null
  return stand === 'not_chosen' && canChange ? 'specs.knowledge.readers.you.notChosenManager' : STANDS[stand]
}

/** Who reads one file. */
export function fileReaders(readers: KnowledgeFileReaders, projectId: string | null): CountedWords {
  if (readers.rule === 'everyone') return { key: everyoneWords(projectId, readers.shared).file }
  return { key: readers.rule === 'people' ? 'specs.knowledge.readers.file.people' : 'specs.knowledge.readers.file.source', count: readers.people ?? 0 }
}

/** An open list: a reason this page does not know reads as a general sentence. */
const CLOSED: Readonly<Record<string, string>> = {
  not_read_yet: 'specs.knowledge.readers.closed.notReadYet',
  source_gone: 'specs.knowledge.readers.closed.sourceGone',
  // SRC-6.3
  no_right: 'specs.knowledge.readers.closed.noRight',
  not_found: 'specs.knowledge.readers.closed.notFound',
  above_unknown: 'specs.knowledge.readers.closed.aboveUnknown',
  own_permissions: 'specs.knowledge.readers.closed.ownPermissions',
  check_failed: 'specs.knowledge.readers.closed.checkFailed',
  // SRC-9
  access_ended: 'specs.knowledge.readers.closed.accessEnded',
  // SRC-7
  unknown_kind: 'specs.knowledge.readers.closed.unknownKind',
  group_too_large: 'specs.knowledge.readers.closed.groupTooLarge',
  group_levels: 'specs.knowledge.readers.closed.groupLevels',
  only_anyone_link: 'specs.knowledge.readers.closed.onlyAnyoneLink',
  groups_unread: 'specs.knowledge.readers.closed.groupsUnread',
  company_unread: 'specs.knowledge.readers.closed.companyUnread',
  nobody_named: 'specs.knowledge.readers.closed.nobodyNamed',
  nobody_here: 'specs.knowledge.readers.closed.nobodyHere',
  nobody_chosen: 'specs.knowledge.readers.closed.nobodyChosen',
}
export const closedKey = (reason: string): string => (Object.hasOwn(CLOSED, reason) ? CLOSED[reason]! : 'specs.knowledge.readers.closed.other')

const TODO: Readonly<Record<string, string>> = {
  not_read_yet: 'specs.knowledge.readers.closed.todo.wait',
  source_gone: 'specs.knowledge.readers.closed.todo.choose',
  no_right: 'specs.knowledge.readers.closed.todo.rights',
  not_found: 'specs.knowledge.readers.closed.todo.deleted',
  above_unknown: 'specs.knowledge.readers.closed.todo.move',
  own_permissions: 'specs.knowledge.readers.closed.todo.choose',
  check_failed: 'specs.knowledge.readers.closed.todo.connection',
  access_ended: 'specs.knowledge.readers.closed.todo.signIn',
  unknown_kind: 'specs.knowledge.readers.closed.todo.share',
  group_too_large: 'specs.knowledge.readers.closed.todo.smallerGroup',
  group_levels: 'specs.knowledge.readers.closed.todo.innerGroup',
  only_anyone_link: 'specs.knowledge.readers.closed.todo.share',
  groups_unread: 'specs.knowledge.readers.closed.todo.rights',
  nobody_named: 'specs.knowledge.readers.closed.todo.share',
  nobody_here: 'specs.knowledge.readers.closed.todo.invite',
  nobody_chosen: 'specs.knowledge.readers.closed.todo.choose',
}
/** What opens such a file, with the right that is missing at a source of this kind. */
export function closedTodo(reason: string, kind: string): { key: string; right?: string } {
  const right = reason === 'company_unread' && Object.hasOwn(KNOWLEDGE_COMPANY_RIGHTS, kind) ? KNOWLEDGE_COMPANY_RIGHTS[kind as KnowledgeConnectionKind][0] : undefined
  if (right) return { key: 'specs.knowledge.readers.closed.todo.companyRight', right }
  return { key: Object.hasOwn(TODO, reason) ? TODO[reason]! : 'specs.knowledge.readers.closed.todo.choose' }
}

/** The sentence of a refused answer. */
export function readersProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'validation_failed') {
    const details = (error as { details?: unknown }).details
    if (Array.isArray(details) && details.some((d: { path?: unknown }) => typeof d?.path === 'string' && /(^|\.)people\./.test(d.path))) return { key: 'specs.knowledge.readers.errors.notMember' }
  }
  const reason = codeOf(error) === 'conflict' ? detailString(error, 'reason') : null
  if (reason === 'source_removed') return { key: 'specs.knowledge.readers.errors.beingRemoved' }
  if (reason === 'readers_not_told') return { key: 'specs.knowledge.readers.errors.notTold' }
  if (reason === 'source_disconnected') return { key: 'specs.knowledge.readers.errors.disconnected' }
  return sourceProblem(error)
}
