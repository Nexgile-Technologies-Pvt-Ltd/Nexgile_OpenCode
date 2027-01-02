/**
 * What the model of a talk can look at and propose (EVR-4): the chats and threads that the person may open, told by the runners (CLI-8, `../all-work`), and the
 * repositories in which they may start work. Nothing here wakes a workspace, changes something or leaves the platform.
 *
 * - An entry is named by a short word that stays the same, `w` and seven letters: a model that makes one up finds nothing.
 * - A proposal is checked here as far as it can be, so that nobody is asked for a yes to something that cannot happen. What counts is the check when it is done
 *   (`deeds.ts`): nothing that a model says does something.
 * - Titles, questions and results come from chats, so anybody may have written them. The rules for messages look at them, and entries of a repository that a set
 *   of rules keeps from this model are left out.
 */
import { createHash } from 'node:crypto'
import type { Tool } from '@earendil-works/pi-ai'
import { ALL_WORK_LIMITS, ALL_WORK_THREAD_WORDS, type AllWorkEntry, type AllWorkWorkspace, TALK_LIMITS, type TalkAbout, type TalkProposal, type TalkShown, type TalkStep } from '@nexgile/platform-client'
import { whileAsleep } from '@nexgile/shared/all-work/list'
import { needsTap, type TalkDeed as Tapped } from '@nexgile/shared/talk'
import type { OwnTexts } from '../../modules/message-rules/own-texts.ts'
import { wordsStandIn } from '../../text-search/looked-for.ts'
import type { WorkRepository } from '../chat/repositories.ts'
import type { ReadEntry } from '../all-work/store.ts'

/** What the model is told without asking, so that "what waits for me?" needs no second question to it. */
const TOLD = { waits: 12, others: 12, repositories: 20 }
/** What one call of a tool shows. */
const FOUND = 15
const FOUND_REPOSITORIES = 40

export interface WorkSeen {
  ref: string
  workspace: AllWorkWorkspace
  entry: AllWorkEntry
}

export const refOf = ({ workspaceId, kind, id }: TalkAbout): string => {
  // letters that nobody hears or reads as another one
  const letters = 'abcdefghjkmnpqrstuvwxyz'
  return `w${[...createHash('sha256').update(`${workspaceId}/${kind}/${id}`).digest().subarray(0, 7)].map((byte) => letters[byte % letters.length]).join('')}`
}

const mayAnswer = ({ entry, workspace }: WorkSeen): boolean => (entry.isInTurn ? workspace.mayApprove : workspace.mayStart)
export const waitsFor = (one: WorkSeen): boolean => one.entry.isWaiting && mayAnswer(one)

/** What the deed is for `needsTap`: `entry` is the one that it is about, as it is now. */
export function tappedOf(proposal: Pick<TalkProposal, 'deed'>, entry: AllWorkEntry | null): Tapped {
  const { deed } = proposal
  if (deed.do !== 'answer') return { kind: deed.do, text: deed.do === 'tell' ? deed.text : deed.task }
  const ask = entry?.ask
  if ('isAllowed' in deed.answer) {
    if (!deed.answer.isAllowed) return { kind: 'deny' }
    // Nobody knows what it would allow: the strictest reading of it
    return { kind: 'allow', ask: ask?.kind === 'approve' ? ask : { kind: 'approve', id: deed.askId, does: 'use', text: '', reason: null } }
  }
  return { kind: 'answer', question: ask?.text ?? '', text: deed.answer.text }
}

type Said = { text: string; isError?: boolean; proposal?: TalkProposal; show?: TalkShown; isBye?: boolean }
type Args = Record<string, unknown>

const string = (description: string) => ({ type: 'string', description })
const ref = string('The word in round brackets behind a chat or thread, such as wabcdefg.')
const tool = (name: string, description: string, properties: Record<string, object> = {}, required: string[] = Object.keys(properties)): Tool => ({ name, description, parameters: { type: 'object', properties, required } }) as Tool

const LOOKS = {
  what_waits: tool('what_waits', 'Everything that waits for the user now, with what it asks.'),
  find_work: tool('find_work', 'Finds chats and threads by words of their title, project, repository, question or result. Without words: those that changed last.', { words: string('A few words. The fewer, the more is found.') }, []),
  read_work: tool('read_work', 'All that is known of one chat or thread: what it does now, what it asks, its last result, its branch, its pull request and what it cost.', { ref }),
  list_repositories: tool('list_repositories', 'The repositories in which the user can start a task.', { words: string('A part of the name.') }, []),
}
const DEEDS = {
  propose_answer: tool(
    'propose_answer', 'Proposes an answer to what a chat or thread asks. The app asks the user for a yes. For a request to run or use something give "allow", for a question give "text".',
    { ref, allow: { type: 'boolean', description: 'Whether it may do what it asked to do.' }, text: string('The answer to its question, in the words of the user.') }, ['ref'],
  ),
  propose_message: tool('propose_message', 'Proposes a message to a chat or thread, with which it goes on. The app asks the user for a yes.', { ref, text: string('The message, as the user would write it to the agent. Complete, without "tell it".') }),
}
const START = tool('propose_task', 'Proposes a new thread, in which an agent works on a task in a repository. The app asks the user for a yes.', { repository: string('Its name, as list_repositories shows it.'), task: string('What to do, with everything that the user said about it.') })
const SHOW = tool('show_work', 'Puts a link to a chat or thread beside your answer, for what the user has to do in the app itself.', { ref })
const BYE = tool('end_talk', 'Ends the talk. Only when the user says goodbye or wants to stop talking.')

const STEPS: Readonly<Record<string, TalkStep>> = { what_waits: 'waiting', find_work: 'find', read_work: 'read', list_repositories: 'repositories' }

export interface DeskOptions {
  now: number
  workspaces: readonly AllWorkWorkspace[]
  entries: readonly ReadEntry[]
  /** Entries with these words, also older ones. */
  find(words: string): Promise<readonly ReadEntry[]>
  /** Null: the list of all work is off for the organisation. */
  isWorkOn: boolean
  /** Null: nobody starts a thread from here. */
  repositories: readonly WorkRepository[] | null
  /** Whether a set of rules keeps this repository from the model. */
  isClosed(entry: ReadEntry): boolean
  rules: OwnTexts | null
  signal: AbortSignal
}

export class TalkDesk {
  private readonly seen = new Map<string, WorkSeen>()
  private readonly places: Map<string, AllWorkWorkspace>
  /** Chats that a set of rules keeps from the model. */
  heldBack = 0

  constructor(private readonly o: DeskOptions) {
    this.places = new Map(o.workspaces.map((one) => [one.id, one]))
    this.take(o.entries)
  }

  private take(entries: readonly ReadEntry[]): WorkSeen[] {
    return entries.flatMap((read) => {
      const workspace = this.places.get(read.workspaceId)
      if (!workspace) return []
      const word = refOf({ workspaceId: read.workspaceId, kind: read.entry.kind, id: read.entry.id })
      const known = this.seen.get(word)
      if (known) return [known]
      if (this.o.isClosed(read)) {
        this.heldBack++
        return []
      }
      const one = { ref: word, workspace, entry: workspace.isAwake ? read.entry : whileAsleep(read.entry) }
      this.seen.set(word, one)
      return [one]
    })
  }

  get tools(): Tool[] {
    const { isWorkOn, repositories, workspaces } = this.o
    const works = isWorkOn && workspaces.length > 0
    return [
      ...(works ? [LOOKS.what_waits, LOOKS.find_work, LOOKS.read_work, SHOW] : []),
      ...(works && workspaces.some((w) => w.mayStart || w.mayApprove) ? [DEEDS.propose_answer, DEEDS.propose_message] : []),
      ...(repositories?.length ? [LOOKS.list_repositories, START] : []),
      BYE,
    ]
  }

  stepOf(name: string): TalkStep | null {
    return Object.hasOwn(STEPS, name) ? STEPS[name]! : null
  }

  /** What the model knows from the start. Null: the rules could not be checked, so nothing may be told. */
  async told(about: TalkAbout | undefined): Promise<string | null> {
    const { isWorkOn, repositories } = this.o
    const all = [...this.seen.values()]
    const waits = all.filter(waitsFor)
    const others = all.filter((one) => !waitsFor(one) && !one.entry.isClosed)
    const works = all.filter(({ entry }) => entry.state === 'works' || entry.state === 'queued').length
    const from = about && this.seen.get(refOf(about))
    const parts = isWorkOn
      ? [
          from ? `The user began this talk from ${this.line(from)}\n"It" and "this" mean this one unless they say something else.` : '',
          waits.length > 0
            ? `${waits.length} ${waits.length === 1 ? 'thing waits' : 'things wait'} for the user${waits.length > TOLD.waits ? `; the first ${TOLD.waits}` : ''}:\n${waits.slice(0, TOLD.waits).map((one) => this.line(one)).join('\n')}`
            : 'Nothing waits for the user.',
          others.length > 0 ? `${works} ${works === 1 ? 'works' : 'work'} now. What works or changed last:\n${others.slice(0, TOLD.others).map((one) => this.line(one)).join('\n')}` : all.length === 0 ? 'The user has no chat and no thread yet.' : '',
          this.heldBack > 0 ? `${this.heldBack} more cannot be shown to you, because a set of rules keeps their repository from this model. Say so when the user asks for one that you do not find.` : '',
        ]
      : ['The list of all chats and threads is off for this organisation, so you see none and can send none a message. Say so when the user asks for them.']
    if (repositories === null) parts.push('Starting a task from here is off for this organisation. Say so when the user asks for one.')
    else if (repositories.length === 0) parts.push('There is no repository in which the user could start a task.')
    else parts.push(`Repositories for a new task${repositories.length > TOLD.repositories ? `, the ones used last of ${repositories.length}` : ''}: ${repositories.slice(0, TOLD.repositories).map(({ name }) => name).join(', ')}.`)
    return this.cleaned(parts.filter(Boolean).join('\n\n'))
  }

  private async cleaned(text: string): Promise<string | null> {
    return this.o.rules ? ((await this.o.rules.clean([text], this.o.signal))?.[0] ?? null) : text
  }

  /** The answer to a call. What a model did wrong is an answer too. */
  async call(name: string, args: Args): Promise<Said> {
    const said = await this.answer(name, args)
    // What it proposes is the user's own words; what is said to the model about chats is looked at
    const text = await this.cleaned(said.text)
    return text === null ? { text: 'The rules of the organisation could not be checked now, so nothing can be shown. Say so.', isError: true } : { ...said, text }
  }

  private async answer(name: string, args: Args): Promise<Said> {
    if (!this.tools.some((one) => one.name === name)) return no(`There is no tool ${name.slice(0, 60)}.`)
    const word = (key: string, most: number = ALL_WORK_LIMITS.words) => (typeof args[key] === 'string' ? args[key].trim().slice(0, most) : '')
    switch (name) {
      case 'what_waits': {
        const waits = [...this.seen.values()].filter(waitsFor)
        return { text: waits.length === 0 ? 'Nothing waits for the user.' : `${waits.length} in all.\n${waits.slice(0, FOUND * 2).map((one) => this.whole(one)).join('\n\n')}` }
      }
      case 'find_work': {
        const words = word('words')
        const found = words ? this.take(await this.o.find(words)) : [...this.seen.values()]
        return { text: found.length === 0 ? 'Nothing was found. Try one word of it, or another one.' : `${found.length} found${found.length > FOUND ? `, the first ${FOUND}` : ''}:\n${found.slice(0, FOUND).map((one) => this.line(one)).join('\n')}` }
      }
      case 'read_work': {
        const one = this.of(args)
        return one ? { text: this.whole(one) } : NOT_THERE
      }
      case 'show_work': {
        const one = this.of(args)
        return one ? { text: 'The link stands there. Say in a few words what the user finds there.', show: { workspaceId: one.workspace.id, kind: one.entry.kind, id: one.entry.id, projectId: one.entry.project?.id ?? null, title: one.entry.title } } : NOT_THERE
      }
      case 'list_repositories': {
        const words = word('words')
        const found = this.o.repositories!.filter((r) => wordsStandIn(words, r.name))
        return { text: found.length === 0 ? 'No repository has this in its name.' : `${found.slice(0, FOUND_REPOSITORIES).map((r) => r.name).join('\n')}${found.length > FOUND_REPOSITORIES ? `\nand ${found.length - FOUND_REPOSITORIES} more` : ''}` }
      }
      case 'propose_answer': return this.proposeAnswer(args, word('text', ALL_WORK_LIMITS.answer))
      case 'propose_message': {
        const [one, text] = [this.of(args), word('text', TALK_LIMITS.message)]
        if (!one) return NOT_THERE
        if (!text) return no('Say what the message is.')
        if (!one.workspace.mayStart) return no('The user may only look at this workspace, so they can send nothing there. Say so.')
        return this.proposed({ deed: { do: 'tell', workspaceId: one.workspace.id, kind: one.entry.kind, id: one.entry.id, text }, title: one.entry.title, asked: null }, one)
      }
      case 'propose_task': {
        const [asked, task] = [word('repository').toLowerCase(), word('task', TALK_LIMITS.task)]
        const all = this.o.repositories!
        const same = all.filter((r) => r.name.toLowerCase() === asked)
        const found = same.length > 0 ? same : all.filter((r) => r.name.toLowerCase().split('/').at(-1) === asked)
        if (found.length !== 1) return no(found.length === 0 ? 'There is no such repository. Look for it with list_repositories, or ask the user which one.' : `Several have this name: ${found.slice(0, 5).map((r) => r.name).join(', ')}. Ask the user which one.`)
        if (!task) return no('Say what the task is.')
        return this.proposed({ deed: { do: 'start', repositoryId: found[0]!.id, task }, title: found[0]!.name, asked: null }, null)
      }
      default: return { text: 'The talk ends after your answer.', isBye: true }
    }
  }

  private of(args: Args): WorkSeen | undefined {
    return typeof args.ref === 'string' ? this.seen.get(args.ref.trim().replace(/^\(|\)$/g, '').toLowerCase()) : undefined
  }

  private proposeAnswer(args: Args, text: string): Said {
    const one = this.of(args)
    if (!one) return NOT_THERE
    const { entry, workspace } = one
    const { ask } = entry
    if (!ask || !entry.isWaiting) return no('It asks nothing now. To tell it something, use propose_message.')
    const right = ask.id.startsWith(ALL_WORK_THREAD_WORDS) ? workspace.mayStart : workspace.mayApprove
    if (!right) return no('The user may not answer the agents of this workspace. Say so.')
    if (ask.kind === 'open') return no('This can only be answered in the app itself. Put a link there with show_work, and say what the user has to do.')
    if (ask.kind === 'approve') {
      if (typeof args.allow !== 'boolean') return no('It asks whether it may do something: give "allow". When the user wants something else, say no with "allow": false and send a message.')
      return this.proposed({ deed: { do: 'answer', ...placeOf(one), askId: ask.id, answer: { isAllowed: args.allow } }, title: entry.title, asked: ask.text }, one)
    }
    const chosen = ask.choices.find((choice) => choice.trim().toLowerCase() === text.toLowerCase()) ?? text
    if (!chosen) return no('It asks a question: give the answer as "text".')
    return this.proposed({ deed: { do: 'answer', ...placeOf(one), askId: ask.id, answer: { text: chosen } }, title: entry.title, asked: ask.text }, one)
  }

  private proposed(proposal: Omit<TalkProposal, 'needsTap'>, one: WorkSeen | null): Said {
    return { text: 'The app asks the user now.', proposal: { ...proposal, needsTap: needsTap(tappedOf(proposal, one?.entry ?? null)) } }
  }

  private line(one: WorkSeen): string {
    const { entry, workspace } = one
    const place = entry.project?.name ?? entry.repository ?? workspace.name
    const says = waitsFor(one) ? `waits: ${askedBy(one)}` : `${STATE[entry.state]}, changed ${this.ago(entry.changedAt)}${entry.doing ? `; it does: ${short(entry.doing)}` : entry.result ? `; it said: ${short(entry.result)}` : ''}`
    return `- "${entry.title}" (${one.ref}), a ${entry.kind} in ${place}: ${says}`
  }

  private whole(one: WorkSeen): string {
    const { entry, workspace } = one
    const pull = entry.pullRequest
    return [
      `"${entry.title}" (${one.ref}), a ${entry.kind}`,
      `state: ${waitsFor(one) ? 'waits for the user' : STATE[entry.state]}${entry.isClosed ? ', closed' : ''}`,
      entry.ask && (waitsFor(one) ? `it waits: ${askedBy(one)}` : 'it asks something that this user may not answer'),
      entry.ask?.kind === 'question' && entry.ask.choices.length > 0 && `to choose from: ${entry.ask.choices.map((choice) => `"${choice}"`).join(', ')}`,
      entry.ask?.kind === 'approve' && entry.ask.reason && `why: ${entry.ask.reason}`,
      entry.doing && `it does now: ${entry.doing}`,
      entry.result && `it said last: ${entry.result}`,
      `workspace: ${workspace.name}${workspace.isAwake ? '' : ' (asleep)'}`,
      entry.project && `project: ${entry.project.name}`,
      entry.repository && `repository: ${entry.repository}${entry.branch ? `, branch ${entry.branch}` : ''}`,
      pull && `pull request: number ${pull.number}${pull.state ? `, ${pull.state}` : ''}`,
      `began ${this.ago(entry.startedAt)}, changed ${this.ago(entry.changedAt)}, cost ${entry.costUsd.toFixed(2)} US dollars`,
    ].filter(Boolean).join('\n')
  }

  private ago(at: string): string {
    const minutes = Math.max(0, Math.round((this.o.now - Date.parse(at)) / 60_000))
    return minutes < 2 ? 'just now' : minutes < 90 ? `${minutes} minutes ago` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} hours ago` : `${Math.round(minutes / 1440)} days ago`
  }
}

const placeOf = ({ workspace, entry }: WorkSeen) => ({ workspaceId: workspace.id, kind: entry.kind, id: entry.id })
const no = (text: string): Said => ({ text, isError: true })
const NOT_THERE = no('There is no such chat or thread. Look for it with find_work, or ask the user which one.')

const STATE: Readonly<Record<AllWorkEntry['state'], string>> = {
  waits: 'waits for somebody else', works: 'works', queued: 'waits for its turn', finished: 'finished', failed: 'failed', stopped: 'stopped',
}
const OPENS: Readonly<Record<string, string>> = {
  edit: 'it wants to change files', long: 'it wants to run something long', careful: 'it wants to do something that needs a careful look', plan: 'it has a plan to agree to', form: 'it has a form to fill in',
  sign_in: 'it needs a sign-in', folder: 'it wants to use a folder', budget: 'its budget is used up', setup: 'something has to be set up', other: 'it needs a person',
}

function askedBy({ entry: { ask } }: WorkSeen): string {
  if (!ask) return 'it needs a person'
  if (ask.kind === 'question') return `it asks "${short(ask.text)}"`
  if (ask.kind === 'approve') return ask.does === 'run' ? `it asks whether it may run "${short(ask.text)}"` : `it asks whether it may use "${short(ask.text)}"`
  return `${OPENS[ask.why] ?? OPENS.other}, which is answered in the app only${ask.text ? `: "${short(ask.text)}"` : ''}`
}

const short = (text: string): string => (text.length > 240 ? `${text.slice(0, 240).toWellFormed()} …` : text).replace(/\s+/g, ' ')
