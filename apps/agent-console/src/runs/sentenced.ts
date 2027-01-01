/** Which sentences of an answer have a source (SAF-5), in the story of a run: how many, what became of the answer, and beside it the sentences with their sources. */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { linesOf } from '@nexgile/agent-spec/claims'
import { plainWord, type TextKey } from '../i18n/index.ts'
import { sourcesOf } from './source-name.ts'
import type { Fact, Words } from './words.ts'

type Event = Extract<RunEvent, { type: 'sentences.checked' }>

/** More of them nobody reads in a story. All stand in the event, and on the page of whoever is asked. */
const FIRST = 8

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
    default: return plainWord(became)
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
