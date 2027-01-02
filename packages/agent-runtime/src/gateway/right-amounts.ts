/**
 * "You get 84.03 euros back", and the customer has paid 100 (#2215). The agent has read the number, so it is no invention: it stood in `net_amount`, and beside
 * it `gross_amount: 100.00`. The same with cents that are taken for euros, and with francs that are. The agent hears it before its letter goes out and before the
 * money does. What it wants all the same, and what a step of the workflow sends with an amount of a model in it, a person reads first. (docs/agents/right-amounts.md)
 */
import { isKeptInCents } from '@nexgile/agent-spec/asked'
import { AmountsRead, hasAmounts, staysInside, type WrongAmount } from '@nexgile/agent-spec/claims'
import { taxSaid } from '@nexgile/agent-spec/names'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { MOST_UNFINISHED, textsOfInput } from '@nexgile/agent-spec/unfinished'
import type { Json, JsonObject, RunScope, SeenThrough, UnfinishedText } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import type { Store } from '../store/index.ts'
import { isForOutside } from './for-colleagues.ts'
import { heardBefore } from './heard.ts'
import { staysHere } from './of-others.ts'
import type { PreparedAction } from './release.ts'
import type { AmountGiven, SaidAmounts } from './said-amounts.ts'

export const WRONG_AMOUNT = 'wrong_amount'
/** So many answers are looked at, the last ones. */
const MOST_ANSWERS = 1_000

export interface RightAmountsParts {
  store: Store
  keys: RuntimeKeys
  said: Pick<SaidAmounts, 'each'>
}
export interface RightAmountsAsked {
  scope: RunScope
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>
  /** With the signs of what is hidden, as the answers and the texts have them too. */
  input: JsonObject
  /** The fields in which something stands that a model has given. Left out: an agent asks, and has written all of it. */
  fields?: readonly string[]
  /** The amounts of money that it moves and that a model has given. */
  money: readonly AmountGiven[]
  /** On what the action rests. */
  observationIds: readonly string[]
  /** What the company has told the agent, or every agent of the workflow. */
  told: readonly string[]
  /** Whether a read was made with the access of this person. */
  isTheirs: (read: SeenThrough, forPerson: string | null) => boolean
  /** With the true values: to whom it goes. */
  value: JsonObject
  /** Addresses that the package names itself: there somebody has decided who reads what. */
  isNamed: (address: string) => boolean
  /** The action answers something that was read, such as a mail or a ticket, and names nobody. */
  isAnswer: () => Promise<boolean>
  isAnswered: boolean
}
export interface AmountsOfAction {
  all: WrongAmount[]
  /** The agent has been told of each of them in this run, and wants them all the same. */
  isHeard: boolean
}

/** What gives somebody money or takes it from them. What it books on an account is without the tax most often. */
const PAYS = /(?<!\p{L})(?:re-?funds?|pay(?:s|ment|ments|out|outs)?|pay\s?back|credit(?:s| notes?)?|charges?|collects?|reimburs\p{L}*|compensat\p{L}*|transfers?|erstatt\p{L}*|rückerstatt\p{L}*|(?:aus|zurück|be)zahl\p{L}*|zahlung\p{L}*|gutschrift\p{L}*|abbuch\p{L}*|überweis\p{L}*|rembours\p{L}*|paie\p{L}*|avoirs?|virements?|reembols\p{L}*|pag(?:o|os|ar|amento|amenti|amentos|are)|abono|rimbors\p{L}*|bonific\p{L}*|terugbetal\p{L}*|betaling\p{L}*|creditnota|zwro(?:t|ty|tu)|płatnoś\p{L}*|przelew\p{L}*)(?!\p{L})/iu

export class RightAmounts {
  constructor(private readonly parts: RightAmountsParts) {}

  /** Null: nothing that was read says that an amount in it is another one. */
  async look(asked: RightAmountsAsked): Promise<AmountsOfAction | null> {
    const { scope, tool, input, fields, money, observationIds, told, isTheirs, isAnswered } = asked
    const { texts: all } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input)
    const texts = (fields === undefined ? all : all.filter(({ path }) => fields.includes(path.split('/')[1] ?? ''))).filter(({ text }) => /\s/u.test(text.trim()) && hasAmounts(text))
    if (texts.length === 0 && money.length === 0) return null

    const said = await this.parts.said.each(scope, observationIds.slice(-MOST_ANSWERS))
    const [answers, theirs, began, ours, written] = [[] as Json[], [] as Json[], [] as Json[], [...told], [] as string[]]
    for (const { by, texts: words, value, read, isOutside } of said) {
      if (by === 'system' || by === 'rule') {
        if (value === undefined) ours.push(...words)
        else if (read && isTheirs(read.tool, read.forPerson)) theirs.push(value)
        else answers.push(value)
      } else if (by === 'others' && value !== undefined) began.push(value)
      else if (by === 'answer' && !isOutside) ours.push(...words)
      else if (by !== 'agent') written.push(...words)
    }
    const amounts = new AmountsRead({ answers, theirs, began, told: ours, said: written })
    if (amounts.isEmpty) return null
    const inTexts = amounts.in(texts)
    // colleagues speak of amounts without the tax among themselves
    const isFine = inTexts.some(({ is }) => is === 'without_tax') && (staysHere(tool) || staysInside(input) || !(await isForOutside(this.parts.store, asked)))
    const found = [...inTexts.filter(({ is }) => !isFine || is !== 'without_tax'), ...ofMoney(tool, money, amounts)].slice(0, MOST_UNFINISHED)
    return found.length === 0 ? null : { all: found, isHeard: !isAnswered && (await this.isHeard(asked, found)) }
  }

  private async isHeard(asked: RightAmountsAsked, all: readonly WrongAmount[]): Promise<boolean> {
    const heard = new Set((await heardBefore(this.parts, asked, WRONG_AMOUNT)).flatMap(writtenIn))
    return all.every((one) => heard.has(keyOf(one)))
  }
}

/** What the money of an action is by the field in which it was read. Two amounts of one action, such as one without the tax and the tax, have been taken apart by whoever wrote them. */
function ofMoney(tool: RightAmountsAsked['tool'], money: readonly AmountGiven[], amounts: AmountsRead): WrongAmount[] {
  const isPayment = PAYS.test(`${tool.id.replaceAll(/[-_]/gu, ' ')} ${tool.title}`)
  return money.flatMap(({ field, value, currency }): WrongAmount[] => {
    const words = wordsOf(tool.input, field)
    const found = amounts.ofAction({ value, currency, saysTax: !isPayment || money.length > 1 || words.some((one) => taxSaid(one) === 'excluded' || /(?<!\p{L})net(?:to)?(?!\p{L})/iu.test(one)) })
    // the system behind it counts them itself
    if (!found || (found.is === 'in_cents' && words.some((one) => isKeptInCents(one, { type: 'integer', description: one })))) return []
    return [{ path: `/${field.replaceAll('.', '/')}`, ...found }]
  })
}
/** The name, the title and the description of a field of the input. */
function wordsOf(schema: DataSchema, field: string): string[] {
  if (schema.type !== 'object' || !Object.hasOwn(schema.properties, field)) return [field]
  const { title = '', description = '' } = schema.properties[field]!
  return [field, title, description].filter((one) => one !== '')
}

const keyOf = ({ written, is }: Pick<WrongAmount, 'written' | 'is'>): string => `${is} ${written}`
/** What the record keeps of it, by which it is known the next time. */
export const amountsDetails = ({ all }: AmountsOfAction): JsonObject => ({ amounts: [...new Set(all.map(keyOf))] })
const writtenIn = (details: Json | undefined): string[] => {
  const amounts = typeof details === 'object' && details !== null && !Array.isArray(details) ? details.amounts : null
  return Array.isArray(amounts) ? amounts.filter((one) => typeof one === 'string') : []
}

export const amountsAsTexts = (all: readonly WrongAmount[]): UnfinishedText[] =>
  all.map(({ path, written, is, field, right }) => ({ kind: 'wrong_amount', path, written, is: right, amountIs: is, ...(field !== null && { read: field }) }))
