/**
 * In which language a letter goes out (docs/agents/their-language.md). The customer wrote in Polish, the agent has read a guide in German, and answers in
 * German: the text is friendly, complete and true, and the customer cannot read it. What they wrote themselves stands in the answers of systems and in the
 * input of the run, so a program can compare, without a model. The agent hears it first. What it stays with, a person decides.
 */
import { addressesAt, partyOf, textsAt } from '@nexgile/agent-spec/mail-addresses'
import { asWritten, typedIn } from '@nexgile/agent-spec/no-reply'
import type { AgentLanguages } from '@nexgile/agent-spec/schema'
import { textsOfInput } from '@nexgile/agent-spec/unfinished'
import { asksForLanguage, customersIn, instructionsName, isSameLanguage, languagesFor, languagesOf, nameOfLanguage, otherLanguageOf, theirsIn, wayTo, writtenIn } from '@nexgile/agent-spec/written-in'
import type { Approvals, JsonObject, RunScope, UnfinishedText } from '../contracts/index.ts'
import { colleaguesIn } from '../people/ours.ts'
import { listDecisionsOfRun, type Store, whoIsOurs } from '../store/index.ts'
import type { PreparedAction } from './release.ts'
import type { SaidAmounts } from './said-amounts.ts'

export interface TheirLanguageParts {
  store: Store
  said: Pick<SaidAmounts, 'values'>
  approvals: Pick<Approvals, 'get'>
}

export interface LetterOut {
  scope: RunScope
  /** On what the action rests. */
  observationIds: readonly string[]
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>
  /** With the true values, and with the signs for hidden ones: a person reads only these. */
  input: { value: JsonObject; shown: JsonObject }
  /** Addresses that the company has written into its package: nobody there is a customer. */
  isNamed(address: string): boolean
  /** The action answers something that was read, such as a mail or a ticket, and names nobody. */
  isAnswer(): Promise<boolean>
  /** Somebody without an account talks with the agent, so their own words say how they write. */
  isVisitor: boolean
  /** Those in which the agent writes. Undefined: in every one. */
  languages: AgentLanguages | undefined
  /** What the package says to the agent. Without `languages`, one that is named there is right. */
  instructions: string
  /** With it, a person was asked about this very letter. Their answer is no word about another one. */
  approvalId: string | undefined
}

/** A number of a mail, a ticket or a conversation. "open" and "high" are none. */
const isNumber = (text: string): boolean => text.length <= 200 && !/\s/u.test(text) && (/\d/u.test(text) || text.length >= 12)

export class TheirLanguage {
  constructor(private readonly parts: TheirLanguageParts) {}

  /** Each text of the action that is in another language than the one of whoever gets it. Empty: none is, or nobody can tell. */
  async look({ scope, observationIds, tool, input, isNamed, isAnswer, isVisitor, languages, instructions, approvalId }: LetterOut): Promise<UnfinishedText[]> {
    const { texts } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input.value)
    // a text with too few words, or in a language that nobody here knows, says nothing, and nothing is looked up for it
    const long = texts.filter(({ text }) => otherLanguageOf(text, NO_LANGUAGE) !== null)
    if (long.length === 0) return []
    const ways = [...new Set([...addressesAt(input.value).map(({ address }) => address), ...textsAt(input.value).flatMap(({ text }) => wayTo(text) ?? [])])]
    const addresses = ways.filter((way) => way.includes('@') && !isNamed(way))
    if (ways.length === 0 && !(await isAnswer())) return []

    // whoever has filled in a form has written it, and its fields have their names from us. So has whoever has written what a colleague has passed on
    const read = await this.parts.said.values(scope, observationIds)
    const isColleague = await colleaguesIn(this.parts.store, scope.areaId, read.map(({ value }) => value))
    const values = read.map(({ by, value }) => ({ by, value: asWritten(value, { ofText: typedIn, isOurs: isColleague }) }))
    const own = new Set((await this.parts.store.inArea(scope.areaId, (tx) => whoIsOurs(tx, addresses), 'gateway.ours')).map(partyOf))
    const isOurs = (way: string): boolean => own.has(partyOf(way)) || isNamed(way)
    const who = ways.length === 0 ? null : new Set(ways.filter((way) => !way.includes('@') || !isOurs(way)))
    // a letter to a colleague is in the language of the company
    if (who?.size === 0) return []
    const numbers = textsAt(input.value).flatMap(({ text }) => (isNumber(text) ? [text] : []))
    const customers = new Set(values.flatMap(({ value }) => customersIn(value)))
    const theirs = values.flatMap(({ by, value }) =>
      by !== 'person' ? [theirsIn(value, { who, numbers, customers, isOurs })]
      : isVisitor && typeof value === 'string' ? [{ texts: [value], named: [] }] : [])
    const wanted = languagesFor(languagesOf({ texts: theirs.flatMap((one) => one.texts), named: theirs.flatMap((one) => one.named) }), languages)
    if (wanted.length === 0) return []
    const shown = new Map(textsAt(input.shown).map(({ path, text }) => [path, text]))
    const found = long.flatMap(({ path, text }) => {
      const language = otherLanguageOf(text, wanted)
      return language === null || (languages === undefined && instructionsName(instructions, language)) ? [] : [{ kind: 'language' as const, path, written: beginningOf(shown.get(path) ?? ''), language, theirs: wanted }]
    })
    if (found.length === 0) return []
    const reader = new Set(textsAt(input.value).flatMap(({ path, text }) => ((ways.length === 0 ? isNumber(text) : wayTo(text) !== null || text.includes('@')) ? (shown.get(path) ?? []) : [])))
    const decided = await this.decidedFor(scope, reader, approvalId)
    return found.filter(({ language }) => !decided(language))
  }

  /**
   * The languages in which people have said in this run that the same reader gets a letter: with "no, write it in English", with their own text in place of
   * the one of the agent, or with a yes to one in this language. Nobody is asked about that a second time.
   */
  private async decidedFor({ areaId, runId }: RunScope, reader: ReadonlySet<string>, approvalId: string | undefined): Promise<(language: string) => boolean> {
    const decisions = (await this.parts.store.inArea(areaId, (tx) => listDecisionsOfRun(tx, runId), 'gateway.decided')).filter(({ about }) => about !== approvalId)
    const [asked, written] = [[] as string[], [] as string[]]
    for (const { about, answer, reason, wanted } of decisions) {
      const request = answer === 'yes' || answer === 'no' ? (await this.parts.approvals.get(areaId, about))?.request : undefined
      if (!request || !textsAt(request.input).some(({ text }) => reader.has(text))) continue
      if (answer === 'no' && reason !== null) asked.push(reason)
      for (const { text } of textsAt(answer === 'yes' ? request.input : wanted)) written.push(...[writtenIn(text)].filter((one) => one !== null))
    }
    return (language) => asksForLanguage(asked, language) || written.some((one) => isSameLanguage(one, language))
  }
}

/** No text is in it, so what comes back is the language of the text. */
const NO_LANGUAGE = ['-']
const MOST_SIGNS = 120
const beginningOf = (text: string): string => {
  const line = text.replace(/\s+/gu, ' ').trim()
  return line.length <= MOST_SIGNS ? line : `${line.slice(0, MOST_SIGNS - 1).replace(/[\uD800-\uDBFF]$/u, '')}…`
}

const named = (languages: readonly string[]): string => languages.map((one) => nameOfLanguage(one)).join(' or ')
/** What an agent reads in place of its action. */
export function languageRefused(found: readonly UnfinishedText[]): string {
  const lines = found.map(({ path, language, theirs = [] }) => `- "${path.slice(1)}" is in ${named([language ?? ''])}. Write it in ${named(theirs)}.`)
  return `Whoever gets this writes in another language than the one of your text, and may not be able to read it:\n${lines.join('\n')}\nThen ask for the action again with the whole text in that language: every sentence, every number and every name as they are. When it has to be in the language of your text, because a person or your instructions say so, ask for it again as it is: then a person decides.`
}
