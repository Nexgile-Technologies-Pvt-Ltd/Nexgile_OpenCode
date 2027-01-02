/**
 * The form on the website sends what Anna has typed from `noreply@shop.test`, and the answer goes there (#2215, docs/agents/nobody-reads-it.md). Nobody opens that
 * mailbox, nothing comes back, and the work looks done while Anna waits. An agent hears it first, with the address of whoever has written. What it sends there all
 * the same, and what a step of a workflow sends, a person decides.
 */
import { addressesAt, addressesInText, textsAt } from '@nexgile/agent-spec/mail-addresses'
import { type AnswerTo, answerTo, saysNoReply, takesNoMail } from '@nexgile/agent-spec/no-reply'
import { signsIn } from '../content-checks/signs.ts'
import { type Approvals, type ContentChecks, type Json, type JsonObject, KINDS_FOR_WORK, type NobodyReads, type Refusal, type RunScope, type SeenThrough } from '../contracts/index.ts'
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

    const mails = await this.mails(asked)
    const of = (address: string): Mail[] => about(mails.filter(({ answer }) => answer.from === address), input.shown)
    // who answers a ticket names its number, and the system writes to the customer of it
    const there = receivers.length > 0 ? receivers : about(mails, input.shown, true).map(({ answer }) => ({ path: null, address: answer.from })).filter(({ address }) => !isNamed(address))
    const found = [...new Map(there.map((one) => [`${one.path} ${one.address}`, one])).values()].filter(({ address }) => takesNoMail(address) || of(address).length > 0)
    if (found.length === 0) return null
    const wanted = isAnswered ? new Set<string>() : await this.wantedByPeople(asked.scope)
    const left = found.filter(({ address }) => !wanted.has(address)).slice(0, MOST_SHOWN)
    if (left.length === 0) return null

    const signs = await this.signs(asked.scope, [input.shown, ...left.flatMap(({ address }) => of(address).map(({ shown }) => shown))])
    const all = left.map(({ path, address }): NobodyReads => {
      const its = of(address)
      const open = its.filter(({ isHidden }) => !isHidden)
      const near = [...new Set(open.flatMap(({ answer }) => answer.behind))].slice(0, MOST_NEAR)
      const written = open.map(({ shown }) => textsAt(shown).map(({ text }) => saysNoReply(text)).find((one) => one !== null)).find((one) => one !== undefined) ?? null
      const why = takesNoMail(address) ? 'name' : its.some(({ answer }) => answer.says !== null) ? 'says' : 'form'
      return { path, address: signs.get(address) ?? address, why, written: why === 'says' ? written : null, near: near.map((one) => signs.get(one) ?? one), isHidden: open.length < its.length && near.length === 0 }
    })
    return {
      all, meant: left.map(({ address }) => ({ address, near: [...new Set(of(address).flatMap(({ answer }) => answer.behind))] })),
      isHeard: !isAnswered && (await this.isHeard(asked, all)),
    }
  }

  private async mails({ scope, observationIds, isTheirs }: NobodyReadsAsked): Promise<Mail[]> {
    const all: Mail[] = []
    for (const { by, value, read } of await this.parts.said.each(scope, observationIds)) {
      if (value === undefined || (by !== 'system' && by !== 'others') || (read && read.tool.kind === 'action')) continue
      mailsIn(await this.opened(scope, value), value, read ? isTheirs(read.tool, read.forPerson) : false, all)
    }
    return all
  }

  /** With the true values. What cannot be opened any more stays as it is, and no address is found there. */
  private async opened<T extends Json>({ areaId, caseId }: RunScope, value: T): Promise<T> {
    return textsAt(value).some(({ text }) => signsIn(text).length > 0) ? ((await this.parts.content.reveal({ areaId, caseId, value: value as Json, kinds: KINDS_FOR_WORK })).value as T) : value
  }

  /** The sign of each address that these values hide. */
  private async signs(scope: RunScope, values: readonly JsonObject[]): Promise<ReadonlyMap<string, string>> {
    const signs = [...new Set(textsAt(values).flatMap(({ text }) => signsIn(text).map(({ sign }) => sign)))]
    const opened = signs.length === 0 ? [] : await this.opened(scope, signs)
    return new Map(signs.flatMap((sign, at) => addressesInText(String(opened[at])).map((address) => [address, sign] as const)))
  }

  /** To whom people have said that something goes, in this run: with a yes, or with what they wanted instead. Nobody is asked about one of them twice. */
  private async wantedByPeople(scope: RunScope): Promise<ReadonlySet<string>> {
    const { store, approvals } = this.parts
    const decisions = await store.inArea(scope.areaId, (tx) => listDecisionsOfRun(tx, scope.runId), 'gateway.decided')
    const all = new Set<string>()
    for (const { about: id, answer, wanted } of decisions) {
      const value = answer === 'yes' ? (await approvals.get(scope.areaId, id))?.request.input : answer === 'no' ? wanted : null
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) for (const { address } of receiversIn(await this.opened(scope, value as JsonObject))) all.add(address)
    }
    return all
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

/** Every mail of a value whose answer goes astray, with the same one as it may be shown. */
function mailsIn(value: Json | undefined, shown: Json | undefined, isHidden: boolean, all: Mail[], depth = DEEPEST): void {
  if (typeof value !== 'object' || value === null || typeof shown !== 'object' || shown === null || depth === 0) return
  const answer = answerTo(value)
  if (answer !== null) all.push({ answer, shown: shown as JsonObject, isHidden })
  const inside = shown as Readonly<Record<string, Json | undefined>>
  for (const [name, one] of Object.entries(value)) mailsIn(one, inside[name], isHidden, all, depth - 1)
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
  const lines = all.map(({ path, address, why, near, isHidden }) => {
    const is = why === 'name' ? `“${address}” is a mailbox that nobody opens` : why === 'says' ? `the mail from “${address}” says itself that nobody reads an answer to it` : `“${address}” is a program that has passed on what somebody else has written`
    const who = near.length === 1 ? `The one who waits for an answer is most likely “${near[0]}”.` : near.length > 1 ? `The one who waits for an answer is most likely one of these: ${near.map((one) => `“${one}”`).join(', ')}.` : isHidden ? 'The mail that you have read says who waits for an answer.' : 'Nothing that you have read says who waits for an answer.'
    return `- ${path === null ? 'What you answer' : `"${path.slice(1).replaceAll('/', '.')}"`}: ${is}. ${who}`
  })
  return [
    `Nobody would read this:\n${lines.join('\n')}`,
    'Nothing has happened. Write to the one who waits, at the address that you have read, and begin with their name. When no address of them stands anywhere, look for it, or say that you could not reach them. Do not guess one.',
    'When it is right as it is, such as an order for a machine, send exactly the same once more: then a person decides.',
  ].join('\n')
}
/** What the record keeps of it, by which it is known the next time. */
export const detailsOfNobodyReads = (all: readonly NobodyReads[]): JsonObject => ({ addresses: [...new Set(all.map(({ address }) => address))] })
