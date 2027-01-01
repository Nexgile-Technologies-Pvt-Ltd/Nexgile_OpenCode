/**
 * CTL-7: sources that each person signs in to with their own account, in a chat (docs/cloud/personal-sign-ins.md). What holds is the
 * host's to say (`SessionManager.setOwnSignInsHost`, the cloud runner's `person-sources/`); what is called, and with whose account, is in
 * `@nexgile/shared/sources/own-sign-ins`. Here is for whom a turn asks, and the card for the person who has to sign in first.
 *
 * There is one card for a source and a person, however many calls wait for it, and the agent stops there. The chat goes on by itself when
 * they signed in, wherever they did, or when they say that it goes on without. It then works for that person, also when somebody else wrote
 * in the meantime.
 */
import type { Message, MessageAuthor, SourceSignInCard } from '@nexgile/core/types'
import { generateMessageId, type SendMessageOptions } from '@nexgile/shared/protocol'
import { getSourcesBySlugs, type LoadedSource } from '@nexgile/shared/sources'
import { OwnSignInRefusal, ownSignInRuleOf, ownSignInsNote, ownSignInWords, type OwnSignIn, type OwnSignInAsk, type OwnSignInRule, type OwnSignInWait, type SourceFor, type SourceTurn } from '@nexgile/shared/sources/own-sign-ins'
import type { SessionManager } from '../SessionManager'
import { type Places, whenThereIsRoom } from './idle-agents'
import type { ManagedSession } from './managed-session'
import { headersForPlatform } from './outside-caller'
import { isSourceOnForSession } from './project-tools'
import { sessionLog } from './runtime'
import { labelSystemNotice } from './turn-helpers'
import { actsForOf, gitPersonOf, spendingOf, throughService, turnPersonOf } from './turn-persons'

/** Work that goes on by itself: what the agent hears, for whom, and what it waited for. `isSent`: its turn is about to begin. */
export interface SignInNotice {
  text: string
  options: Pick<SendMessageOptions, 'hidden' | 'actsFor'>
  wait: { person: string; sourceId: string; how: Exclude<SourceSignInCard['status'], 'waiting'> }
  isSent?: boolean
}
/** Takes up the work of a chat in place of the chat itself, as a project does for its threads. False: it is not one of theirs. */
export type NoticeTaker = (workspaceId: string, sessionId: string, text: string, options: SignInNotice['options']) => boolean
/** The places that the work of a chat shares with others; null: it is not one of theirs. */
export type NoticePlaces = (workspaceId: string, sessionId: string) => Places | null

/** For whom the session asks a source now. */
export function sourcePersonOf(manager: Pick<SessionManager, 'sessions'>, managed: ManagedSession): SourceFor {
  const person = turnPersonOf(managed)
  if (person.kind !== 'nobody') return person
  const { payer } = spendingOf(managed, id => manager.sessions.get(id))
  if (payer && /^(?:run|automation):/.test(payer)) return { kind: 'work', name: payer }
  const by = gitPersonOf(managed)
  return by.kind === 'nobody' && (by.start === 'schedule' || by.start === 'event') ? { kind: 'work', name: by.start } : { kind: 'nobody' }
}

/** What the servers of the session's sources are made for. `begins`: a turn does, and has them from its first word. */
export function sourceTurnOf(this: SessionManager, managed: ManagedSession, begins = false): SourceTurn {
  if (begins) managed.ownSignIns = undefined
  return {
    who: () => sourcePersonOf(this, managed),
    signInNeeded: ask => askForSignIn.call(this, managed, ask),
    found: (rule, signIn) => {
      if (!begins) return
      (managed.ownSignIns ??= new Map()).set(rule.id, [rule, signIn])
      // What waited for it goes on with this turn
      if (signIn.state === 'signed_in') settleCards.call(this, managed, { person: signIn.person, sourceId: rule.id, how: 'signed_in' })
    },
    headersFor: url => headersForPlatform(managed, url, id => this.sessions.get(id)),
  }
}

/** What the agent hears of it with the turn that begins, or null. */
export const turnSignInsNote = (managed: ManagedSession): string | null => (managed.ownSignIns ? ownSignInsNote(managed.ownSignIns.values()) : null)

/** The agent called `source_oauth_trigger`, or another tool for a sign-in. */
export async function askInSession(this: SessionManager, sessionId: string, rule: OwnSignInRule): Promise<string> {
  const managed = this.sessions.get(sessionId)
  if (!managed || !this.ownSignInsHost) return ownSignInWords.page(rule)
  const who = sourcePersonOf(this, managed)
  if (who.kind === 'several' || who.kind === 'nobody') return ownSignInWords[who.kind](rule)
  const signIn = (await this.ownSignInsHost.signInsOf(who, [rule])).get(rule.id) ?? { state: 'away' as const }
  if (signIn.state === 'signed_in') {
    // This turn began because of it, and would begin for ever
    if (managed.signInWentOn === rule.id) return `The person is signed in to ${rule.name}, and it still does not offer its tools: it may not answer now. Say so, and go on without it.`
    // it is there since the turn began, or the agent did not see it, or the chat was begun without the source: the next message has its tools
    turnOn(this, managed, rule.slug)
    endWith(this, managed, { person: signIn.person, sourceId: rule.id, how: 'signed_in' }, ownSignInWords.there(rule.name), who.kind === 'work')
    return `The person is signed in to ${rule.name}. Its tools are there with your next turn, which begins by itself when you stop here.`
  }
  return signIn.state === 'needed' || signIn.state === 'ended' ? askForSignIn.call(this, managed, { rule, person: signIn.person, name: signIn.name, state: signIn.state }) : ownSignInWords[signIn.state](rule)
}

/** The agent called a tool of a source that has none for it, since somebody has to sign in first. Throws what it hears; returns for any other source. */
export async function refuseWithoutSignIn(this: SessionManager, managed: ManagedSession, source: Pick<LoadedSource, 'config'>): Promise<void> {
  const rule = ownSignInRuleOf(source)
  if (rule) throw new OwnSignInRefusal('sign_in_needed', await askInSession.call(this, managed.id, rule))
}

/** The chat that people see: of a helper of an agent, the one that it helps. */
function shownChat(manager: SessionManager, managed: ManagedSession): ManagedSession {
  let shown = managed
  for (let depth = 0; depth < 20 && shown.hidden && shown.parentSessionId; depth++) {
    const parent = manager.sessions.get(shown.parentSessionId)
    if (!parent) break
    shown = parent
  }
  return shown
}

const isOf = (message: Message, sourceId: string, person: string): boolean => message.sourceSignIn?.source.id === sourceId && message.sourceSignIn.person.id === person

function askForSignIn(this: SessionManager, asking: ManagedSession, ask: OwnSignInAsk): string {
  const { rule, person } = ask
  const host = this.ownSignInsHost
  if (!host) return ownSignInWords.page(rule)
  const managed = shownChat(this, asking)
  const at = managed.messages.findLastIndex(message => isOf(message, rule.id, person))
  const last = managed.messages[at]
  // They said that it goes on without: that holds until they write again
  if (last?.sourceSignIn?.status === 'without' && !managed.messages.slice(at + 1).some(message => message.role === 'user' && message.author?.id === person)) return ownSignInWords.goOnWithout(rule.name)
  const waits = last?.sourceSignIn?.status === 'waiting' ? last : undefined
  host.waitFor({ sessionId: managed.id, person, sourceId: rule.id })
  const [behind] = actsForOf(asking)
  if (behind) (managed.signInFor ??= new Map()).set(person, behind)
  const isAgain = ask.state === 'ended'
  if (waits?.sourceSignIn?.isAgain === isAgain) return ownSignInWords.card(ask)
  const card: SourceSignInCard = {
    source: { id: rule.id, slug: rule.slug, name: rule.name },
    isAgain,
    isKey: rule.isKey,
    person: authorOf(managed, person, ask.name ?? nameFrom(asking.ownSignIns?.get(rule.id)?.[1], person)),
    url: host.pageOf(rule),
    ...(sourcePersonOf(this, asking).kind === 'work' ? { isUnattended: true } : {}),
    status: 'waiting',
  }
  const message: Message = waits ?? { id: `sourcesignin-${generateMessageId()}`, role: 'info', content: '', timestamp: this.monotonic() }
  message.sourceSignIn = card
  // for a reader whose app is older than the card, and for whoever reads the chat as text
  message.content = card.person.name ? `Waits for ${card.person.name} to sign in to ${rule.name}` : `Waits for somebody to sign in to ${rule.name}`
  if (!waits) managed.messages.push(message)
  show(this, managed, message)
  sessionLog.info(`Session ${managed.id}: a sign-in at a source is missing (${ask.state})`)
  return ownSignInWords.card(ask)
}

const authorOf = (managed: ManagedSession, id: string, name = ''): MessageAuthor => managed.messages.findLast(message => message.author?.id === id)?.author ?? { id, name }
/** Work that nobody waits for: nobody wrote it, and its owner's name came with the look for their sign-in. */
const nameFrom = (signIn: OwnSignIn | undefined, person: string): string | undefined => (signIn && 'name' in signIn && signIn.person === person ? signIn.name : undefined)

function show(manager: SessionManager, managed: ManagedSession, message: Message): void {
  manager.persistSession(managed)
  manager.sendEvent({ type: 'source_sign_in', sessionId: managed.id, message: { ...message } }, managed.workspace.id)
}

/** The cards of this person for this source, and what looked for their sign-in, are over. */
function settleCards(this: SessionManager, managed: ManagedSession, { person, sourceId, how }: SignInNotice['wait']): void {
  for (const message of managed.messages) {
    if (message.sourceSignIn?.status !== 'waiting' || !isOf(message, sourceId, person)) continue
    message.sourceSignIn = { ...message.sourceSignIn, status: how }
    show(this, managed, message)
  }
  if (isSame(managed.signInNotice, person, sourceId)) managed.signInNotice = undefined
  waitsNoMore(this, managed, { person, sourceId })
}

/**
 * Nothing looks for this sign-in any more, once the disk says that the card is settled and the turn runs. The other way round, a runner that
 * is killed in between would come back with a card that waits, and with nothing that ever looks for it.
 */
function waitsNoMore(manager: SessionManager, managed: ManagedSession, wait: Pick<OwnSignInWait, 'person' | 'sourceId'>): void {
  manager.flushSession(managed.id).then(
    () => {
      // the agent may have asked for it once more meanwhile
      const isAskedAgain = managed.messages.some(message => message.sourceSignIn?.status === 'waiting' && isOf(message, wait.sourceId, wait.person))
      if (!isAskedAgain) manager.ownSignInsHost?.stopWaiting(managed.id, { person: wait.person, sourceId: wait.sourceId })
    },
    (error: unknown) => sessionLog.warn(`Session ${managed.id}: its card for a sign-in could not be written down, so it is looked for once more:`, error),
  )
}

const isSame = (notice: SignInNotice | undefined, person: string, sourceId: string): boolean => notice?.wait.person === person && notice.wait.sourceId === sourceId

/**
 * The host found a sign-in that a chat waits for, or that nobody signs in there themselves any more. It says so again until the card is
 * settled, which happens when the turn begins: a runner that is killed in between loses nothing, and says it once more.
 */
export async function onSignedIn(this: SessionManager, wait: OwnSignInWait, how: 'signed_in' | 'over'): Promise<void> {
  const managed = this.sessions.get(wait.sessionId)
  if (!managed) return this.ownSignInsHost?.stopWaiting(wait.sessionId)
  await this.ensureMessagesLoaded(managed)
  if (isSame(managed.signInNotice, wait.person, wait.sourceId)) return
  const card = managed.messages.findLast(message => message.sourceSignIn?.status === 'waiting' && isOf(message, wait.sourceId, wait.person))?.sourceSignIn
  if (!card) return waitsNoMore(this, managed, wait)
  turnOn(this, managed, card.source.slug)
  endWith(this, managed, { ...wait, how }, how === 'over' ? ownSignInWords.over(card.source.name) : ownSignInWords.there(card.source.name), card.isUnattended === true)
}

/**
 * Its agent asked for the source, and is told that the next turn has its tools. A chat that was begun without the source, as a thread from a
 * chat program is, has it from now on, as after the sign-in for everybody (`completeAuthRequest`).
 */
function turnOn(manager: SessionManager, managed: ManagedSession, slug: string): void {
  const slugs = managed.enabledSourceSlugs ?? []
  // one that is switched off for the chat's project stays off
  if (slugs.includes(slug) || !isSourceOnForSession(managed, slug)) return
  managed.enabledSourceSlugs = [...slugs, slug]
  sessionLog.info(`Session ${managed.id}: the source ${slug} is on, since its person is signed in there`)
  manager.persistSession(managed)
  manager.sendEvent({ type: 'sources_changed', sessionId: managed.id, enabledSourceSlugs: managed.enabledSourceSlugs }, managed.workspace.id)
}

/** The card's buttons. Only the person whom it is for answers it. */
export async function answerSourceSignIn(this: SessionManager, sessionId: string, messageId: string, answer: 'signed_in' | 'without', by: string | undefined): Promise<SourceSignInCard> {
  const managed = this.sessions.get(sessionId)
  if (managed) await this.ensureMessagesLoaded(managed)
  const card = managed?.messages.find(({ id }) => id === messageId)?.sourceSignIn
  if (!managed || !card) throw new Error('This card is not there any more.')
  if (card.person.id !== by) throw new Error('Only the person whom this waits for can answer it.')
  // pressed twice, or in two windows
  if (card.status !== 'waiting') return card
  const wait = { person: card.person.id, sourceId: card.source.id, how: 'without' as const }
  if (answer === 'signed_in') {
    // after a week nothing looks for it any more
    this.ownSignInsHost?.waitFor({ sessionId, person: wait.person, sourceId: wait.sourceId })
    this.ownSignInsHost?.lookNow()
    return card
  }
  const isWorking = managed.isProcessing
  if (isWorking) settleCards.call(this, managed, wait)
  endWith(this, managed, wait, ownSignInWords.goOnWithout(card.source.name), card.isUnattended === true)
  return { ...card, status: 'without' }
}

/** The work goes on with these words: now, or when the turn that runs has ended, whose agent may have given up on it already. */
function endWith(manager: SessionManager, managed: ManagedSession, wait: SignInNotice['wait'], text: string, isUnattended: boolean): void {
  // For the person whom it waited for, and not for whoever wrote last. Work that nobody waits for stays what it is.
  const now = turnPersonOf(managed)
  const isTheirs = isUnattended || (now.kind === 'person' && now.id === wait.person)
  // After a restart it is not known whether they asked themselves: their rights count then, and their name does not
  managed.signInNotice = { text, wait, options: { hidden: true, ...(isTheirs ? {} : { actsFor: [managed.signInFor?.get(wait.person) ?? throughService(wait.person)] }) } }
  if (!managed.isProcessing) goOn(manager, managed)
}

/** A turn begins. When it is the one that goes on, its card is settled. */
export function beginTurnSignIns(this: SessionManager, managed: ManagedSession): void {
  const notice = managed.signInNotice
  managed.signInWentOn = notice?.isSent ? notice.wait.sourceId : undefined
  if (notice?.isSent) settleCards.call(this, managed, notice.wait)
}

/** The agent said why it needs the source after the card was there. The card is what the person answers, so it goes below what they read first. */
function putCardsLast(manager: SessionManager, managed: ManagedSession): void {
  const ofTurn = managed.messages.slice(managed.messages.findLastIndex(message => message.role === 'user') + 1)
  const lastWord = ofTurn.findLastIndex(message => !message.sourceSignIn)
  for (const message of ofTurn.slice(0, Math.max(lastWord, 0))) {
    if (message.sourceSignIn?.status !== 'waiting') continue
    managed.messages.splice(managed.messages.indexOf(message), 1)
    message.timestamp = manager.monotonic()
    managed.messages.push(message)
    show(manager, managed, message)
  }
}

/** The turn ended: what waited goes on, after the words of people that wait. */
export function endTurnSignIns(this: SessionManager, managed: ManagedSession): void {
  putCardsLast(this, managed)
  managed.signInFollows = undefined
  const notice = managed.signInNotice
  if (!notice || this.quitting) return
  // They stopped it, so nothing begins by itself
  if (managed.stopRequested) settleCards.call(this, managed, notice.wait)
  else if (managed.messageQueue.length === 0) {
    managed.signInFollows = !managed.isArchived
    setTimeout(() => goOn(this, managed), 0)
  }
}

/** All chats that waited for the same sign-in hear of it in one moment, so each begins when there is room for it. */
function goOn(manager: SessionManager, managed: ManagedSession): void {
  let places: Places | null = null
  for (const placesOf of manager.noticePlaces) places ??= placesOf(managed.workspace.id, managed.id)
  whenThereIsRoom.call(manager, managed, () => goOnNow(manager, managed), places ? { places } : {})
}

function goOnNow(manager: SessionManager, managed: ManagedSession): void {
  const notice = managed.signInNotice
  if (!notice || notice.isSent || managed.isProcessing || manager.quitting || manager.sessions.get(managed.id) !== managed) return
  const settle = () => settleCards.call(manager, managed, notice.wait)
  // Put away meanwhile: nobody waits for it any more
  if (managed.isArchived) return settle()
  const text = labelSystemNotice(notice.text)
  // a thread is its project's to take up, which then shows that it works again, or keeps the words while it is paused
  for (const take of manager.noticeTakers) if (take(managed.workspace.id, managed.id, text, notice.options)) return settle()
  notice.isSent = true
  manager.sendMessage(managed.id, text, [], [], notice.options).catch((error: unknown) => {
    sessionLog.error(`Session ${managed.id}: could not go on after a sign-in:`, error)
    if (managed.signInNotice === notice) settle()
  })
}

/** What a chat that ended its turn waits for, in one sentence for its project; undefined: nothing. */
export function waitsForSignIn(managed: ManagedSession): string | undefined {
  const cards = managed.messages.flatMap(({ sourceSignIn }) => (sourceSignIn?.status === 'waiting' ? [sourceSignIn] : []))
  if (cards.length === 0) return undefined
  const names = new Intl.ListFormat('en', { type: 'conjunction' }).format([...new Set(cards.map(card => card.source.name))])
  const [who, ...others] = [...new Set(cards.map(card => card.person.name))]
  return `Waits for ${who && others.length === 0 ? who : 'somebody'} to sign in to ${names} with their own account.`
}

/** Another choice for these sources: whoever has one of them in use is connected anew, also in the middle of a turn. */
export async function ownSignInsChanged(this: SessionManager, slugs: ReadonlySet<string>): Promise<void> {
  for (const managed of [...this.sessions.values()]) {
    if (managed.agent && managed.enabledSourceSlugs?.some(slug => slugs.has(slug))) {
      await this.reloadSessionSources(managed).catch((error: unknown) => sessionLog.warn(`Session ${managed.id}: its sources were not connected anew:`, error))
    }
    takeBackForAll(this, managed, slugs)
  }
}

/**
 * The chat shows a card for the sign-in that everybody uses, and since now each person has their own: nobody can answer it any more. It is taken
 * back, and the work goes on, for the person whom it was for, who gets the card for their own.
 */
function takeBackForAll(manager: SessionManager, managed: ManagedSession, slugs: ReadonlySet<string>): void {
  const asked = managed.pendingAuthRequest
  if (!asked || !slugs.has(asked.sourceSlug)) return
  const [source] = getSourcesBySlugs(managed.workspace.rootPath, [asked.sourceSlug])
  const rule = source && ownSignInRuleOf(source)
  // with `both` the one for everybody is still good to read
  if (rule?.mode !== 'own') return
  manager.completeAuthRequest(managed.id, { requestId: asked.requestId, sourceSlug: asked.sourceSlug, success: false, cancelled: true, takenBack: ownSignInWords.takenBack(rule.name) })
    .catch((error: unknown) => sessionLog.error(`Session ${managed.id}: could not go on after another choice for ${asked.sourceSlug}:`, error))
}
