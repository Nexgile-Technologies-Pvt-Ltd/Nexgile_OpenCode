/**
 * SCP-12: the topics of a project as its page **Topics** shows them (docs/specs/missing-topics.md): by how they stand,
 * what is missing first, each with what can be done next. How a topic stands is the server's word (`ProjectTopic.state`).
 */
import { TOPIC_LIMITS, TOPIC_STATES, type OwnTopicContent, type ProjectTopic, type TopicPlace, type TopicState } from '@nexgile/platform-client'
import type { QualitySystem } from '@nexgile/spec-model/quality-catalogue'
import { codeOf } from '../../shell/errors'
import { documentPath } from '../agent/chat/answer-changes'
import { isDocumentKind, placeHref } from '../paths'
import { documentFileName, type DocumentName } from '../phase'
import { placeName, placeOfSource } from '../sources/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const STATE_KEYS: Readonly<Record<TopicState, { title: string; text: string; count: string }>> = {
  missing: { title: 'specs.topics.state.missing', text: 'specs.topics.stateText.missing', count: 'specs.topics.count.missing' },
  partly: { title: 'specs.topics.state.partly', text: 'specs.topics.stateText.partly', count: 'specs.topics.count.partly' },
  outdated: { title: 'specs.topics.state.outdated', text: 'specs.topics.stateText.outdated', count: 'specs.topics.count.outdated' },
  to_confirm: { title: 'specs.topics.state.toConfirm', text: 'specs.topics.stateText.toConfirm', count: 'specs.topics.count.toConfirm' },
  unchecked: { title: 'specs.topics.state.unchecked', text: 'specs.topics.stateText.unchecked', count: 'specs.topics.count.unchecked' },
  covered: { title: 'specs.topics.state.covered', text: 'specs.topics.stateText.covered', count: 'specs.topics.count.covered' },
  not_relevant: { title: 'specs.topics.state.notRelevant', text: 'specs.topics.stateText.notRelevant', count: 'specs.topics.count.notRelevant' },
}

/** The topics by state, in the order of the page; a state without a topic is left out. */
export const byState = (items: readonly ProjectTopic[]): Array<{ state: TopicState; items: ProjectTopic[] }> =>
  TOPIC_STATES.map((state) => ({ state, items: items.filter((t) => t.state === state) })).filter((g) => g.items.length > 0)

/** What a person may do on the page. */
export interface TopicRights {
  edit: boolean
  /** Open points are on. */
  points: boolean
  /** The agent may be asked and may suggest. */
  agent: boolean
  /** Questions can be put to people (SCP-6). In a personal space nobody else is there to ask. */
  people: boolean
}
export type TopicAction = 'point' | 'people' | 'ask' | 'exclude' | 'include'

/**
 * Nothing is left to do about a covered topic, and before anybody looked there is no text to ask for. A dismissed open
 * point does not stand in the way of a new one.
 */
export function actionsOf(topic: Pick<ProjectTopic, 'state' | 'point'>, rights: TopicRights): TopicAction[] {
  if (!rights.edit || topic.state === 'covered') return []
  if (topic.state === 'not_relevant') return ['include']
  return [
    ...(rights.points && (topic.point === null || topic.point.state === 'dismissed') ? (['point'] as const) : []),
    ...(rights.people ? (['people'] as const) : []),
    ...(rights.agent && topic.state !== 'unchecked' ? (['ask'] as const) : []),
    'exclude' as const,
  ]
}

type Translate = (key: string, values?: Record<string, unknown>) => string

/** "Orders, Requirements, Criterion 2.1" with the page that opens the document there; null for a document that is gone. */
export function placeOf(place: TopicPlace, at: { orgSlug: string; projectKey: string }, t: Translate, documentName: DocumentName = documentFileName): { name: string; href: string | null } | null {
  const doc = place.document
  if (!doc) return null
  const file = isDocumentKind(doc.kind) ? documentName(doc.kind) : null
  const where = place.anchor ? placeName(placeOfSource({ anchor: place.anchor, anchorText: place.headingPath.at(-1) ?? '' }), t) : null
  const href = documentPath({ documentId: doc.id, kind: doc.kind as never, name: doc.name, specSlug: doc.specSlug }, at)
  return { name: [doc.title, file, where].filter(Boolean).join(', '), href: href && place.anchor ? placeHref(href, place.anchor) : href }
}

export type TopicsProblem = SpecsProblem & {
  /** Somebody else was first: the list is read again. */
  stale?: boolean
}

export function topicsProblem(error: unknown): TopicsProblem {
  const code = codeOf(error)
  if (code === 'stale_revision') return { key: 'specs.topics.errors.stale', stale: true }
  if (code === 'not_found') return { key: 'specs.topics.errors.gone', stale: true }
  if (code === 'limit_reached') return { key: 'specs.topics.errors.full', values: { max: TOPIC_LIMITS.ownPerOrg } }
  return specsProblem(error)
}

/** Words of a box with several lines as the one line that is kept. */
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

export const sameSystems = (a: readonly QualitySystem[], b: readonly QualitySystem[]): boolean => a.length === b.length && a.every((s) => b.includes(s))

// ---- a topic of the organisation's own ----

export interface OwnTopicForm {
  name: string
  question: string
  examples: [string, string]
  systems: QualitySystem[]
  /** One on each line, or with commas between them. */
  words: string
}

export const formOf = (topic: OwnTopicContent | null): OwnTopicForm => ({
  name: topic?.name ?? '',
  question: topic?.question ?? '',
  examples: [topic?.examples[0] ?? '', topic?.examples[1] ?? ''],
  systems: [...(topic?.systems ?? [])],
  words: (topic?.words ?? []).join('\n'),
})

export type OwnTopicField = 'name' | 'question' | 'example0' | 'example1' | 'systems' | 'words'
export type OwnTopicFaults = Partial<Record<OwnTopicField, { key: string; values?: Record<string, number> }>>

const REQUIRED = { key: 'specs.topics.own.required' }

/** The topic a form makes, and what is wrong with it, by field. */
export function topicOf(form: OwnTopicForm): { topic: OwnTopicContent; faults: OwnTopicFaults } {
  const seen = new Set<string>()
  const words = form.words
    .split(/[\n,;]/)
    .map(oneLine)
    .filter((w) => w !== '' && !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase()))
  const topic = { name: oneLine(form.name), question: oneLine(form.question), examples: form.examples.map(oneLine), systems: form.systems, words }
  const L = TOPIC_LIMITS
  const text = (value: string, max: number) => (value === '' ? REQUIRED : value.length > max ? { key: 'specs.topics.own.tooLong', values: { max } } : undefined)
  const faults: OwnTopicFaults = {
    name: text(topic.name, L.nameChars),
    question: text(topic.question, L.questionChars),
    example0: text(topic.examples[0]!, L.exampleChars),
    example1: text(topic.examples[1]!, L.exampleChars),
    systems: topic.systems.length === 0 ? { key: 'specs.topics.own.noSystem' } : undefined,
    words: words.length > L.words ? { key: 'specs.topics.own.tooManyWords', values: { max: L.words } } : words.some((w) => w.length > L.wordChars) ? { key: 'specs.topics.own.wordTooLong', values: { max: L.wordChars } } : undefined,
  }
  for (const field of Object.keys(faults) as OwnTopicField[]) if (faults[field] === undefined) delete faults[field]
  return { topic, faults }
}
