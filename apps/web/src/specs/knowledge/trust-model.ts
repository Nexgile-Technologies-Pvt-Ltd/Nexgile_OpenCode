/** SRC-16: the words for how much a source or a file counts, without React. */
import { countsMore, KNOWLEDGE_TRUST_LEVELS, type KnowledgeFile, type KnowledgeTrustLevel } from '@nexgile/platform-client'

/** The kill switch: while off, nothing shows a level and nobody can set one. */
export const KNOWLEDGE_TRUST_FLAG = 'specs.knowledge_trust'

export const LEVELS: Record<KnowledgeTrustLevel, { name: string; choose: string; about: string; look: string }> = {
  approved: { name: 'specs.knowledge.trust.approved', choose: 'specs.knowledge.trust.choose.approved', about: 'specs.knowledge.trust.about.approved', look: 'border-success/40 text-success' },
  working: { name: 'specs.knowledge.trust.working', choose: 'specs.knowledge.trust.choose.working', about: 'specs.knowledge.trust.about.working', look: 'border-border text-foreground/70' },
  conversation: { name: 'specs.knowledge.trust.conversation', choose: 'specs.knowledge.trust.choose.conversation', about: 'specs.knowledge.trust.about.conversation', look: 'border-info/40 text-info' },
}

/** `null`: as its source has it. */
export interface LevelChoice {
  level: KnowledgeTrustLevel | null
  /** Only an Owner or Admin of the organisation gives it. */
  locked: boolean
}

type TrustedFile = Pick<KnowledgeFile, 'trust' | 'source'>

/** Whether this person may change the file's level: what is approved only an Owner or Admin changes. */
export const mayChange = ({ trust }: TrustedFile, isAdmin: boolean): boolean => trust !== undefined && (isAdmin || trust.level !== 'approved')

/** The levels a person can choose for a file. Without a source there is none to go back to: working material is what it has. */
export function choicesOf({ trust, source }: TrustedFile, isAdmin: boolean): LevelChoice[] {
  const own = trust?.sourceLevel ?? 'working'
  const locked = (level: KnowledgeTrustLevel) => !isAdmin && (level === 'approved' || countsMore(level, own))
  return [...(source ? [{ level: null, locked: locked(own) }] : []), ...KNOWLEDGE_TRUST_LEVELS.map((level) => ({ level, locked: locked(level) }))]
}

/** What the form has chosen when it opens. */
export const chosenOf = ({ trust, source }: TrustedFile): KnowledgeTrustLevel | null => (trust?.set?.holds ? trust.set.level : source ? null : (trust?.level ?? 'working'))

/** What is sent for a choice: a file without a source that is working material needs no word of a person for it. */
export const levelToSend = ({ source }: TrustedFile, level: KnowledgeTrustLevel | null): KnowledgeTrustLevel | null => (!source && level === 'working' ? null : level)

/** Why the file has its level, for its row; null when there is nothing to say. */
export function whyOf({ trust }: TrustedFile): { key: string; at?: string; name?: string | null } | null {
  if (!trust) return null
  if (trust.set) return { key: trust.set.holds ? 'specs.knowledge.trust.setBy' : 'specs.knowledge.trust.ended', at: trust.set.at, name: trust.set.personName }
  return trust.level === 'working' ? null : { key: 'specs.knowledge.trust.bySource' }
}
