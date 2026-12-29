/** Which sentences of an answer have a source (SAF-5), in the story of a run: how many, what became of the answer, and beside it the sentences with their sources. */
import type { HeldSource, RunEvent } from '@nexgile/agent-runtime/contracts'
import { linesOf, readTitleOfAsked, type SentenceLine } from '@nexgile/agent-spec/claims'
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { Fact, Words } from './words.ts'

type Event = Extract<RunEvent, { type: 'sentences.checked' }>

/** More of them nobody reads in a story. All stand in the event, and on the page of whoever is asked. */
const FIRST = 8

/** The Runtime names these in English, because they have no name of their own. */
const OWN: Partial<Record<HeldSource['kind'], TextKey>> = { input: 'runs.sentences.source.input', person: 'runs.sentences.source.person', earlier: 'runs.sentences.source.earlier', memory: 'runs.sentences.source.memory' }
/** In a conversation the title is empty: what the instructions say is for whoever builds the agent. */
const INSTRUCTIONS = 'The instructions of the agent'

/** "Refund rules, page 3" */
export function sourceName({ t }: Pick<Texts, 't'>, { kind, title, place }: { kind: string; title: string; place: string }): string {
  const own = OWN[kind as HeldSource['kind']] ?? (kind === 'package' && (title === INSTRUCTIONS || title === '') ? 'runs.sentences.source.package' : null)
  const name = own ? t(own) : title
  const [, what, number] = /^(Page|Line) (\d+)$/.exec(place) ?? []
  const where = what === undefined ? place : t(what === 'Page' ? 'runs.sentences.page' : 'runs.sentences.line', { number: number! })
  return where === '' ? name : t('runs.sentences.place', { title: name, place: where })
}

/** Each source of a sentence once. */
export const sourcesOf = (texts: Pick<Texts, 't'>, { by }: Pick<SentenceLine, 'by'>): string[] => [...new Set(by.map((one) => sourceName(texts, one)))]

export function sentencesText({ claims, held, became, person }: Event, agent: string, words: Words): string {
  if (claims === 0) return words.sentence('runs.sentences.nothing', { agent })
  const values = { agent, held, claims, who: person === null ? '' : words.person(person) }
  switch (became) {
    case 'enough': return words.sentence('runs.sentences.enough', values)
    case 'said': return words.sentence('runs.sentences.said', values)
    case 'again': return words.sentence('runs.sentences.again', values)
    case 'asks': return words.sentence('runs.sentences.asks', values)
    case 'let_go': return words.sentence('runs.sentences.letGo', values)
    case 'taken_out': return words.sentence('runs.sentences.takenOut', values)
    case 'stopped': return words.sentence(person === null ? 'runs.sentences.stoppedByNobody' : 'runs.sentences.stopped', values)
  }
}

/** Without the values of the case there are none. */
export function sentenceFacts({ output, without }: Event, words: Words): Array<Fact | null> {
  const lines = Array.isArray(output?.sentences) ? linesOf(output) : []
  const fact = (label: TextKey, all: Fact['values']): Fact | null =>
    all.length === 0 ? null : { label: words.t(label), values: all.slice(0, FIRST), ...(all.length > FIRST && { more: words.t('runs.scored.more', { count: all.length - FIRST }) }) }
  return [
    fact('runs.fact.unsourced', lines.filter(({ is }) => is === 'none' || is === 'unknown').map(({ text, missing }) => ({ name: '', value: missing.length === 0 ? words.quoted(text) : words.t('runs.sentences.missing', { text, missing: words.list(missing) }) }))),
    fact('runs.fact.sourced', lines.filter(({ is }) => is === 'held').map((line) => ({ name: words.list(sourcesOf(words.texts, line)), value: line.text }))),
    without === null ? null : { label: words.t('runs.sentences.without'), values: [{ name: '', value: without }] },
  ]
}

const WAYS = { go: 'runs.sentences.way.go', without: 'runs.sentences.way.without', stop: 'runs.sentences.way.stop' } as const satisfies Record<string, TextKey>
/** The step itself asks whether an answer goes on: what a person chose, in the words of that question. Null: another question, or without the values of the case. What was taken out says the next event. */
export function wayOfSentences(request: string | undefined, answer: unknown, words: Words): Fact | null {
  const way = request !== undefined && /\/sentences-\d+$/.test(request) && typeof answer === 'object' && answer !== null && 'answer' in answer ? answer.answer : null
  return typeof way === 'string' && Object.hasOwn(WAYS, way) ? { label: words.t('runs.fact.answer'), values: [{ name: '', value: words.t(WAYS[way as keyof typeof WAYS]) }] } : null
}

/** What a question is about, wherever it stands in a list. Empty: the reader may not know it. */
export function titleOfQuestion({ t }: Pick<Texts, 't'>, title: string): string {
  const asked = readTitleOfAsked(title)
  return asked ? t('runs.sentences.asked', { agent: t('runs.quoted', { text: visible(asked.agent) }), without: asked.without, claims: asked.claims }) : visible(title)
}
