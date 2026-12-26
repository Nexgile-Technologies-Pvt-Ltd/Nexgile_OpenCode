/**
 * SCP-12: which topics a check goes through and what of the agent's answer is taken, from texts alone: `project.ts` reads
 * and writes the rows, and the skill harness (`apps/platform-api/test/skill-harness`) uses the same functions on its
 * made-up projects.
 */
import { TOPIC_FINDINGS, TOPIC_LIMITS, type TopicFinding } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { QualitySystem } from '@nexgile/spec-model/quality-catalogue'
import { topicsFor } from '@nexgile/spec-model/topic-catalogue'
import { hasText, saysOneOf, topicPassages, topicPlaces, type TopicDocument, type TopicPassage } from '@nexgile/spec-model/topic-passages'
import type { KnownTopic } from './own.ts'

/** The kinds of document that say something about the product. Tasks repeat them; skills and contracts are for others. */
export const TOPIC_DOCUMENT_KINDS = ['requirements', 'bugfix', 'design', 'feature', 'product', 'steering', 'system_design'] as const

export interface TopicToCheck extends KnownTopic {
  passages: Array<TopicPassage & { title: string }>
}

export interface TopicsToCheck {
  systems: QualitySystem[]
  /** A person chose the kinds of system. */
  isChosen: boolean
  topics: TopicToCheck[]
  /** Topics that a person called not relevant: nobody asks for them again. */
  excluded: Array<{ id: string; name: string; reason: string }>
  /** Documents that say anything: a new one has headings alone. */
  documents: number
  /** Documents past what one check looks through. */
  unread: number
}

/** The topics of these kinds of system without those a person took out (`reasons`, by topic), each with its passages. */
export function topicsWithPassages(known: readonly KnownTopic[], systems: readonly QualitySystem[], reasons: ReadonlyMap<string, string>, documents: ReadonlyArray<TopicDocument & { title: string }>): Pick<TopicsToCheck, 'topics' | 'excluded' | 'documents'> {
  const mine = topicsFor(systems, known)
  const topics = mine.filter((t) => !reasons.has(t.id))
  const written = documents.filter((d) => hasText(d.markdown))
  const titles = new Map(written.map((d) => [d.id, d.title]))
  const passages = topicPassages(topics, written.map((d) => ({ id: d.id, kind: d.kind, markdown: redactSecretsInText(d.markdown) })))
  return {
    topics: topics.map((t) => ({ ...t, passages: (passages.get(t.id) ?? []).map((p) => ({ ...p, title: titles.get(p.documentId) ?? '' })) })),
    excluded: mine.filter((t) => reasons.has(t.id)).map((t) => ({ id: t.id, name: t.name, reason: reasons.get(t.id)! })),
    documents: written.length,
  }
}

/** Finds words in documents: each one is read once. */
export function finder<D extends TopicDocument>(documents: readonly D[]) {
  const byId = new Map(documents.map((d) => [d.id, d]))
  const open = new Map<string, ReturnType<typeof topicPlaces>>()
  return {
    document: (id: string) => byId.get(id),
    find: (id: string, quote: string) => {
      const document = byId.get(id)
      if (!document) return null
      const find = open.get(id) ?? topicPlaces(redactSecretsInText(document.markdown), document.kind)
      open.set(id, find)
      return find(quote)
    },
  }
}

/** Why a topic is not taken. */
export const TOPIC_PROBLEMS = ['unknown_topic', 'other_system', 'excluded', 'twice', 'no_proof', 'proof_not_found', 'document_not_found', 'no_note', 'beside_the_question'] as const
export type TopicProblem = (typeof TOPIC_PROBLEMS)[number]

export interface FoundTopic {
  topic: string
  finding: TopicFinding
  note?: string | undefined
  proofs?: ReadonlyArray<{ documentId: string; quote: string }> | undefined
}

export interface RecordedTopics {
  /** One for each topic named, in their order: null when it was taken. */
  problems: Array<{ problem: TopicProblem; proof?: number } | null>
  counts: Record<TopicFinding, number>
  /** Topics of the project that no check has said anything about yet. */
  left: Array<{ id: string; name: string }>
}

export interface TakenTopic {
  topic: string
  finding: TopicFinding
  note: string | null
  places: Array<{ documentId: string; quote: string }>
}

const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')

/** What of the agent's answer is taken. What cannot be taken is refused by topic, with why; the others stand. */
export function judgeTopics(
  found: readonly FoundTopic[],
  { known, systems, excluded, documents }: { known: readonly KnownTopic[]; systems: readonly QualitySystem[]; excluded: ReadonlySet<string>; documents: readonly TopicDocument[] },
): { problems: RecordedTopics['problems']; counts: RecordedTopics['counts']; taken: TakenTopic[] } {
  const mine = new Map(topicsFor(systems, known).map((t) => [t.id, t]))
  const { document, find } = finder(documents)
  const seen = new Set<string>()
  const taken: TakenTopic[] = []
  const problems = found.map((f): RecordedTopics['problems'][number] => {
    if (!known.some((t) => t.id === f.topic)) return { problem: 'unknown_topic' }
    if (!mine.has(f.topic)) return { problem: 'other_system' }
    if (excluded.has(f.topic)) return { problem: 'excluded' }
    if (seen.has(f.topic)) return { problem: 'twice' }
    const note = f.note ? cut(redactSecretsInText(f.note), TOPIC_LIMITS.noteChars) : null
    // a person has to be able to follow why something is left out, and what is still open
    if (note === null && (f.finding === 'not_relevant' || f.finding === 'partly')) return { problem: 'no_note' }
    const places: TakenTopic['places'] = []
    if (f.finding === 'covered' || f.finding === 'partly') {
      if (!f.proofs?.length) return { problem: 'no_proof' }
      for (const [i, proof] of f.proofs.entries()) {
        const at = proof.documentId.toLowerCase()
        if (!document(at)) return { problem: 'document_not_found', proof: i + 1 }
        const place = find(at, proof.quote)
        if (!place) return { problem: 'proof_not_found', proof: i + 1 }
        if (!places.some((p) => p.documentId === at && p.quote === place.quote)) places.push({ documentId: at, quote: place.quote })
      }
      // the words are in the document, and none of them speaks of the case that the topic asks about
      const { provedBy } = mine.get(f.topic)!
      if (f.finding === 'covered' && provedBy && !places.some((p) => saysOneOf(p.quote, Object.values(provedBy).flat()))) return { problem: 'beside_the_question' }
    }
    seen.add(f.topic)
    taken.push({ topic: f.topic, finding: f.finding, note, places })
    return null
  })
  const counts = Object.fromEntries(TOPIC_FINDINGS.map((k) => [k, taken.filter((t) => t.finding === k).length])) as Record<TopicFinding, number>
  return { problems, counts, taken }
}

/** The topics of these kinds of system that nobody has said anything about: neither a check (`said`) nor a person. */
export const topicsLeft = (known: readonly KnownTopic[], systems: readonly QualitySystem[], said: ReadonlySet<string>): RecordedTopics['left'] =>
  topicsFor(systems, known).filter((t) => !said.has(t.id)).map(({ id, name }) => ({ id, name }))
