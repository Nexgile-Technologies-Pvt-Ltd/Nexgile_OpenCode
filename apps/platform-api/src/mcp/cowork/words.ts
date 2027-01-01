/**
 * What the tools for threads of Cowork say to another AI tool (DOR-3): how a thread stands, in few words, and the next step that makes
 * sense. Pure, so that each sentence has a test.
 *
 * A model reads `text` or `structuredContent`, whichever its program gives it, so both say everything. What the thread or a person wrote is
 * in both marked as data: `said` in the one, a tag in the other that nothing in the text can close.
 */
import { COWORK_SAID_NOTE, type CodeThread } from '@nexgile/platform-client/cowork-mcp-tools'
import { isEndedCoworkThread, type CoworkThread, type CoworkThreadQuestion } from '@nexgile/platform-client'
import type { ThreadStateChange } from '../../cowork/threads/store.ts'

/** The tag around the words of a thread. */
export const SAID_TAG = 'from_the_thread'
const CLOSES = new RegExp(`<\\s*(/?)\\s*(${SAID_TAG})`, 'gi')
/** Words as data: they cannot end their block, and say what they are. */
export const asData = (text: string): string => `<${SAID_TAG}>\n${text.replace(CLOSES, '<\\$1$2')}\n</${SAID_TAG}>\n(${COWORK_SAID_NOTE})`

/** What `send_to_code_thread` can answer; the rest is decided by a person in Cowork. */
export const isAnsweredInWords = (needs: CoworkThreadQuestion['needs'] | undefined): boolean => needs === 'question' || needs === 'blocked'

/** Seconds in which it worked, up to now. */
export function workedSeconds(states: readonly ThreadStateChange[], nowMs: number): number {
  let ms = 0
  for (const [i, { state, at }] of states.entries()) {
    if (state !== 'working') continue
    const until = states[i + 1]?.at
    ms += Math.max(0, (until ? new Date(until).getTime() : nowMs) - new Date(at).getTime())
  }
  return Math.round(ms / 1000)
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

export function duration(seconds: number): string {
  if (seconds < 60) return count(seconds, 'second')
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return count(minutes, 'minute')
  const rest = minutes % 60
  return rest === 0 ? count(minutes / 60, 'hour') : `${count(Math.floor(minutes / 60), 'hour')} ${count(rest, 'minute')}`
}

const usd = (n: number): string => `${n.toFixed(2)} US dollars`

export interface ThreadAbout {
  thread: CoworkThread
  organisation: string
  workedSeconds: number
  /** Who calls. */
  userId: string
}

/** A thread as the tools give it. */
export function codeThread({ thread: t, organisation, workedSeconds, userId }: ThreadAbout): CodeThread {
  return {
    id: t.id,
    state: t.state,
    ...(t.question ? { needs: t.question.needs, answerHere: isAnsweredInWords(t.question.needs) } : {}),
    said: {
      note: COWORK_SAID_NOTE,
      title: t.title,
      ...(t.question ? { question: t.question.text } : {}),
      ...(t.question && t.question.choices.length > 0 ? { choices: [...t.question.choices] } : {}),
      ...(t.report ? { report: t.report } : {}),
      ...(t.error ? { error: t.error.message } : {}),
    },
    organisation,
    workspace: t.workspace.name,
    repository: t.repository,
    link: t.link,
    pullRequest: t.pullRequest,
    workedSeconds,
    costUsd: t.costKnown ? t.costUsd : null,
    budgetUsd: t.budgetUsd,
    ...(t.person && t.person.userId !== userId ? { person: t.person.name ?? 'somebody else' } : {}),
    startedAt: t.createdAt,
    version: t.version,
  }
}

const DECIDED_IN_COWORK: Readonly<Record<CoworkThreadQuestion['needs'], string>> = {
  question: '',
  blocked: '',
  approval: 'It waits until a person allows a step.',
  folder: 'It waits until a person chooses a folder.',
  budget: 'It reached its budget and waits until a person gives it more.',
  setup: 'Its workspace is not set up yet, which a person does.',
  other_thread: 'It waits for another thread.',
  trust: "It waits until the workspace's owner trusts the repository.",
}

const LOOK = 'get_code_thread with waitSeconds 50'

/** What a queued thread waits for. */
function waitsWords(t: CoworkThread): string {
  if (t.waitsFor === 'active_runs') return 'It waits for a free place: as many threads and cloud runs of the organisation work as may at once.'
  if (t.waitsFor === 'threads') return 'It waits for its turn among the threads of its workspace.'
  return 'It waits for its workspace.'
}

/** One sentence or two on how it stands. */
export function standsWords(t: CoworkThread): string {
  switch (t.state) {
    case 'queued':
      return waitsWords(t)
    case 'starting':
      return 'It starts: its workspace wakes, which can take some minutes.'
    case 'working':
      return t.pause ? 'It works, but its AI model does not answer now. It tries again by itself.' : 'It works.'
    case 'needs_you': {
      const needs = t.question?.needs ?? 'question'
      return needs === 'question' ? 'It waits for you: it has a question.' : needs === 'blocked' ? 'It waits for you: it cannot go on.' : `It waits for a person. ${DECIDED_IN_COWORK[needs]}`
    }
    case 'finished':
      return 'It is done.'
    case 'failed':
      return 'It ended with a mistake.'
    case 'stopped':
      return 'It was stopped.'
  }
}

/** The next step that makes sense. */
export function nextWords(t: CoworkThread, waited?: { seconds: number; changed: boolean }): string {
  const nothingNew = waited && !waited.changed ? `Nothing changed in ${duration(waited.seconds)}. ` : ''
  switch (t.state) {
    case 'queued':
    case 'starting':
    case 'working':
      return `${nothingNew}It goes on by itself, also when nobody looks. Call ${LOOK} to hear of the next change, or look again in a few minutes.`
    case 'needs_you': {
      if (isAnsweredInWords(t.question?.needs)) return `${nothingNew}It waits for an answer. Ask the person, then send it with send_to_code_thread.`
      return `${nothingNew}A person decides this in Cowork, not you${t.link ? ': give them the link' : ''}.`
    }
    case 'finished':
      return t.pullRequest ? (t.pullRequest.state === 'merged' ? 'Its pull request is merged. Nothing is left to do.' : 'A person reviews and merges its pull request. For more work, use send_to_code_thread.') : 'read_code_thread_changes shows what it changed. For more work, use send_to_code_thread.'
    case 'failed':
      return t.startedAt ? 'Tell the person why it ended. send_to_code_thread lets it try again.' : 'Tell the person why it did not start. Start a new one with start_code_thread when that is solved.'
    case 'stopped':
      if (t.error?.code === 'access_lost' || t.error?.code === 'person_gone') return 'Nobody can go on with it from here. Tell the person why it ended.'
      return t.startedAt ? 'send_to_code_thread lets it go on, when the person wants that.' : 'Start a new one with start_code_thread, when the person wants that.'
  }
}

const inOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** All that is known of a thread, for a model that reads the text. */
export function threadText(c: CodeThread, stands: string, next: string): string {
  const said = [
    `Title: ${inOneLine(c.said.title)}`,
    ...(c.said.question ? [`Question: ${c.said.question}`] : []),
    ...(c.said.choices ? [`Suggested answers: ${c.said.choices.map((choice) => `"${inOneLine(choice)}"`).join(', ')}`] : []),
    ...(c.said.error ? [`Why it ended: ${c.said.error}`] : []),
    ...(c.said.report ? [`Report: ${c.said.report}`] : []),
  ].join('\n')
  const isOver = isEndedCoworkThread(c.state)
  return [
    `Thread ${c.id} (${c.state}). ${stands}${c.workedSeconds > 0 ? ` It ${isOver ? 'worked' : 'has worked'} ${duration(c.workedSeconds)}${c.costUsd === null ? `. What it cost is not known: its AI model has no price, so its budget of ${usd(c.budgetUsd)} does not stop it.` : ` and cost ${usd(c.costUsd)} of at most ${usd(c.budgetUsd)}.`}` : ''}`,
    asData(said),
    `Repository: ${c.repository ?? 'removed'}, workspace ${inOneLine(c.workspace)}, organisation ${c.organisation}, version ${c.version}${c.person ? `, for ${inOneLine(c.person)}` : ''}`,
    ...(c.pullRequest ? [`Pull request: ${c.pullRequest.url} (${c.pullRequest.state}, checks: ${c.pullRequest.checks})`] : []),
    ...(c.link ? [`Page in Cowork: ${c.link}`] : []),
    `Next: ${next}`,
  ].join('\n')
}

/** One of several, in a line. */
export function lineOf(c: CodeThread): string {
  return `- ${c.id}: "${inOneLine(c.said.title).replaceAll('"', "'")}", ${c.state}${c.said.question ? `, asks "${inOneLine(c.said.question).slice(0, 200).replaceAll('"', "'")}"` : ''}, ${c.repository ?? 'repository removed'}, workspace ${inOneLine(c.workspace)}, started ${c.startedAt.slice(0, 16).replace('T', ' ')} UTC${c.pullRequest ? `, ${c.pullRequest.url}` : ''}`
}
