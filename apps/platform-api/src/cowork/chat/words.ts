/**
 * What the bot says in a chat (DOR-4), and what the thread is told. English, like the rest of what Nexgile writes into other systems. Pure: `say.ts`
 * sends what `messageOf` gives, and changes a message only when that says something else than before.
 *
 * For one round of a thread (from its start, or from a message after its end, to its end) there is one message that changes while it works, one for each
 * question, and one for its end. What a channel may show is asked each time: reports, code, cost.
 */
import { createHash } from 'node:crypto'
import type { AskCard, Button, Message } from '@nexgile/agent-runtime/chat'
import { plain } from '@nexgile/agent-runtime/chat'
import type { CoworkThreadPullRequest, CoworkThreadQuestion } from '@nexgile/platform-client'
import type { OutsideAsk } from '@nexgile/shared/threads/outside-asks'
import type { ThreadRow } from '../threads/store.ts'
import { whyFailed, whyStopped } from '../threads/words.ts'
import { BUDGET_IS_USED } from '../../modules/usage/budget-gate.ts'
import { type DataContents, dataMessage, noteMessage } from './data/words.ts'
import type { RoomRow } from './store.ts'
import { isOfWorkstream, type WorkstreamContent, type WorkstreamContents, workstreamMessage, type WordTools } from './workstreams/words.ts'

/** Who speaks, below what an agent wrote. */
export const SPEAKER = 'Nexgile Cowork'

/** What a place may show. A chat with one person shows all that this person sees in the app. */
export interface Shows {
  reports: boolean
  code: boolean
  cost: boolean
  /** Another company reads there too: only how a thread stands is said, and where it is. */
  isShared?: true
}
export const SHOWS_ALL: Shows = { reports: true, code: true, cost: true }
/** What people chose for a channel. A channel that another company reads shows nothing of it, whatever was chosen. */
export const showsOf = (room: Pick<RoomRow, 'isShared' | 'showsReports' | 'showsCode' | 'showsCost'> | null): Shows =>
  room === null ? SHOWS_ALL : room.isShared ? { reports: false, code: false, cost: false, isShared: true } : { reports: room.showsReports, code: room.showsCode, cost: room.showsCost }

/** A thread as its messages say it, taken when it changed. */
export interface ShownThread {
  title: string
  state: ThreadRow['state']
  waitsFor: ThreadRow['waitsFor']
  isPaused: boolean
  /** The step it is at, and how many there are. */
  step: { n: number; of: number; text: string } | null
  /** Of the last question, when it goes on after an answer. */
  repository: string | null
  /** The channel says so, and nobody chose it. */
  isDefault: boolean
  since: string
  endedAt: string | null
  spentUsd: number
  /** Its AI model has no price. */
  costUnknown?: true
  report: string | null
  errorCode: ThreadRow['errorCode']
  stoppedBy: string | null
  branch: string | null
  pullRequest: CoworkThreadPullRequest | null
  /** One is to come, and is not there yet. */
  waitsForPullRequest: boolean
  link: string
  /** AUT-8: the workstream that lives in the channel and to which it belongs. */
  of?: string
}

/** The report is there before its pull request is found: for so long it says that one comes. */
export const PULL_REQUEST_FOLLOWS_MS = 60_000

export function shownOf(row: ThreadRow, more: { since: Date; isDefault: boolean; link: string }, now: Date): ShownThread {
  const plan = row.plan ?? []
  const at = plan.findIndex((s) => s.state === 'now')
  return {
    title: row.title,
    state: row.state,
    waitsFor: row.waitsFor,
    isPaused: row.state === 'working' && row.pause !== null,
    step: at < 0 ? null : { n: at + 1, of: plan.length, text: plan[at]!.text },
    repository: row.repository,
    isDefault: more.isDefault,
    since: more.since.toISOString(),
    endedAt: row.endedAt?.toISOString() ?? null,
    spentUsd: row.spentUsd,
    ...(row.costKnown ? {} : { costUnknown: true as const }),
    report: row.report,
    errorCode: row.errorCode,
    stoppedBy: row.stoppedByName,
    branch: row.branch,
    pullRequest: row.pullRequest,
    waitsForPullRequest: row.state === 'finished' && row.openPullRequest && !row.isSettled && !row.pullRequest && row.endedAt !== null && now.getTime() - row.endedAt.getTime() < PULL_REQUEST_FOLLOWS_MS,
    link: more.link,
  }
}

/** What each kind of message is made of (`cowork_chat_messages.content`). */
export interface Contents extends WorkstreamContents, DataContents {
  /** Words of ours, once. */
  say: { text: string; buttons?: Button[] }
  /** Changes while the thread works. `conversationId`: for its button. */
  state: { thread: ShownThread; conversationId: string; round: number; /** It works no more in this round. */ isOver: boolean }
  repository: { options: Array<{ id: string; name: string }>; more: number; chosen?: { name: string; by: string } }
  ask: {
    title: string
    link: string
    /** As in `ShownThread`. */
    of?: string
    question: CoworkThreadQuestion
    /** Who can answer, by name; null: nobody of them has a name here. */
    people: string | null
    /** What it asks to approve, as its workspace said it. Null: the workspace was not asked yet, or did not answer. */
    asks: OutsideAsk[] | null
    /** Its answer: whose, and which. `app`: somebody gave it in the app, or by a message. `over`: the thread ended without one. */
    answered?: { by: string; what: string } | 'app' | 'over'
    /** Somebody pressed a button, and the thread has not heard it yet. */
    pressed?: { by: string; at: string; /** The event with the press: when its process was stopped, it goes on with it. */ event: string }
    /** Somebody wants to write an answer. */
    writes?: true
    problem?: string
  }
  /** Somebody wrote to the thread in the app. */
  app: { by: string | null; text: string; link: string }
  end: { thread: ShownThread; files: { count: number; more: boolean } | null; /** The whole of a report that the platform has only a part of. */ report: string | null; isRead: boolean }
}
export type MessageKind = keyof Contents
export type AnyContent = { [K in MessageKind]: { kind: K; content: Contents[K] } }[MessageKind]

// ── small things ──────────────────────────────────────────────────────────

const lines = (...parts: ReadonlyArray<string | false | null | undefined>): string => parts.filter(Boolean).join('\n\n')
const oneLine = (text: string, most = 300): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > most ? `${line.slice(0, most - 1).toWellFormed()}…` : line
}
/** Words that somebody chose, inside a sentence of ours. */
const said = (text: string, most?: number): string => plain(oneLine(text, most))

function lasted(from: string, to: Date): string {
  const minutes = Math.floor((to.getTime() - Date.parse(from)) / 60_000)
  if (minutes < 1) return 'less than a minute'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return minutes % 60 === 0 || hours >= 24 ? `${hours} h` : `${hours} h ${minutes % 60} min`
}
const ofWorkstream = (name: string | undefined): string => (name === undefined ? '' : ` · ${said(name)}`)
const begins = (sentence: string): string => sentence.slice(0, 1).toUpperCase() + sentence.slice(1)
const usd = (n: number): string => `${n.toFixed(2)} US dollars`
/** Less than a cent is not nothing. */
const costOf = (t: ShownThread): string => (t.costUnknown ? 'cost not known' : t.spentUsd > 0 && t.spentUsd < 0.01 ? 'less than 0.01 US dollars' : usd(t.spentUsd))

/** Blocks of code are left out where a place shows none, also one that the end of a cut text left open. Words between single marks stay: names of files stand there. */
export function withoutCode(text: string): string {
  return text.replace(/^([ \t>]*)(`{3,}(?!`)|~{3,}(?!~))[^\n]*\n[\s\S]*?(?:^[ \t>]*\2[`~]*[ \t]*$|$(?![\s\S]))/gm, '$1_(Code is in the app.)_')
}

const openIn = (link: string, isMain = false): Button => ({ label: 'Open in Cowork', link, ...(isMain ? { isMain } : {}) })
const http = (url: string): boolean => /^https:\/\//i.test(url)

const WORD: Readonly<Record<ShownThread['state'], string>> = { queued: 'Starting', starting: 'Starting', working: 'Working', needs_you: 'Needs an answer', finished: 'Finished', failed: 'Failed', stopped: 'Stopped' }
const stateWord = (t: ShownThread): string => (t.state === 'queued' && t.waitsFor === 'active_runs' ? 'Waiting for a free place' : t.isPaused ? 'Waiting for the AI model' : WORD[t.state])

const CHECKS: Readonly<Record<CoworkThreadPullRequest['checks'], string>> = { none: '', pending: 'Checks run', passing: 'Checks green', failing: 'Checks red' }
const PULL_REQUEST: Readonly<Record<CoworkThreadPullRequest['state'], string>> = { open: 'waits for a review', draft: 'is a draft', merged: 'was merged', closed: 'was closed' }

/** What stands in a message that was cut: one message of a chat program becomes several, and nobody reads a book there. */
export const REPORT_SHOWN = 40_000

// ── the message that changes ──────────────────────────────────────────────────────────

/** The same as plain words, for places that read no marks. */
export const plainLine = (t: ShownThread, shows: Shows, now: Date): string => threadLine(t, shows, now).replaceAll('**', '').replace(/\\(.)/g, '$1')

export function threadLine(t: ShownThread, shows: Shows, now: Date): string {
  const isOver = t.state === 'finished' || t.state === 'failed' || t.state === 'stopped'
  const where = t.repository && !shows.isShared ? `Repository **${said(t.repository)}**${t.isDefault ? ', the default of this channel' : ''}.` : ''
  const what = t.state === 'working' && t.isPaused ? 'The AI model does not answer now. The work goes on by itself as soon as it does.' : t.step && !isOver && !shows.isShared ? `Step ${t.step.n} of ${t.step.of}: ${said(t.step.text)}.` : ''
  const time = begins(lasted(t.since, isOver && t.endedAt ? new Date(t.endedAt) : now))
  return [where, what, `${time}${shows.cost ? `, ${costOf(t)}` : ''}.`].filter(Boolean).join(' ')
}

/** Of a place in which the chat program gives the bot only what names it. */
const ONLY_NAMED = 'Here I read only messages that name me, so name me when you write below.'

function stateMessage({ thread: t, conversationId, isOver }: Contents['state'], shows: Shows, now: Date, onlyNamed = false): Message {
  // the first moments have no time worth reading, so that the first message is there at once and does not change for it
  return {
    text: lines(`**${said(t.title)}** · ${isOver && t.state === 'needs_you' ? WORD.working : stateWord(t)}`, threadLine(t, shows, now), onlyNamed && ONLY_NAMED),
    agent: SPEAKER,
    buttons: [openIn(t.link), ...(isOver || t.state === 'finished' || t.state === 'failed' || t.state === 'stopped' ? [] : [{ label: 'Stop', choice: `stop:${conversationId}` }])],
  }
}

// ── what it asks ──────────────────────────────────────────────────────────

const IN_APP: Readonly<Record<string, string>> = {
  approval: 'It asks for an approval that is given in the app only.',
  folder: 'It asks for a folder of the workspace that nobody has allowed yet. That is done in the app only.',
  trust: 'Somebody has to say that this repository can be trusted. That is done in the app only.',
  budget: 'The money for this work is used up. Somebody can allow more in the app.',
  setup: 'The workspace is not set up for this yet. That is done in the app.',
  other_thread: 'It waits for other work that is not finished yet.',
}
const ACTION: Readonly<Record<OutsideAsk['action'], string>> = { run: 'It asks to run a command:', use: 'It asks to use a tool of a connected source:', edit: 'It asks to change a file:', other: 'It asks for an approval:' }

export const isAnswerable = (q: Pick<CoworkThreadQuestion, 'needs'>): boolean => q.needs === 'question' || q.needs === 'blocked'
const fence = (text: string): string => {
  const marks = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(([run]) => run.length + 1)))
  return `${marks}\n${text}\n${marks}`
}

/** The names of a field in the card and of the button that sends it. */
export const ANSWER_FIELD = 'answer'
const ANSWER_MAX = 3_000

function askMessage(c: Contents['ask'], id: string, shows: Shows): Message {
  const heading = `**${said(c.title)}**${ofWorkstream(c.of)}`
  const asked = shows.code ? c.question.text : withoutCode(c.question.text)
  const open = openIn(c.link)
  if (shows.isShared) return { text: lines(heading, c.answered ? 'It does not wait for an answer any more.' : 'It asks something. The question is in the app only, because another company reads this channel too.'), agent: SPEAKER, buttons: [openIn(c.link, !c.answered)] }
  if (c.answered) {
    const how = c.answered === 'app' ? 'Answered in Cowork.' : c.answered === 'over' ? 'Nobody needs to answer any more: the thread has ended.' : `**${said(c.answered.by, 100)}** answered: ${said(c.answered.what)}`
    return { text: lines(heading, isAnswerable(c.question) ? asked : null, how), agent: SPEAKER, buttons: [open] }
  }
  if (c.pressed) return { text: lines(heading, isAnswerable(c.question) ? asked : null, `**${said(c.pressed.by, 100)}** answers …`), agent: SPEAKER, buttons: [open] }
  const who = c.people ? `${said(c.people, 300)} can answer.` : null
  if (isAnswerable(c.question)) {
    const problem = c.problem ? `_${said(c.problem)}_` : null
    if (c.writes) {
      const card: AskCard = {
        title: oneLine(c.title), asked: c.people ? `${oneLine(c.people)} can answer.` : null, text: asked, rows: [], notes: [], ...(c.problem ? { problem: c.problem } : {}),
        fields: [{ kind: 'text', name: ANSWER_FIELD, label: 'Your answer', isLong: true, isRequired: true, longest: ANSWER_MAX }],
      }
      return { text: lines(heading, asked, who, 'Write your answer here.'), agent: SPEAKER, card, buttons: [{ label: 'Send', choice: `answer:${id}`, isMain: true }, open] }
    }
    return {
      text: lines(heading, asked, who, problem, c.question.choices.length > 0 ? null : 'Write your answer here.'),
      agent: SPEAKER,
      buttons: [...c.question.choices.map((label, i): Button => ({ label: oneLine(label, 75), choice: `q:${id}:${i}`, ...(i === 0 ? { isMain: true } : {}) })), { label: 'Write an answer', choice: `write:${id}` }, open],
    }
  }
  const ask = c.question.needs === 'approval' ? (c.asks ?? []).find((one) => !one.inApp) : undefined
  if (!ask || !shows.code) return { text: lines(heading, IN_APP[c.question.needs] ?? IN_APP.approval, who), agent: SPEAKER, buttons: [openIn(c.link, true)] }
  const others = (c.asks?.length ?? 0) - 1
  return {
    text: lines(heading, ACTION[ask.action], fence(ask.what), ask.reason && said(ask.reason, 500), c.problem && `_${said(c.problem)}_`, others > 0 && `It asks for ${others} more: ${others === 1 ? 'that one is' : 'those are'} shown next.`, who),
    agent: SPEAKER,
    buttons: [
      { label: 'Approve once', choice: `ok:${id}:${ask.id}`, isMain: true },
      { label: 'Allow for this thread', choice: `always:${id}:${ask.id}` },
      { label: 'Deny', choice: `no:${id}:${ask.id}` },
      open,
    ],
  }
}

// ── what somebody wrote in the app ──────────────────────────────────────────────────────────

const APP_SHOWN = 2_000
function inApp({ by, text, link }: Contents['app'], shows: Shows): Message {
  const who = `**${said(by ?? 'Somebody', 100)}** answered in Cowork`
  if (!shows.reports) return { text: `${who}.`, agent: SPEAKER, buttons: [openIn(link)] }
  const words = shows.code ? text : withoutCode(text)
  const shown = words.length > APP_SHOWN ? `${words.slice(0, APP_SHOWN - 1).toWellFormed()}…` : words
  return { text: lines(`${who}:`, shown.split('\n').map((line) => `> ${line}`).join('\n')), agent: SPEAKER, buttons: [openIn(link)] }
}

// ── the end ──────────────────────────────────────────────────────────

function stoppedWords(t: ShownThread): string {
  if (t.stoppedBy) return `${said(t.stoppedBy, 100)} stopped it.`
  const why = whyStopped(t.errorCode)
  return why ? `It was stopped: ${why}.` : 'It was stopped.'
}

function endMessage({ thread: t, files, report }: Contents['end'], shows: Shows, now: Date): Message {
  const of = ofWorkstream(t.of)
  if (shows.isShared) return { text: lines(`**${WORD[t.state]}: ${said(t.title)}**${of}`, 'What came of it is in the app only, because another company reads this channel too.'), agent: SPEAKER, buttons: [openIn(t.link)] }
  const pr = t.pullRequest && http(t.pullRequest.url) ? t.pullRequest : null
  const left = pr ? `Pull request #${pr.number} ${PULL_REQUEST[pr.state]}.` : t.branch && t.state !== 'finished' ? `What was done until then is in the branch ${said(t.branch, 200)}.` : ''
  const buttons: Button[] = [
    ...(pr ? [{ label: `Open pull request #${pr.number}`, link: pr.url, isMain: true }] : []),
    t.state === 'finished' && files && files.count > 0 ? { label: 'Review changes', link: t.link.includes('&thread=') ? `${t.link}&show=changes` : t.link } : openIn(t.link),
  ]
  const numbers = [files && files.count > 0 && `${files.count}${files.more ? ' or more' : ''} ${files.count === 1 && !files.more ? 'file' : 'files'} changed`, t.endedAt && lasted(t.since, new Date(t.endedAt)), shows.cost && costOf(t)].filter(Boolean).join(', ')
  if (t.state === 'stopped') return { text: lines(`**Stopped: ${said(t.title)}**${of}`, stoppedWords(t), left), agent: SPEAKER, buttons }
  if (t.state === 'failed') return { text: lines(`**Failed: ${said(t.title)}**${of}`, `It could not be finished: ${whyFailed(t.errorCode)}. The app says more.`, left), agent: SPEAKER, buttons }
  const checks = pr && pr.state !== 'closed' ? CHECKS[pr.checks] : ''
  const whole = (report ?? t.report ?? '').trim()
  const shown = !shows.reports ? 'The report is in the app.' : whole ? (shows.code ? whole : withoutCode(whole)) : 'The work is done.'
  return {
    text: lines(`**Finished: ${said(t.title)}**${of}${checks ? ` · ${checks}` : ''}`, shown.slice(0, REPORT_SHOWN).toWellFormed(), shown.length > REPORT_SHOWN && 'The rest of the report is in the app.', pr ? left : t.waitsForPullRequest ? 'The pull request is on its way.' : '', numbers && `${begins(numbers)}.`),
    agent: SPEAKER,
    buttons,
  }
}

export const REPOSITORIES_SHOWN = 10

const TOOLS: WordTools = { said, withoutCode, onlyNamed: ONLY_NAMED }

/** `id`: that of the row, which its buttons name. */
export function messageOf(any: AnyContent, o: { id: string; shows: Shows; now: Date; onlyNamed?: boolean }): Message {
  if (isAboutWorkstream(any)) return workstreamMessage(any, { ...o, onlyNamed: o.onlyNamed === true }, TOOLS)
  const { kind, content } = any
  switch (kind) {
    case 'say':
      return { text: content.text, ...(content.buttons ? { buttons: content.buttons } : {}) }
    case 'state':
      return stateMessage(content, o.shows, o.now, o.onlyNamed)
    case 'ask':
      return askMessage(content, o.id, o.shows)
    case 'app':
      return inApp(content, o.shows)
    case 'end':
      return endMessage(content, o.shows, o.now)
    // an answer is made once, by whoever counted it (data/work.ts), and nobody here knows what it says
    case 'data':
      return dataMessage(content, { id: o.id, agent: SPEAKER }) ?? { text: 'Ask once more to see this again.', agent: SPEAKER, isOnlyThere: true }
    case 'data_note':
      return noteMessage(content, { id: o.id, agent: SPEAKER })
    case 'repository': {
      const { options, more, chosen } = content
      if (chosen) return { text: `Repository **${said(chosen.name)}**, chosen by ${said(chosen.by, 100)}.`, agent: SPEAKER }
      return {
        text: lines('**In which repository should I work?**', more > 0 && `There are ${more} more. Write \`repo owner/name\` for one of them.`, 'It is kept for this conversation.'),
        agent: SPEAKER,
        buttons: options.slice(0, REPOSITORIES_SHOWN).map(({ name }, i) => ({ label: oneLine(name, 75), choice: `repo:${o.id}:${i}` })),
      }
    }
  }
}

const isAboutWorkstream = (any: AnyContent): any is WorkstreamContent => isOfWorkstream(any.kind)

/** Two messages with the same digest say the same. */
export const digestOf = (message: Message): string => createHash('sha256').update(JSON.stringify(message)).digest('hex').slice(0, 24)

// ── what the bot answers itself ──────────────────────────────────────────────────────────

const hour = (n: number): string => (n === 1 ? 'one hour' : `${n} hours`)
export const WORDS = {
  hello: 'Hello. Name me with a task, and I work on it in a repository of yours and write here what comes of it. Write "help" to me to see what I understand.',
  connect_first: 'Connect your account first. I have sent you a link in our own chat.',
  connect: 'Connect your account first. Open the link, sign in, and write the number that you see there to me here. The link is for you alone and works for ten minutes. What you asked goes on by itself then.',
  connect_only: 'Open the link, sign in, and write the number that you see there to me here. The link is for you alone and works for ten minutes.',
  connect_label: 'Connect your account',
  connect_later: 'Wrong numbers were written too often. Ask me for a new link in one hour.',
  code_wrong: 'That is not the number of the page. Look at it once more.',
  code_old: 'This link is over. Write "link" to me for a new one.',
  code_elsewhere: 'Open the link first. The number stands on its page after you have signed in.',
  connected: (name: string, org: string) => `You are connected as ${name} of ${org}. Everything that you ask me happens with your own rights there.`,
  already_connected: (name: string, org: string) => `You are connected already, as ${name} of ${org}. Write "unlink" to end that.`,
  unlinked: 'Your account is not connected any more. Threads that you started go on in the app. Write "link" to connect it again.',
  not_linked: 'Your account is not connected.',
  stranger: 'I cannot start work for you: only people of the company that this bot belongs to can.',
  home_who: 'Give me a coding task by naming me in a channel, or write it to me under "Messages". First connect your account: then everything happens with your own rights.',
  home: (name: string, org: string) => `You are connected as ${name} of ${org}. Give me a task by naming me in a channel, with "Work on this" in the menu of a message, or under "Messages". These are the threads that began outside the app and work for you.`,
  no_member: 'I cannot start work for you: you are no member of the organisation any more, or your account is switched off.',
  viewer: 'Your role in the organisation lets you read, and start nothing. Ask an administrator.',
  room_who: 'In this channel I take work only from some people. An administrator decides who they are, in the settings under "Chat programs".',
  no_workspace: 'I cannot start this: you work in no workspace with this repository, and can have no new one made. Ask the owner of a workspace for a place in it.',
  not_there: 'I cannot pass this on: you may not work in the workspace of this thread.',
  not_answer: 'You cannot answer this: only people who may do so in the app can.',
  in_app: 'This is answered in the app only.',
  no_repository: 'I cannot start: I find no repository in which you may work. Connect one in the app, or ask an administrator.',
  repository_unknown: (name: string) => `I find no repository ${name} in which you may work.`,
  repository_twice: (name: string) => `Several Git hosts have a repository ${name}. Start this work in the app.`,
  repository_set: (name: string) => `New work in this conversation goes to the repository ${name}.`,
  repository_works: (name: string) => `This thread works in ${name}. For another repository, start a new conversation.`,
  repository_now: (name: string) => `New work here goes to the repository ${name}. Write "repo owner/name" for another one.`,
  repository_none: 'No repository is chosen here. Write "repo owner/name" for one, or give me a task and I ask you.',
  default_set: (name: string) => `From now on, work that starts in this channel goes to the repository ${name}.`,
  default_none: 'This channel has no repository of its own any more. I ask each time.',
  default_right: 'You cannot set the repository of this channel: administrators and editors can.',
  default_private: 'Only a channel has a repository of its own. Write "repo owner/name" for this conversation.',
  no_thread: 'Nothing is under way in this conversation. Give me a task.',
  nothing_to_stop: 'There is nothing to stop here.',
  stop_late: 'This "stop" came late, and something newer was asked meanwhile. Write it once more when you still want it.',
  stopped: 'It is stopped.',
  before_stop: 'This was written before the thread was stopped, so I did not pass it on. Write it once more when you still want it.',
  new_begins: 'We begin something new. What is the task?',
  no_words: 'What should I do? Write the task to me.',
  voice: 'I cannot listen to spoken messages. Write it to me.',
  other: 'I cannot read this kind of message. Write it as text.',
  too_old: (hours: number) => `This reached me only after ${hour(hours)}, so I did nothing with it. Write it once more when you still want it.`,
  changed: 'You changed a message that I passed on already. Write a new one when the change matters.',
  over: 'This was answered already.',
  with_button: 'An approval is given with its button above, or in the app. I did not pass this on.',
  not_passed: 'The thread did not hear this answer. Give it in the app.',
  went_away: 'I cannot write in that channel any more. The thread goes on in the app.',
  failed: 'I could not do this. Try it again, or start the work in the app.',
  paused: 'I take no work now: somebody has paused this in the settings.',
  limits: 'I cannot start now: a limit of the organisation is reached. Ask me again later.',
  budget: `I cannot start now: ${BUDGET_IS_USED}`,
  too_many_waiting: 'Too many messages wait for this thread already. Write this one again when it has answered.',
  too_long: 'This is too long for me. Write it shorter, or start the work in the app.',
  /** `asks`: a question for a number is answered here too (USE-4). */
  help: (room: boolean, onlyNamed = false, asks = false) =>
    [
      `Give me a task${room ? ' by naming me' : ''}, such as "Repair the total of orders with a voucher". ${onlyNamed ? 'What you write below it with my name in it' : 'Everything that you write here after it'} goes to the same thread. I understand too:`,
      '• status: how the thread stands',
      '• stop: ends its work',
      '• repo owner/name: the repository for new work in this conversation',
      ...(room ? ['• repo default owner/name: the repository of this channel'] : []),
      '• new: begins something new in this conversation',
      '• link, unlink: connects your account, or ends that',
      ...(asks ? [`Ask me for a number too, such as "turnover of December", and I answer at once${room ? ', with what everybody in this channel may see' : ''}. When I take a question for a task, write "data:" before it, and "task:" the other way round.`] : []),
      'Files and pictures go along: at most 5, each at most 5 MB. I never merge a pull request.',
    ].join('\n'),
} as const

/** What was not taken of a message's files. */
export const FILES_LEFT = 'I could not take every file: at most 5, each at most 5 MB, as pictures, PDF or text. The rest went on without them.'

// ── what the thread is told ──────────────────────────────────────────────────────────

export const CONTEXT_TITLE = 'What was written before in this conversation of the chat'
/** Some chat programs show which message somebody answers, in place of a thread. */
export const ANSWERS_NOTE = (by: string): string => `This answers a message of ${by}:`
export const quoted = (text: string): string => text.split('\n').map((line) => `> ${line}`).join('\n')
export const LATE_NOTE = 'This was written before some of what you were told already.'

// ── commands ──────────────────────────────────────────────────────────

export type Command =
  | { name: 'help' | 'status' | 'stop' | 'link' | 'unlink' | 'new' | 'repo' }
  | { name: 'repo_set'; repository: string }
  | { name: 'repo_default'; repository: string | null }

const SIMPLE: ReadonlyMap<string, Command['name']> = new Map([
  ['help', 'help'], ['status', 'status'], ['stop', 'stop'], ['cancel', 'stop'], ['link', 'link'], ['unlink', 'unlink'], ['new', 'new'], ['repo', 'repo'], ['repository', 'repo'],
])
const NAME = /^[\w.-]+(?:\/[\w.-]+){1,5}$/

/** A command stands alone in its message: "stop the timer when the page closes" is a task. */
export function commandIn(text: string): Command | null {
  const words = text.trim().replace(/^\//, '').replace(/(?<![.!?])[.!?]+$/, '').split(/\s+/)
  const [first = '', second = '', third = '', ...rest] = words
  const name = SIMPLE.get(first.toLowerCase())
  if (!name) return null
  if (words.length === 1) return { name } as Command
  if (name !== 'repo' || rest.length > 0) return null
  if (second.toLowerCase() === 'default' && third) {
    if (['none', 'off'].includes(third.toLowerCase())) return { name: 'repo_default', repository: null }
    return NAME.test(third) ? { name: 'repo_default', repository: third } : null
  }
  return !third && NAME.test(second) ? { name: 'repo_set', repository: second } : null
}
