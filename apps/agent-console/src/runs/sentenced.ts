/** Which sentences of an answer have a source (SAF-5), in the story of a run: how many, what became of the answer, and beside it the sentences with their sources. */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { askLinesOf, linesOf } from '@nexgile/agent-spec/claims'
import { plainWord, type TextKey } from '../i18n/index.ts'
import { isAboutAsks, isAboutWork, isWorkWrong, lacksAnswers, type Share } from '../sentences/share.ts'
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

/** When it is about what was asked, in an answer and in the text of an action. */
const OF_ASKS = {
  enough: 'runs.sentences.asked.enough', said: 'runs.sentences.asked.said', again: 'runs.sentences.asked.again', asks: 'runs.sentences.asked.asks', let_go: 'runs.sentences.asked.letGo', taken_out: 'runs.sentences.asked.takenOut',
  stopped: 'runs.sentences.asked.stopped', nobody: 'runs.sentences.asked.stoppedByNobody',
} as const satisfies Record<Event['became'] | 'nobody', TextKey>
const ASKS_OF_TEXT = {
  enough: 'runs.sentences.asked.text.enough', said: 'runs.sentences.asked.text.said', again: 'runs.sentences.asked.text.again', asks: 'runs.sentences.asked.text.asks', let_go: 'runs.sentences.asked.text.letGo', taken_out: 'runs.sentences.asked.text.takenOut',
  stopped: 'runs.sentences.asked.text.stopped', nobody: 'runs.sentences.asked.text.stoppedByNobody',
} as const satisfies Record<Event['became'] | 'nobody', TextKey>

/** With how much of what was asked it deals. */
function shareOfAsks(asks: NonNullable<Share['asks']> | null, isText: boolean, words: Words): string {
  const of = (key: 'all' | 'none' | 'some' | 'unknown', values = {}): string => words.sentence(isText ? `runs.sentences.asked.text.share.${key}` : `runs.sentences.asked.share.${key}`, values)
  if (asks === null) return of('unknown')
  const { asked, answered } = asks
  return asked === 0 ? words.sentence('runs.sentences.asked.share.nothing') : answered >= asked ? of('all') : asked === 1 ? of('none') : of('some', { asked, answered })
}

/** More of them nobody reads in a story. All stand in the event, and on the page of whoever is asked. */
const FIRST = 8

export function sentencesText(event: Event, agent: string, words: Words): string {
  const { claims, held, became, person } = event
  const share: Share = event
  const who = person === null ? '' : words.person(person)
  const action = 'action' in event && event.action ? words.tool({ kind: 'action', id: event.action.id }) : null
  // what is missing first: the sentences without a source stand below it all the same
  if (share.asks !== undefined && (lacksAnswers(share) || isAboutAsks(share))) {
    const values = { agent, who, ...(action !== null && { action }), share: shareOfAsks(share.asks, action !== null, words) }
    if (became === 'again' && person !== null && action === null) return words.sentence('runs.sentences.asked.sentBack', values)
    return became in OF_ASKS ? words.sentence((action === null ? OF_ASKS : ASKS_OF_TEXT)[became === 'stopped' && person === null ? 'nobody' : became], values) : plainWord(became)
  }
  if (claims === 0) {
    if (became !== 'taken_out') return words.sentence('runs.sentences.nothing', { agent })
    return action === null ? words.sentence('runs.sentences.allTakenOut', { agent, who }) : words.sentence('runs.sentences.text.allTakenOut', { action, who })
  }
  if (action !== null) {
    const values = { agent, who, action, held: share.deeds?.held ?? held, claims: share.deeds?.said ?? claims }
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
export function sentenceFacts(event: Event, words: Words): Array<Fact | null> {
  const { output, without } = event
  const lines = Array.isArray(output?.sentences) ? linesOf(output) : []
  const fact = (label: TextKey, all: Fact['values']): Fact | null =>
    all.length === 0 ? null : { label: words.t(label), values: all.slice(0, FIRST), ...(all.length > FIRST && { more: words.t('runs.scored.more', { count: all.length - FIRST }) }) }
  const open = (isOfWork: boolean, label: TextKey, lacks: TextKey): Fact | null =>
    fact(label, lines.filter(({ is, deed }) => (is === 'none' || is === 'unknown') && (deed !== null) === isOfWork).map(({ text, missing }) => ({ name: '', value: missing.length === 0 ? words.quoted(text) : words.t(lacks, { text, missing: words.list(missing) }) })))
  const asked = Array.isArray(output?.sentences) && 'asked' in output ? askLinesOf(output) : []
  const shown = (isOfWork: boolean, label: TextKey): Fact | null =>
    fact(label, lines.filter(({ is, deed }) => is === 'held' && (deed !== null) === isOfWork).map((line) => ({ name: words.list(sourcesOf(words.texts, line)), value: line.text })))
  return [
    fact('runs.fact.leftOut', asked.filter(({ is }) => is === 'left_out').map(({ says, quote }) => ({ name: says, value: words.quoted(quote ?? says) }))),
    open(false, 'runs.fact.unsourced', 'runs.sentences.missing'),
    open(true, 'runs.fact.notDone', 'runs.sentences.missingDone'),
    shown(false, 'runs.fact.sourced'),
    shown(true, 'runs.fact.done'),
    fact('runs.fact.asked', asked.filter(({ is }) => is !== 'left_out').map(({ is, says, quote, by }) => ({ name: says || (quote ?? ''), value: is === 'put_off' ? words.t('runs.sentences.asked.somebodyComesBack') : by.join(' ') }))),
    without === null ? null : { label: words.t('asks' in event && event.asks === null ? 'runs.sentences.asked.without' : 'runs.sentences.without'), values: [{ name: '', value: without }] },
  ]
}
