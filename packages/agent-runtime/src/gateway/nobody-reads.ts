/**
 * The form on the website sends what Anna has typed from `noreply@shop.test`, and the answer goes there (#2215, docs/agents/nobody-reads-it.md). Nobody opens that
 * mailbox, nothing comes back, and the work looks done while Anna waits. An agent hears it first, with the address of whoever has written. What it sends there all
 * the same, and what a step of a workflow sends, a person decides.
 *
 * So is the answer to a customer that goes to the colleague who has passed their letter on (docs/agents/passed-on.md): it begins with "Dear Ms Miller", and she never
 * gets it.
 */
import { addressesAt, textsAt } from '@nexgile/agent-spec/mail-addresses'
import { type AnswerTo, answerTo, saysNoReply, takesNoMail } from '@nexgile/agent-spec/no-reply'
import { greetsWriter, type PassedOn, passedOn } from '@nexgile/agent-spec/passed-on'
import { openedIn, signsOfAddresses } from '../content-checks/hidden-addresses.ts'
import type { Approvals, ContentChecks, Json, JsonObject, NobodyReads, Refusal, RunScope, SeenThrough } from '../contracts/index.ts'
import { colleaguesIn } from '../people/ours.ts'
import { getsIt, wordsOf } from '../said-no/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { listDecisionsOfRun, type Store } from '../store/index.ts'
import { heardBefore } from './heard.ts'
import { staysHere } from './of-others.ts'
import type { PreparedAction } from './release.ts'
import type { SaidAmounts } from './said-amounts.ts'

export const NOBODY_THERE: Refusal = 'nobody_reads'
const MOST_SHOWN = 5
const MOST_NEAR = 3
const DEEPEST = 12

export interface NobodyReadsParts {
  store: Store
  keys: RuntimeKeys
  approvals: Pick<Approvals, 'get'>
  said: Pick<SaidAmounts, 'each'>
  content: Pick<ContentChecks, 'reveal'>
}
export interface NobodyReadsAsked {
  scope: RunScope
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title'>
  /** `value`: with the true values. `shown`: with the signs of what is hidden. */
  input: { value: JsonObject; shown: JsonObject }
  /** On what the action rests. */
  observationIds: readonly string[]
  /** Addresses that the company has written into its package: it knows who is there. */
  isNamed: (address: string) => boolean
  /** The action answers something that was read, such as a ticket, and names nobody. */
  isAnswer: () => Promise<boolean>
  /** Whether a read was made with the access of this person. */
  isTheirs: (read: SeenThrough, forPerson: string | null) => boolean
  /** A person was asked about this very action, and their word is looked for after this. */
  isAnswered: boolean
}
export interface NobodyReadsFit {
  all: NobodyReads[]
  /** For each in `all` the true address and the one that most likely is meant, for whoever looks at the letter as if it went there. */
  meant: Array<{ address: string; near: string[] }>
  /** The agent has been told so in this run. */
  isHeard: boolean
}

/** A mail that was read or with which the run has begun. */
interface Mail {
  answer: AnswerTo
  /** A colleague has passed it on, and what the action sends greets whoever has written it. */
  isPassedOn: boolean
  /** With the signs of what is hidden. */
  shown: JsonObject
  /** It was read with the access of a person, and only they may see what stands in it. */
  isHidden: boolean
}

export class MailboxesOfNobody {
  constructor(private readonly parts: NobodyReadsParts) {}

  /** Null: somebody reads what it sends, as far as anybody can tell. */
  async look(asked: NobodyReadsAsked): Promise<NobodyReadsFit | null> {
    const { tool, input, isNamed, isAnswered } = asked
    if (staysHere(tool)) return null
    const everybody = endsSomething(tool) ? [] : receiversIn(input.value)
    const receivers = everybody.filter(({ address }) => !isNamed(address))
    if (receivers.length === 0 && (everybody.length > 0 || !(await asked.isAnswer()))) return null

    const mails = await this.mails(asked, new Set(everybody.map(({ address }) => address)))
    const of = (address: string): Mail[] => about(mails.filter(({ answer }) => answer.from === address), input.shown)
    // who answers a ticket names its number, and the system writes to the customer of it
    const there = receivers.length > 0 ? receivers : about(mails, input.shown, true).map(({ answer }) => ({ path: null, address: answer.from })).filter(({ address }) => !isNamed(address))
    const found = [...new Map(there.map((one) => [`${one.path} ${one.address}`, one])).values()].filter(({ address }) => takesNoMail(address) || of(address).length > 0)
    if (found.length === 0) return null
    const isColleagues = (address: string): boolean => !takesNoMail(address) && of(address).some(({ isPassedOn }) => isPassedOn)
    const wanted = isAnswered ? null : await this.wantedByPeople(asked.scope)
    const left = found.filter(({ address }) => !(isColleagues(address) ? wanted?.forThem : wanted?.to)?.has(address)).slice(0, MOST_SHOWN)
    if (left.length === 0) return null

    const signs = await signsOfAddresses(this.parts.content, asked.scope, [input.shown, ...left.flatMap(({ address }) => of(address).map(({ shown }) => shown))])
    const all = left.map(({ path, address }): NobodyReads => {
      const its = of(address)
      const open = its.filter(({ isHidden }) => !isHidden)
      const near = [...new Set(open.flatMap(({ answer }) => answer.behind))].slice(0, MOST_NEAR)
      const written = open.map(({ shown }) => textsAt(shown).map(({ text }) => saysNoReply(text)).find((one) => one !== null)).find((one) => one !== undefined) ?? null
      const why = takesNoMail(address) ? 'name' : isColleagues(address) ? 'colleague' : its.some(({ answer }) => answer.says !== null) ? 'says' : 'form'
      return { path, address: signs.get(address) ?? address, why, written: why === 'says' ? written : null, near: near.map((one) => signs.get(one) ?? one), isHidden: open.length < its.length && near.length === 0 }
    })
    return {
      all, meant: left.map(({ address }) => ({ address, near: [...new Set(of(address).flatMap(({ answer }) => answer.behind))] })),
      isHeard: !isAnswered && (await this.isHeard(asked, all)),
    }
  }

  private async mails({ scope, observationIds, isTheirs, input }: NobodyReadsAsked, receivers: ReadonlySet<string>): Promise<Mail[]> {
    const { store, said, content } = this.parts
    const read: Array<{ value: Json; shown: Json; isHidden: boolean }> = []
    for (const { by, value, read: from } of await said.each(scope, observationIds)) {
      if (value === undefined || (by !== 'system' && by !== 'others') || (from && from.tool.kind === 'action')) continue
      read.push({ value: await openedIn(content, scope, value), shown: value, isHidden: from ? isTheirs(from.tool, from.forPerson) : false })
    }
    const isColleague = await colleaguesIn(store, scope.areaId, read.map(({ value }) => value))
    const texts = textsAt(input.value).map(({ text }) => text)
    const isForWriter = ({ by, byName, from, name }: PassedOn): boolean => !receivers.has(from) && texts.some((text) => greetsWriter(text, { address: from, name }, { address: by, name: byName }))
    const letterFor = (mail: Json): AnswerTo | null => {
      const letter = passedOn(mail, isColleague)
      return letter !== null && isForWriter(letter) ? { from: letter.by, behind: [letter.from], isTheirs: true, name: letter.name, says: null } : null
    }
    const all: Mail[] = []
    for (const { value, shown, isHidden } of read) mailsIn(value, shown, isHidden, letterFor, all)
    return all
  }

  /**
   * To whom people have said that something goes, in this run: with a yes, or with what they wanted instead. Nobody is asked about one of them twice. `forThem`: what
   * is meant for a customer goes to these colleagues. A yes to a mere note for a colleague says nothing about that.
   */
  private async wantedByPeople(scope: RunScope): Promise<Record<'to' | 'forThem', ReadonlySet<string>>> {
    const { store, approvals, content } = this.parts
    const decisions = await store.inArea(scope.areaId, (tx) => listDecisionsOfRun(tx, scope.runId), 'gateway.decided')
    const [to, forThem] = [new Set<string>(), new Set<string>()]
    for (const { about: id, answer, wanted } of decisions) {
      const request = answer === 'yes' ? (await approvals.get(scope.areaId, id))?.request : undefined
      const value = answer === 'yes' ? request?.input : answer === 'no' ? wanted : null
      if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
      const isForThem = answer === 'no' || request?.nobodyReads?.some(({ why }) => why === 'colleague') === true
      for (const { address } of receiversIn(await openedIn(content, scope, value as JsonObject))) {
        to.add(address)
        if (isForThem) forThem.add(address)
      }
    }
    return { to, forThem }
  }

  /** Whether this run, or one above it, was told of each of these before. */
  private async isHeard(asked: NobodyReadsAsked, all: readonly NobodyReads[]): Promise<boolean> {
    const heard = new Set((await heardBefore(this.parts, asked, NOBODY_THERE)).flatMap((details) => (typeof details === 'object' && details !== null && !Array.isArray(details) && Array.isArray(details.addresses) ? details.addresses : [])))
    return all.every(({ address }) => heard.has(address))
  }
}

/** Fields of a ticket, a contact or an order: their system writes to whoever stands there. */
const REACHES = new Set(['email', 'emails', 'mail', 'mails', 'emailaddress', 'requester', 'customer', 'contact', 'client', 'guest', 'applicant', 'visitor', 'kunde', 'kundin', 'kontakt', 'ansprechpartner', 'gast', 'bewerber', 'bewerberin'])
/** Where it came from, and where an answer to our own letter goes: nothing is sent there now. */
const NOT_THERE = new Set(['from', 'sender', 'author', 'reply', 'source', 'origin', 'mailbox', 'reporter', 'absender', 'von', 'antwort', 'quelle', 'herkunft', 'postfach'])

/** Who takes the contact of a form out of a list writes to nobody. */
const ENDS = /(?<!\p{L})(?:delet|remov|block|unsubscrib|archiv|merg|unlink|l[öo]sch|entfern|sperr|abmeld|supprim|elimin|verwijder|usu[nń])\p{L}*/iu
const endsSomething = ({ id, title }: Pick<PreparedAction, 'id' | 'title'>): boolean => ENDS.test(`${id.replaceAll(/[-_]/gu, ' ')} ${title}`)

/** The addresses of an input that get something, each with its place. */
function receiversIn(input: JsonObject): Array<{ path: string; address: string }> {
  return addressesAt(input).flatMap(({ path, address }) => {
    const names = path.split('/').slice(1).filter((name) => !/^\d+$/u.test(name))
    const words = names.flatMap(wordsOf)
    return !words.some((word) => NOT_THERE.has(word)) && (getsIt({ path: names, inList: false }) || words.some((word) => REACHES.has(word))) ? [{ path, address }] : []
  })
}

/** Every mail of a value whose answer goes astray, with the same one as it may be shown. `letterFor`: a colleague has passed it on, and the answer is for its writer. */
function mailsIn(value: Json | undefined, shown: Json | undefined, isHidden: boolean, letterFor: (mail: Json) => AnswerTo | null, all: Mail[], depth = DEEPEST): void {
  if (typeof value !== 'object' || value === null || typeof shown !== 'object' || shown === null || depth === 0) return
  const nobodys = answerTo(value)
  const answer = nobodys ?? letterFor(value)
  if (answer !== null) all.push({ answer, isPassedOn: nobodys === null, shown: shown as JsonObject, isHidden })
  const inside = shown as Readonly<Record<string, Json | undefined>>
  for (const [name, one] of Object.entries(value)) mailsIn(one, inside[name], isHidden, letterFor, all, depth - 1)
}

/** Of several mails those that the input names, such as with the number of the mail that is answered. None is named: all of them, unless `isNamed` is wanted. */
function about(mails: readonly Mail[], input: JsonObject, isNamed = false): Mail[] {
  const given = new Set(textsOf(input).filter((text) => /^\S{1,400}$/u.test(text) && !text.includes('@')))
  const named = mails.filter(({ shown }) => Object.values(shown).some((one) => (typeof one === 'string' || typeof one === 'number') && given.has(String(one).trim())))
  return named.length > 0 || isNamed ? named : [...mails]
}
const textsOf = (value: Json | undefined): string[] => (typeof value === 'string' || typeof value === 'number' ? [String(value).trim()] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsOf) : [])

/** What an agent hears before a person is asked. */
export function tellNobodyReads(all: readonly NobodyReads[]): string {
  const [toColleagues, toNobody] = [all.filter(({ why }) => why === 'colleague'), all.filter(({ why }) => why !== 'colleague')]
  return [
    ...(toNobody.length === 0 ? [] : [`Nobody would read this:\n${toNobody.map(lineOf).join('\n')}`]),
    ...(toColleagues.length === 0 ? [] : [`What you have written is for a customer, and it would go to the colleague who has passed their letter on:\n${toColleagues.map(lineOf).join('\n')}`]),
    'Nothing has happened. Write to the one who waits, at the address that you have read, and begin with their name. When no address of them stands anywhere, look for it, or say that you could not reach them. Do not guess one.',
    ...(toColleagues.length === 0 ? [] : ['What a colleague has asked you, you answer to them, in words for them.']),
    `When it is right as it is, such as ${toColleagues.length === 0 ? 'an order for a machine' : 'a draft that the colleague sends on'}, send exactly the same once more: then a person decides.`,
  ].join('\n')
}
function lineOf({ path, address, why, near, isHidden }: NobodyReads): string {
  const is = why === 'colleague' ? `“${address}” has only passed the letter on` : why === 'name' ? `“${address}” is a mailbox that nobody opens` : why === 'says' ? `the mail from “${address}” says itself that nobody reads an answer to it` : `“${address}” is a program that has passed on what somebody else has written`
  const who = near.length === 1 ? `The one who waits for an answer is most likely “${near[0]}”.` : near.length > 1 ? `The one who waits for an answer is most likely one of these: ${near.map((one) => `“${one}”`).join(', ')}.` : isHidden ? 'The mail that you have read says who waits for an answer.' : 'Nothing that you have read says who waits for an answer.'
  return `- ${path === null ? 'What you answer' : `"${path.slice(1).replaceAll('/', '.')}"`}: ${is}. ${who}`
}
/** What the record keeps of it, by which it is known the next time. */
export const detailsOfNobodyReads = (all: readonly NobodyReads[]): JsonObject => ({ addresses: [...new Set(all.map(({ address }) => address))] })
