/**
 * What a message on a phone or a computer says (EVR-1). With `waits` it says what kind of thing it is and no more: no name, no
 * title, no word of a question, because whoever holds the phone may read it. With `line` it says the first line of the question
 * and the name of the thread, or the line that the email about it has as its subject; to whoever works for several organisations also which one
 * it is. Pure.
 */
import type { PushKind, PushShows } from '@nexgile/platform-client'
import type { NotificationType } from '../catalogue.ts'
import { renderLine } from '../email/templates/index.ts'
import { inSpaceWording, sentence, type RenderContext } from '../email/templates/layout.ts'
import { QUIET_GROUP } from './groups.ts'

const P = 'web.push'
const TITLE_MAX = 120
const BODY_MAX = 240
/** Of that the name of the organisation has at most so much. */
const NAME_MAX = 63
/** An answer longer than this is cut off on most phones: the person answers in the app then. */
const ANSWER_MAX = 32

export interface PushItem {
  type: NotificationType
  kind: PushKind
  payload: Record<string, unknown>
}

/** What a thread waits for, as its workspace says it at the moment of sending. Nothing of it is kept. */
export interface ThreadWait {
  /** Which wait it is: another question has another one. */
  id: string
  /** A question that takes a short answer; everything else (a command to allow, a secret, a form) is answered in the app. */
  isQuestion: boolean
  text: string | null
  suggestions: readonly string[]
}

export interface PushWords {
  title: string
  body: string
  path: string
  answers: readonly [string, string] | null
}

/** What a name says, as it was typed. */
const oneLine = (text: string, max: number): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  const letters = [...line]
  return letters.length <= max ? line : `${letters.slice(0, max - 1).join('').trimEnd()}…`
}

/** An agent writes its question in Markdown, which a phone would show as it stands: the signs around the words go, those in them stay. */
const withoutMarks = (text: string): string =>
  text
    .slice(0, 2_000)
    .replace(/^ {0,3}(?:#{1,6}|>|[-*+]) +/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\[([^[\]\n]+)\]\([^()\s]+\)/g, '$1')

/** The two answers that a question offers, when they are short enough to press. */
export function shortAnswers(wait: ThreadWait | null): readonly [string, string] | null {
  if (!wait?.isQuestion || wait.suggestions.length !== 2) return null
  const [first, second] = wait.suggestions.map((s) => s.replace(/\s+/g, ' ').trim()) as [string, string]
  const isShort = (s: string) => s.length > 0 && [...s].length <= ANSWER_MAX
  return isShort(first) && isShort(second) && first !== second ? [first, second] : null
}

const nameOf = (item: PushItem): string | null => {
  const name = item.payload.title ?? item.payload.name ?? item.payload.workspaceName
  return typeof name === 'string' && name.trim() !== '' ? name : null
}

/** `items`: what the group has to say now, the newest last; at least one. */
export function pushWords(group: string, items: readonly PushItem[], shows: PushShows, given: Omit<RenderContext, 'replyTo' | 'preferencesPath' | 'unsubscribeUrl' | 'unsubscribeAllUrl'>, wait: ThreadWait | null = null): PushWords {
  const ctx = inSpaceWording({ ...given, replyTo: null, preferencesPath: null, unsubscribeUrl: null, unsubscribeAllUrl: null })
  const say = (key: string, params: Record<string, unknown> = {}) => sentence(ctx, { key: `${P}.${key}`, params })
  const last = items[items.length - 1]!
  const count = items.length
  // whoever works for several organisations reads which one it is, where names may stand at all
  const withPlace = (words: string) => (ctx.hasSeveralPlaces && !ctx.personal && shows === 'line' ? `${oneLine(words, BODY_MAX - NAME_MAX)} · ${oneLine(ctx.orgName, NAME_MAX - 3)}` : oneLine(words, BODY_MAX))

  if (group === QUIET_GROUP && count > 1) {
    const of = (kind: PushKind) => items.filter((i) => i.kind === kind).length
    const parts = (['waits', 'finished', 'budget', 'named'] as const).filter((kind) => of(kind) > 0).map((kind) => say(`quiet.${kind}`, { count: of(kind) }))
    return { title: say('quiet.title'), body: withPlace(parts.join(', ')), path: '/inbox', answers: null }
  }
  // of a thread that waits, the newest stands for all
  if (count > 1 && last.kind !== 'waits') {
    const isThreads = items.every((i) => i.type === 'thread.finished')
    const title = say(isThreads ? 'threadsFinished' : `many.${last.kind}`, { count })
    const name = shows === 'line' ? nameOf(last) : null
    return { title, body: withPlace(name ? say('andMore', { name, count: count - 1 }) : say('open')), path: '/inbox', answers: null }
  }
  const { subject, about, path } = renderLine(last.type, last.payload, given as RenderContext)
  const page = path ?? '/inbox'
  if (shows === 'waits') return { title: say(`one.${last.kind}`), body: say('open'), path: page, answers: null }
  const inPlace = (words: string | null) => (words === null ? oneLine(ctx.orgName, BODY_MAX) : withPlace(words))
  const question = wait?.text ? oneLine(withoutMarks(wait.text), TITLE_MAX) : ''
  if (question !== '') return { title: question, body: inPlace(nameOf(last)), path: page, answers: shortAnswers(wait) }
  return { title: oneLine(subject, TITLE_MAX), body: inPlace(about ?? (ctx.personal ? say('open') : null)), path: page, answers: null }
}
