/**
 * PRQ-6: commits and pull requests in the name of the person whom a turn works for, in a cloud workspace whose organisation chose
 * it. What holds is the host's to say (`SessionManager.setPersonGitHost`, the cloud runner's `person-git/`); here it is asked
 * before each turn, its Git settings reach the session's commands, and the agent hears what is refused.
 *
 * Something that needs an account of the person is refused, never done in another name. The chat then shows a card that leads to
 * their Git accounts, and goes on by itself once the account is there.
 */
import type { GitAccountCard, Message, MessageAuthor } from '@nexgile/core/types'
import { getThreadCommandEnv } from '@nexgile/shared/agent'
import { accountThereNote, personGitNote, type AccountAsk, type PersonGitSession } from '@nexgile/shared/git/person-git'
import { generateMessageId } from '@nexgile/shared/protocol'
import type { SessionManager } from '../SessionManager'
import { btwRootSessionId } from './btw'
import type { ManagedSession } from './managed-session'
import { sessionLog } from './runtime'
import { gitPersonOf } from './turn-persons'

/** Before the agent of a turn is made: the way to the Git servers for the person it works for. Never throws. */
export async function beginTurnGit(this: SessionManager, managed: ManagedSession): Promise<void> {
  const host = this.personGitHost
  if (!host) return
  managed.turnGit = await host.turnBegins({ id: managed.id, hasHooks: getThreadCommandEnv(managed.id) !== undefined, person: () => gitPersonOf(managed), place: () => placeOf(this, managed) })
  for (const at of managed.turnGit) if (at.as === 'person' || at.hasAccount) settleCards.call(this, managed, card => card.server === at.host && (at.as === 'person' || card.isBots === true))
  // The agent's program keeps the environment it began with; the conversation goes on in a new one
  if (managed.agent && managed.agentGitEnv !== gitEnvOf.call(this, managed)) await this.disposeManagedAgentRuntime(managed, 'another way to the Git servers')
}

function placeOf(manager: SessionManager, managed: ManagedSession): ReturnType<PersonGitSession['place']> {
  const id = btwRootSessionId(manager, managed)
  const chat = manager.sessions.get(id)
  return { folders: [managed.workingDirectory, ...(managed.additionalDirectories ?? [])].filter(folder => folder !== undefined), chat: { id, ...(chat?.name && !chat.hidden && { title: chat.name }) } }
}

const gitEnvOf = function (this: SessionManager, managed: ManagedSession): string {
  return JSON.stringify(this.personGitHost?.commandEnv(managed.id, {}) ?? {})
}

/** What the commands of the agent that is made now get besides `env`. */
export function agentGitEnv(this: SessionManager, managed: ManagedSession, env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  managed.agentGitEnv = gitEnvOf.call(this, managed)
  return this.personGitHost?.commandEnv(managed.id, { ...process.env, ...env }) ?? {}
}

/** What the agent hears about it with the turn that begins, or null. */
export function turnGitNote(managed: ManagedSession): string | null {
  return managed.turnGit ? personGitNote(managed.turnGit) : null
}

/** A command was refused because the person has no account that works at a Git server, or the account is there now. */
export function onGitAccount(this: SessionManager, ask: AccountAsk, state: 'needed' | 'there'): void {
  const managed = this.sessions.get(ask.sessionId)
  if (!managed) return
  if (state === 'needed') return askForAccount.call(this, managed, ask)
  settleCards.call(this, managed, card => card.server === ask.host && card.person.id === ask.personId)
  const note = accountThereNote(ask)
  // A turn that still runs ends first: its agent may have given up on it already
  if (!this.wakeIdleSessionWithNotice(managed.id, note)) managed.gitAccountThere = note
}

/** The turn ended: what waited for an account that came meanwhile goes on. */
export function endTurnGit(this: SessionManager, managed: ManagedSession): void {
  this.personGitHost?.turnEnded(managed.id)
  const note = managed.gitAccountThere
  if (!note) return
  managed.gitAccountThere = undefined
  // Words of a person that wait, or a turn that they stopped, come first
  if (managed.messageQueue.length > 0 || managed.stopRequested || this.quitting) return
  setTimeout(() => void this.wakeIdleSessionWithNotice(managed.id, note), 0)
}

function askForAccount(this: SessionManager, managed: ManagedSession, ask: AccountAsk): void {
  const waits = managed.messages.findLast(message => message.gitAccount?.status === 'waiting' && message.gitAccount.server === ask.host && message.gitAccount.person.id === ask.personId)
  if (waits?.gitAccount?.needs === ask.needs) return
  const card: GitAccountCard = { provider: ask.provider, server: ask.host, needs: ask.needs, person: authorOf(managed, ask.personId), url: ask.page, status: 'waiting', ...(ask.isBots && { isBots: true }) }
  const message: Message = waits ?? { id: `gitaccount-${generateMessageId()}`, role: 'info', content: '', timestamp: this.monotonic() }
  message.gitAccount = card
  message.content = `Waits for a Git account: ${card.person.name}, ${ask.host}`
  if (!waits) managed.messages.push(message)
  show.call(this, managed, message)
  sessionLog.info(`Session ${managed.id}: a Git account is missing at ${ask.provider} (${ask.needs})`)
}

/** Whoever linked their account needs no card any more. */
function settleCards(this: SessionManager, managed: ManagedSession, isIt: (card: GitAccountCard) => boolean): void {
  for (const message of managed.messages) {
    if (message.gitAccount?.status !== 'waiting' || !isIt(message.gitAccount)) continue
    message.gitAccount = { ...message.gitAccount, status: 'linked' }
    show.call(this, managed, message)
  }
}

function show(this: SessionManager, managed: ManagedSession, message: Message): void {
  this.persistSession(managed)
  this.sendEvent({ type: 'git_account', sessionId: managed.id, message: { ...message } }, managed.workspace.id)
}

const authorOf = (managed: ManagedSession, id: string): MessageAuthor => managed.messages.findLast(message => message.author?.id === id)?.author ?? { id, name: '' }
