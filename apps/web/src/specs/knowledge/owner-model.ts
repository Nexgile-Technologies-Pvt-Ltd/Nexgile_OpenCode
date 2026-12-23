/** TRC-5: the words for who keeps a knowledge file, without React. */
import type { KnowledgeFileOwner } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import type { Words } from './validity-model'

/** The kill switch: while off, no owner is shown, and nobody can be named or asked. */
export const KNOWLEDGE_OWNERS_FLAG = 'specs.knowledge_owners'

export const hasOwner = (owner: KnowledgeFileOwner): boolean => owner.userId !== null || owner.name !== null

/** "Kept by Ada", or that nobody is known. */
export function ownerWords(owner: KnowledgeFileOwner, unnamed: string): Words {
  return hasOwner(owner) ? { key: 'specs.knowledge.owner.by', values: { name: owner.name ?? unnamed } } : { key: 'specs.knowledge.owner.none', values: {} }
}

/** Who says it, and for a role, a team or somebody who is no member, that nobody can be asked there; null while nobody is known. */
export function ownerSaidWords(owner: KnowledgeFileOwner, someone: string): Words | null {
  if (owner.by === 'source') return { key: owner.userId === null ? 'specs.knowledge.owner.bySourceNoAccount' : 'specs.knowledge.owner.bySource', values: {} }
  if (owner.by !== 'person') return null
  return { key: 'specs.knowledge.owner.byPerson', values: { name: owner.personName ?? someone, date: owner.at === null ? '' : formatDate(owner.at) } }
}

/** The server's answer to a member who has no role on the file's project, or left meanwhile: they could not be asked. */
export function ownerRefused(error: unknown): boolean {
  const { code, details } = (typeof error === 'object' && error !== null ? error : {}) as { code?: unknown; details?: unknown }
  return code === 'validation_failed' && Array.isArray(details) && details.some((d: { path?: unknown } | null) => d?.path === 'body.owner.userId')
}
