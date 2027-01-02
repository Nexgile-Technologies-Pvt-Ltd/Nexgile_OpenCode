/** Which sentences of an answer have a source (SAF-5), in the story of a run: how many, what became of the answer, and beside it the sentences with their sources. */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { linesOf } from '@nexgile/agent-spec/claims'
import { plainWord, type TextKey } from '../i18n/index.ts'
import { isAboutWork, isWorkWrong, type Share } from '../sentences/share.ts'
import { sourcesOf } from './source-name.ts'
import type { Fact, Words } from './words.ts'

type Event = Extract<RunEvent, { type: 'sentences.checked' }>

/** When it is about what the answer says of its own work. */
const OF_WORK = {
  enough: 'runs.sentences.work.enough', said: 'runs.sentences.work.said', again: 'runs.sentences.work.again', asks: 'runs.sentences.work.asks', let_go: 'runs.sentences.work.letGo', taken_out: 'runs.sentences.work.takenOut',
  stopped: 'runs.sentences.work.stopped', nobody: 'runs.sentences.work.stoppedByNobody',
} as const satisfies Record<Event['became'] | 'nobody', TextKey>

/** When it is the text of an action, such as a mail. */
const OF_TEXT = {
  enough: 'runs.sentences.text.enough', said: 'runs.sentences.text.said', again: 'runs.sentences.text.again', asks: 'runs.sentences.text.asks', let_go: 'runs.sentences.text.letGo', taken_out: 'runs.sentences.text.takenOut',
  stopped: 'runs.sentences.text.stopped', nobody: 'runs.sentences.text.stoppedByNobody',
} as const satisfies Record<Event['became'] | 'nobody', TextKey>

/** More of them nobody reads in a story. All stand in the event, and on the page of whoever is asked. */
const FIRST = 8

export function sentencesText(event: Event, agent: string, words: Words): string {
  const { claims, held, became, person } = event
  const share: Share = event
  const who = person === null ? '' : words.person(person)
  const action = event.v === 3 ? words.tool({ kind: 'action', id: event.action.id }) : null
  if (claims === 0) {
    if (became !== 'taken_out') return words.sentence('runs.sentences.nothing', { agent })
    return action === null ? words.sentence('runs.sentences.allTakenOut', { agent, who }) : words.sentence('runs.sentences.text.allTakenOut', { action, who })
  }
  if (action !== null) {
    const values = { agent, who, action, held: event.deeds?.held ?? held, claims: event.deeds?.said ?? claims }
    return became in OF_TEXT ? words.sentence(OF_TEXT[became === 'stopped' && person === null ? 'nobody' : became], values) : plainWord(became)
  }
  if (isAboutWork(share) || isWorkWrong(share)) {
    const { deeds } = share
    const values = { agent, who, held: deeds?.held ?? held, claims: deeds?.said ?? claims }
    return became in OF_WORK ? words.sentence(OF_WORK[became === 'stopped' && person === null ? 'nobody' : became], values) : plainWord(became)
  }
  const values = { agent, held, claims, who }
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
  const open = (isOfWork: boolean, label: TextKey, lacks: TextKey): Fact | null =>
    fact(label, lines.filter(({ is, deed }) => (is === 'none' || is === 'unknown') && (deed !== null) === isOfWork).map(({ text, missing }) => ({ name: '', value: missing.length === 0 ? words.quoted(text) : words.t(lacks, { text, missing: words.list(missing) }) })))
  const shown = (isOfWork: boolean, label: TextKey): Fact | null =>
    fact(label, lines.filter(({ is, deed }) => is === 'held' && (deed !== null) === isOfWork).map((line) => ({ name: words.list(sourcesOf(words.texts, line)), value: line.text })))
  return [
    open(false, 'runs.fact.unsourced', 'runs.sentences.missing'),
    open(true, 'runs.fact.notDone', 'runs.sentences.missingDone'),
    shown(false, 'runs.fact.sourced'),
    shown(true, 'runs.fact.done'),
    without === null ? null : { label: words.t('runs.sentences.without'), values: [{ name: '', value: without }] },
  ]
}
