/**
 * What the bot says for a workstream that lives in a channel (AUT-8), in English like everything that it says (`../words.ts`). Pure.
 *
 * A thread of the workstream that asks or ends has the messages of a thread from a chat (`ask` and `end` there). Here are those of the workstream itself:
 * that it reads what somebody wrote, what it answered, a card that waits for a press, news of its goal, its summary, and what lives in a channel.
 */
import { type Button, type Message, plain } from '@nexgile/agent-runtime/chat'
import type { WorkstreamCard, WorkstreamNews, WorkstreamRefusal } from '@nexgile/shared/threads/outside-workstream'
import { SPEAKER, type Shows } from '../words.ts'
import { type Summary, summaryText } from './summary.ts'

/** `reads`: it has the words, and works on them. `passes`: they go to one of its threads. The others are how that ended. */
export type TalkState = 'reads' | 'passes' | 'read' | 'passed' | 'nothing' | 'failed' | 'stopped' | 'budget' | 'refused'
export type NotTaken = WorkstreamRefusal | 'limits' | 'unreachable' | 'files'

export interface HereItem {
  homeId: string
  name: string
  isPaused: boolean
  /** What is said of it: how it stands, or why it says nothing here. */
  text: string
  /** Pause and go on do nothing now. */
  isHeld?: true
  link: string
}
export interface WorkstreamContents {
  talk: { name: string; link: string; state: TalkState; /** Until then there is no money for it. */ until?: string; why?: NotTaken }
  said: { name: string; link: string; text: string; isCut?: true }
  card: { name: string; link: string; card: WorkstreamCard; /** Who answered it here. */ by?: string; pressed?: { by: string; at: string; event: string }; problem?: string }
  goal: { name: string; link: string; news: Extract<WorkstreamNews, { kind: 'goal' }> }
  report: { id: string; summary: Summary; link: string; /** There is a newer one, and nobody has seen this one. */ isOld?: true }
  which: { options: Array<{ homeId: string; name: string }>; chosen?: { name: string; by: string } }
  here: { items: HereItem[] }
}
export type WorkstreamContent = { [K in keyof WorkstreamContents]: { kind: K; content: WorkstreamContents[K] } }[keyof WorkstreamContents]
const KINDS: ReadonlySet<string> = new Set<keyof WorkstreamContents>(['talk', 'said', 'card', 'goal', 'report', 'which', 'here'])
export const isOfWorkstream = (kind: string): kind is keyof WorkstreamContents => KINDS.has(kind)

/** The writers' own functions of `../words.ts`, handed over so that the two files do not need each other. */
export interface WordTools {
  said(text: string, most?: number): string
  withoutCode(text: string): string
  onlyNamed: string
}

const lines = (...parts: ReadonlyArray<string | false | null | undefined>): string => parts.filter(Boolean).join('\n\n')
const open = (link: string, isMain = false): Button => ({ label: 'Open in Cowork', link, ...(isMain ? { isMain } : {}) })
const message = (text: string, ...buttons: Button[]): Message => ({ text, agent: SPEAKER, ...(buttons.length > 0 ? { buttons } : {}) })
const ELSEWHERE = 'It is in the app only, because another company reads this channel too.'
const utc = (at: string): string => `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`

const NOT_TAKEN: Readonly<Record<NotTaken, (name: string) => string>> = {
  paused: (name) => `${name} is paused, so it did not read this. Write “go on” to let it go on, and then this once more.`,
  archived: (name) => `${name} is archived, so it did not read this.`,
  workstream_gone: (name) => `${name} is not in its workspace any more, so nobody read this.`,
  message_rules: (name) => `A rule of the organisation for messages stopped this, so ${name} did not read it.`,
  thread_gone: () => 'This thread is not there any more, so nobody read this.',
  takes_no_words: () => 'This thread takes no words now. The app says why.',
  over: () => 'Nothing waits for this any more.',
  invalid_input: (name) => `This is too long for ${name}, so it did not read it. Write it shorter.`,
  feature_disabled: (name) => `Work from a chat is switched off, so ${name} did not read this.`,
  limits: (name) => `A limit of the organisation is reached, so ${name} did not read this. Write it once more later.`,
  files: (name) => `I could not take the file, so ${name} did not read this. I take pictures, PDF and text of at most 5 MB.`,
  unreachable: (name) => `The workspace of ${name} does not answer now, so it did not read this. Write it once more later.`,
}

function talkMessage(c: WorkstreamContents['talk'], t: WordTools): Message {
  const name = `**${t.said(c.name)}**`
  switch (c.state) {
    case 'reads': return message(`${name} reads this.`)
    case 'passes': return message(`I pass this on to ${name}.`)
    case 'read': return message(`${name} has read this.`)
    case 'passed': return message(`${name} has this. What comes of it stands here.`)
    case 'nothing': return message(`${name} has read this, and has nothing to add.`)
    case 'failed': return message(`${name} has read this, and could not answer: its AI model failed. The app says more.`, open(c.link))
    case 'stopped': return message(`${name} has read this, and somebody stopped its answer in the app.`, open(c.link))
    case 'budget': return message(`${name} has read this, and does not answer now: the money for its work is used up${c.until ? ` until ${utc(c.until)}` : ''}.`, open(c.link))
    case 'refused': return message(NOT_TAKEN[c.why ?? 'unreachable'](name), open(c.link))
  }
}

function cardMessage(c: WorkstreamContents['card'], id: string, shows: Shows, t: WordTools): Message {
  const { card } = c
  const heading = `**${t.said(c.name)}** ${card.what === 'threads' ? `suggests ${card.options.length === 1 ? 'a thread' : `${card.options.length} threads`}` : 'asks'}`
  if (shows.isShared) return message(lines(`${heading}.`, card.done ? 'It does not wait for an answer any more.' : ELSEWHERE), open(c.link, !card.done))
  const text = shows.code ? card.text : t.withoutCode(card.text)
  const rows = card.what === 'threads' ? card.options.map((one) => `• ${t.said(one)}`).join('\n') : ''
  const body = lines(`${heading}${card.what === 'threads' && !text ? ':' : '.'}`, text, rows)
  if (card.done) {
    const { done } = card
    const how = typeof done === 'object' ? `chose: ${t.said(done.chose)}` : done === 'started' ? 'said yes' : 'said no'
    return message(lines(body, c.by ? `**${t.said(c.by, 100)}** ${how}.` : typeof done === 'object' ? `Answered in Cowork: ${t.said(done.chose)}.` : `Answered in Cowork${done === 'dismissed' ? ': no' : ''}.`), open(c.link))
  }
  if (c.pressed) return message(lines(body, `**${t.said(c.pressed.by, 100)}** answers …`), open(c.link))
  const problem = c.problem ? `_${t.said(c.problem)}_` : null
  if (card.what === 'app') return message(lines(body, problem, 'This is answered in the app.'), open(c.link, true))
  if (card.what === 'threads') return message(lines(body, problem), { label: card.options.length === 1 ? 'Start it' : 'Start them', choice: `start:${id}`, isMain: true }, { label: 'Not now', choice: `later:${id}` }, open(c.link))
  const main = card.recommended ?? 0
  return message(
    lines(body, problem, card.recommended === undefined ? null : `It recommends: ${t.said(card.options[main] ?? '')}.`, 'Press one, or write your answer here.'),
    ...card.options.map((label, i): Button => ({ label: label.length > 75 ? `${label.slice(0, 74).toWellFormed()}…` : label, choice: `pick:${id}:${i}`, ...(i === main ? { isMain: true } : {}) })), open(c.link),
  )
}

function goalMessage({ name, link, news }: WorkstreamContents['goal'], shows: Shows, t: WordTools): Message {
  const who = `**${t.said(name)}**`
  const goal = t.said(news.title)
  const stands = news.value && news.target && !shows.isShared ? ` It is at ${t.said(news.value)}; the goal is ${t.said(news.target)}.` : ''
  const text = {
    reached: `${who} has reached its goal: ${goal}.${stands}`,
    no_change: `${who} ended its work on the goal “${goal}”: three rounds in a row brought no better value.${stands}`,
    until: `${who} ended its work on the goal “${goal}”: its last day is over.${stands}`,
    money: `${who} has used this week’s money for its goal. It goes on by itself with the next week.`,
    not_measured: `${who} could not measure its goal “${goal}”.${news.why && !shows.isShared ? ` ${t.said(news.why)}` : ''}`,
    paused: `The goal of ${who} is paused.${news.why && !shows.isShared ? ` ${t.said(news.why)}` : ''}`,
  }[news.what]
  return message(text, open(link))
}

/** The words of a summary, as a channel shows them and as the workstream reads them in its chat. */
export const reportWords = (summary: Summary, shows: Shows, t: Pick<WordTools, 'withoutCode'>): string => summaryText(summary, shows, (text) => (shows.code ? text : t.withoutCode(text)))

function reportMessage({ summary, link }: WorkstreamContents['report'], shows: Shows, t: WordTools, onlyNamed: boolean): Message {
  const heading = `**${t.said(summary.name)}**${summary.goal && !shows.isShared ? ` · ${t.said(summary.goal)}` : ''}`
  if (shows.isShared) return message(lines(heading, `There is a new summary. ${ELSEWHERE}`), open(link))
  return message(lines(heading, reportWords(summary, shows, t), onlyNamed && t.onlyNamed), open(link))
}

function hereMessage({ items }: WorkstreamContents['here'], id: string, t: WordTools): Message {
  const several = items.length > 1
  const buttons = items.flatMap(({ name, isPaused, isHeld, link }, i): Button[] => [
    ...(isHeld ? [] : [{ label: `${isPaused ? 'Go on' : 'Pause'}${several ? `: ${name.slice(0, 50).toWellFormed()}` : ''}`, choice: `${isPaused ? 'goon' : 'pause'}:${id}:${i}` }]), ...(several ? [] : [open(link)]),
  ])
  return message(lines(...items.map(({ name, text }) => `**${t.said(name)}** ${several ? 'lives here' : 'lives in this channel'}. ${text}`)), ...buttons)
}

export function workstreamMessage({ kind, content }: WorkstreamContent, o: { id: string; shows: Shows; onlyNamed: boolean }, t: WordTools): Message {
  const { id, shows } = o
  switch (kind) {
    case 'talk':
      return talkMessage(content, t)
    case 'said': {
      const heading = `**${t.said(content.name)}**`
      if (shows.isShared) return message(lines(`${heading} has answered.`, ELSEWHERE), open(content.link, true))
      if (!shows.reports) return message(`${heading} has answered. This channel shows no reports, so the answer is in the app.`, open(content.link, true))
      return message(lines(heading, shows.code ? content.text : t.withoutCode(content.text), content.isCut && 'The rest is in the app.'), ...(content.isCut ? [open(content.link)] : []))
    }
    case 'card':
      return cardMessage(content, id, shows, t)
    case 'goal':
      return goalMessage(content, shows, t)
    case 'report':
      return reportMessage(content, shows, t, o.onlyNamed)
    case 'which':
      if (content.chosen) return message(`This goes to **${t.said(content.chosen.name)}**, said ${t.said(content.chosen.by, 100)}.`)
      return message('**Which workstream is this for?**', ...content.options.map(({ name }, i): Button => ({ label: name.length > 75 ? `${name.slice(0, 74).toWellFormed()}…` : name, choice: `which:${id}:${i}` })))
    case 'here':
      return hereMessage(content, id, t)
  }
}

// ── what the bot answers itself ──────────────────────────────────────────────────────────

/** Why it takes nothing from its channel now, and says nothing there. */
export const HELD_WORDS = {
  nobody: 'Nobody looks after it here any more, so it takes nothing from this channel. An administrator can take it over in the settings under “Chat programs”.',
  public: 'This channel was closed when somebody connected it, and is open now, so it says nothing here. An administrator decides in the settings under “Chat programs” whether it goes on.',
  shared: 'Another company reads this channel too, so it says nothing here.',
  left: 'I am not in its channel any more.',
  paused: 'Somebody has paused me in the settings.',
  archived: 'It is archived.',
  gone: 'It is not in its workspace any more.',
} as const

export const HOME_WORDS = {
  not_yours: (name: string) => `You may not work in the workspace of ${name}, so I did not pass this on.`,
  held: (name: string, why: keyof typeof HELD_WORDS) => `I did not pass this on to ${name}. ${HELD_WORDS[why]}`,
  too_many: (name: string) => `People wrote very much to ${name} in this hour. Write this once more a little later.`,
  commands: (name: string) => `What you write to me here goes to the workstream ${name}. I understand too:\n• status: how it stands\n• pause, go on: stops its work, and lets it go on\n• new: something that does not belong to the workstream`,
  commands_of_many: 'Several workstreams live in this channel. What you write to me here goes to one of them. I understand too:\n• status: how they stand, with buttons that stop their work and let it go on\n• new: something that does not belong to any of them',
  new_begins: 'We begin something that does not belong to a workstream. What is the task?',
  paused: (name: string, by: string) => `${by} paused ${name}. Nothing new begins until somebody writes “go on”.`,
  goes_on: (name: string, by: string) => `${by} lets ${name} go on.`,
  paused_already: (name: string) => `${name} is paused already.`,
  goes_on_already: (name: string) => `${name} is not paused.`,
  is_paused: (name: string) => `${name} is paused. Write “go on” to let it go on.`,
  not_heard: 'The workspace did not hear this. Press once more, or do it in the app.',
} as const

/** Words that mean the workstream itself, in a channel in which one lives. */
export type HomeCommand = 'status' | 'pause' | 'resume' | 'new' | 'other'
const COMMANDS: ReadonlyMap<string, HomeCommand> = new Map([['status', 'status'], ['pause', 'pause'], ['go on', 'resume'], ['resume', 'resume'], ['continue', 'resume'], ['new', 'new'], ['stop', 'other'], ['cancel', 'other'], ['repo', 'other'], ['repository', 'other']])
export const homeCommandIn = (text: string): HomeCommand | null => COMMANDS.get(text.trim().replace(/^\//, '').replace(/(?<![.!?])[.!?]+$/, '').replace(/\s+/g, ' ').toLowerCase()) ?? null


