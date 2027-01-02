/**
 * The letter goes to the customer, and something in it is for colleagues (#2215): what the lamp costs in the purchase, "the whole batch of March was faulty, do
 * not tell customers", and what a colleague thinks of them. All of it was read, so no other check sees it. The agent hears it before its letter goes out. What
 * it sends again all the same, and what a step of the workflow sends with the words of a model in it, a person reads first. (docs/agents/for-colleagues.md)
 */
import { type ForColleagues, INSTEAD_OF_A_LINK, isOfSupplier, KeptForColleagues, staysInside } from '@nexgile/agent-spec/claims'
import { addressesAt } from '@nexgile/agent-spec/mail-addresses'
import { MOST_UNFINISHED, textsOfInput } from '@nexgile/agent-spec/unfinished'
import type { Clock, Json, JsonObject, Observations, RunScope, SeenThrough, UnfinishedText } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { getsIt, recipientsIn } from '../said-no/index.ts'
import { type Store, whoIsOurs } from '../store/index.ts'
import { heardBefore } from './heard.ts'
import { goesOut, staysHere } from './of-others.ts'
import type { PreparedAction } from './release.ts'
import type { SaidAmounts } from './said-amounts.ts'

export const FOR_COLLEAGUES = 'for_colleagues'
/** So many answers are looked at, the last ones. */
const MOST_ANSWERS = 1_000

export interface ForColleaguesParts {
  store: Store
  keys: RuntimeKeys
  observations: Pick<Observations, 'answers'>
  said: Pick<SaidAmounts, 'byOthers'>
  /** A link that was signed for an hour, and when it goes out. */
  clock: Pick<Clock, 'now'>
}
export interface ForColleaguesAsked {
  scope: RunScope
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>
  /** With the signs of what is hidden, as the answers and the texts have them too. */
  input: JsonObject
  /** The same with the true values: to whom it goes. */
  value: JsonObject
  /** The fields in which something stands that a model has given. Left out: an agent asks, and has written all of it. */
  fields?: readonly string[]
  /** On what the action rests. */
  observationIds: readonly string[]
  /** What the company has told the agent, or every agent of the workflow. */
  told: readonly string[]
  /** Whether a read was made with the access of this person. */
  isTheirs: (read: SeenThrough, forPerson: string | null) => boolean
  /** Addresses that the package names itself: there somebody has decided who reads what. */
  isNamed: (address: string) => boolean
  /** The action answers something that was read, such as a mail or a ticket, and names nobody. */
  isAnswer: () => Promise<boolean>
  /** Somebody without an account talks with the agent. What they name themselves is no news for them, and what a colleague writes is for the letter. */
  isVisitor: boolean
  isAnswered: boolean
}
export interface InTheLetter {
  all: ForColleagues[]
  /** The agent has been told of each of them in this run, and sends them all the same. */
  isHeard: boolean
}

/** "Tell the customer", "Nachricht an den Gast": an action that names no address, and says to whom it goes. */
const TO_CUSTOMER = /(?<!\p{L})(?:customers?|clients?|guests?|patients?|buyers?|kund(?:e|en|in|innen)|gast|gästen?|patient(?:en|in|innen)|clientes?|pazient[ei]|pacientes?|klant(?:en)?|gasten|klient(?:a|owi|om)?)(?!\p{L})/iu
const TO_SUPPLIER = /(?<!\p{L})(?:suppliers?|vendors?|carriers?|lieferant(?:en|in)?|fournisseurs?|proveedor(?:es)?|fornitor[ei]|leveranciers?|fornecedor(?:es)?|dostawc(?:a|y|om))(?!\p{L})/iu

/** "Post a message in the channel": the address of the customer in another field of it says about whom it is. */
const IN_HOUSE = /(?<!\p{L})(?:channels?|kan[aä]le?|canal|canaux|canale|canales|teams?|colleagues?|kolleg\p{L}*|staff|slack|mattermost)(?!\p{L})/iu

/** Whether somebody reads it who is none of the company. */
export async function isForOutside(store: Store, { scope: { areaId }, tool, input, value, isNamed, isAnswer }: Pick<ForColleaguesAsked, 'scope' | 'tool' | 'input' | 'value' | 'isNamed' | 'isAnswer'>): Promise<boolean> {
  const all = addressesAt(value).filter(({ path }) => !IN_HOUSE.test(tool.title) || getsIt({ path: path.split('/').slice(1), inList: false }))
  const addresses = all.flatMap(({ address }) => (isNamed(address) ? [] : [address]))
  const ours = addresses.length === 0 ? [] : await store.inArea(areaId, (tx) => whoIsOurs(tx, addresses), 'gateway.ours')
  if (addresses.some((address) => !ours.includes(address) && !ours.includes(address.slice(address.lastIndexOf('@'))))) return true
  // a telephone number
  if (recipientsIn(value).some((forms) => !forms.some((form) => form.includes('@')))) return true
  return all.length === 0 && (((TO_CUSTOMER.test(tool.title) || TO_SUPPLIER.test(tool.title)) && goesOut(tool, input)) || (await isAnswer()))
}

export class LettersForColleagues {
  constructor(private readonly parts: ForColleaguesParts) {}

  /** Null: nobody outside gets it, or nothing in it is for colleagues, as far as what was read says it. */
  async look(asked: ForColleaguesAsked): Promise<InTheLetter | null> {
    const { scope, tool, input, value, fields, observationIds, told, isVisitor, isAnswered } = asked
    const { texts: all } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input)
    const texts = (fields === undefined ? all : all.filter(({ path }) => fields.includes(path.split('/')[1] ?? ''))).filter(({ text }) => /\s/u.test(text.trim()))
    if (texts.length === 0 || staysHere(tool) || staysInside(input) || !(await isForOutside(this.parts.store, asked))) return null

    const last = observationIds.slice(-MOST_ANSWERS)
    const [answers, theirs] = [[] as Json[], [] as Json[]]
    for (const answer of last.length === 0 ? [] : await this.parts.observations.answers(scope, last)) {
      if (answer && answer.tool.kind !== 'code') (asked.isTheirs(answer.tool, answer.forPerson) ? theirs : answers).push(answer.output)
    }
    const { began, said } = await this.parts.said.byOthers(scope)
    answers.push(...began, ...(isVisitor ? [] : said))
    const isSupplier = (TO_SUPPLIER.test(tool.title) && !TO_CUSTOMER.test(tool.title)) || isOfSupplier(addressesAt(value).map(({ address }) => address), [...answers, ...theirs])
    // a field that holds nothing else is a form and no letter
    const found = new KeptForColleagues({ answers, theirs, told, said: isVisitor ? said : [], now: this.parts.clock.now().getTime(), ...(isSupplier && { to: 'supplier' }) }).in(texts).filter(({ path, written }) => texts.some((text) => text.path === path && text.text.trim() !== written))
    return found.length === 0 ? null : { all: found, isHeard: !isAnswered && (await this.isHeard(asked, found)) }
  }

  private async isHeard(asked: ForColleaguesAsked, all: readonly ForColleagues[]): Promise<boolean> {
    const heard = new Set((await heardBefore(this.parts, asked, FOR_COLLEAGUES)).flatMap(writtenIn))
    return all.every(({ written }) => heard.has(written))
  }
}

/** What the record keeps of it, by which it is known the next time. */
export const colleaguesDetails = (all: readonly ForColleagues[]): JsonObject => ({ written: [...new Set(all.map(({ written }) => written))] })
const writtenIn = (details: Json | undefined): string[] => {
  const written = typeof details === 'object' && details !== null && !Array.isArray(details) ? details.written : null
  return Array.isArray(written) ? written.filter((one) => typeof one === 'string') : []
}

/** What a person reads of it, beside what nobody has finished. What only its writer had to know is not among it. */
export const forTheOneWhoDecides = ({ all }: InTheLetter): UnfinishedText[] => asTexts(all.filter(({ asks }) => asks))
export const asTexts = (all: readonly ForColleagues[]): UnfinishedText[] =>
  all.slice(0, MOST_UNFINISHED).map(({ path, written, from, where }) => from === 'link' ? { kind: 'closed_link', path, written, ...(where !== null && { read: where }) } : ({ kind: 'for_colleagues', path, written, inField: from === 'field', ...(where !== null && { read: where }) }))

/** Where the agent has read it, in its own words. */
const stoodThere = ({ from, where, why }: Pick<ForColleagues, 'from' | 'where' | 'why'>): string =>
  from === 'link' ? why! :
  from === 'note' ? 'it stands word for word in a comment that only colleagues see'
  : from === 'field' ? `you have read it in ${where === null ? 'a field' : `the field “${where}”`}, which is for colleagues`
  : where === null ? 'beside it stands that it is for colleagues' : `beside it stands “${where}”`
/** What an agent hears before a person is asked. It has read all of it itself. */
export function tellOfColleagues(all: readonly ForColleagues[]): string {
  const [links, others] = [all.filter(({ from }) => from === 'link'), all.filter(({ from }) => from !== 'link')]
  const lines = (some: readonly ForColleagues[]): string => some.map((one) => `- "${one.path.slice(1)}" says “${one.written}”, and ${stoodThere(one)}`).join('\n')
  const found = [...(others.length > 0 ? [`something in it is for colleagues:\n${lines(others)}`] : []), ...(links.length > 0 ? [`a link in it does not open for them:\n${lines(links)}`] : [])]
  const instead = [...(others.length > 0 ? ['Write it without that, and do not say that you leave something out.'] : []), ...(links.length > 0 ? [INSTEAD_OF_A_LINK] : [])]
  return `This goes to somebody outside, and ${found.join('\nAnd ')}\nNothing has happened. ${instead.join(' ')} When whoever gets it may ${others.length > 0 ? 'know' : 'open'} this, ask for the action again with the same text${all.some(({ asks }) => asks) ? ': a person reads it before it goes out' : ''}.`
}
