/**
 * The rules for messages in the chat that needs no workspace (CTL-13, `../ai-settings/cowork.ts`): what a person writes, with the documents in it, is looked at by
 * every kind of rule before it goes to a model, and what stands in the history by a program once more. The browser keeps the chat, so the answer says what it is
 * to keep in the place of what was typed, and nothing of the chat is kept here.
 */
import { createHmac, randomBytes } from 'node:crypto'
import { type CheckedText, signsIn, SignsOfChat } from '@nexgile/agent-runtime/content-checks/messages'
import type { CoworkRulesKnown, CoworkRulesLine } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import type { ChatQuestion } from '../ai-settings/cowork-models.ts'
import { MessageChecks, type MessageServiceCall } from './check.ts'
import { type FoundThere, hitIdOf, writeDown } from './hits.ts'
import { memberNamed } from './store.ts'
import { messageRulesOn } from './switch.ts'
import { isUnseen, OUTCOMES, rulesOfWork } from './there.ts'

/** Without `question`: it does not go on, and the line says why. */
export type LookedAtChat = { question: ChatQuestion; line?: CoworkRulesLine; hasSigns: boolean; /** The values of this message again in the place of their signs, for what does not go to a model. */ putBack?: (text: string) => Promise<string> } | { question?: undefined; line: CoworkRulesLine }

/** For the model, where a sign stands in what it gets. */
export const ABOUT_SIGNS = 'This organisation keeps some values from models. Where one was, a sign stands: a word for what it is, a number and five letters, in square brackets. The same sign is the same value everywhere in this chat. Take it for the value, repeat it exactly as it is where you need it, and never guess what it stands for or ask for it.'

const NAME_PREFIX = 'nexgile quick chat rules 1\n'

type Found = CheckedText['found'][number]
const namesOf = (found: readonly Found[]): string[] => [...new Set(found.map(({ name }) => name))]

export async function lookAtChat(
  deps: Pick<AppDeps, 'db' | 'keys' | 'usage' | 'logger' | 'config' | 'now'>, { orgId, userId }: { orgId: string; userId: string }, question: ChatQuestion, known: CoworkRulesKnown | undefined, signal: AbortSignal, call: MessageServiceCall = {},
): Promise<LookedAtChat> {
  const there = messageRulesOn(orgId) && await deps.db.withOrg(orgId, async (tx) => {
    const rules = await rulesOfWork(tx, { userId })
    return rules && { rules, person: await memberNamed(tx, userId) }
  }, { userId, name: 'message_rules.quick_chat' })
  if (!there) return { question, hasSigns: false }
  const { rules, person } = there
  const { contact } = rules.forAll
  const [checks, key] = [new MessageChecks(deps, call), known?.key ?? randomBytes(32).toString('base64url')]
  const history = question.turns.flatMap((turn) => [turn.question, turn.answer])
  const signs = new SignsOfChat(key, history)
  // Digests that nobody but this installation can make, and that count in this chat, in this organisation and for this person alone. `asked`: the person may say
  // that this value goes on. `through`: they said so, and it stands in the record
  const nameOf = (what: 'question' | 'asked' | 'through' | 'history', ...of: readonly string[]): string =>
    createHmac('sha256', deps.config.notifications.unsubscribeKey).update(NAME_PREFIX + JSON.stringify([what, orgId, userId, key, ...of]), 'utf8').digest('base64url').slice(0, 22)
  // The same question has the same id again, so that an answer is one to these words, and the lines of the record are those of the first look
  const of = hitIdOf(nameOf('question', ...history, question.message))
  const said = known?.said?.of === of ? known.said : null
  const [through, now] = [new Set(known?.through), new Set(said?.goesOn ? said.asked : [])]
  const look = { orgId, person, signal, signs, place: 'quick_chat' as const, isLetThrough: (value: string) => through.has(nameOf('through', value)) || now.has(nameOf('asked', value)) }
  const by = (names: readonly string[]) => ({ rules: [...names], ...(contact && { contact }) })
  const refuses = (names: readonly string[], isUnchecked = false): LookedAtChat => ({ line: { ruled: 'refused', ...by(names), ...(isUnchecked && { isUnchecked: true }) } })

  const checked = await checks.check(question.message, rules, look)
  if (isUnseen(checked, rules)) return refuses([], true)
  // what somebody let through before in this chat goes on without a word
  const passed = checked.passed.filter(({ keys }) => keys.some((value) => !through.has(nameOf('through', value))))
  const line = ({ keys: _, ...one }: Found): FoundThere => ({ ...one, id: hitIdOf(orgId, userId, of, one.rule, one.kind, one.did) })
  const found = [...checked.found.map(line), ...passed.map((one): FoundThere => ({ ...line(one), outcome: 'let_through' }))]

  const turns: Array<ChatQuestion['turns'][number]> = []
  for (const { question: asked, answer, ...turn } of question.turns) {
    const [one, two] = [await checks.check(asked, rules, { ...look, isByProgram: true }), await checks.check(answer, rules, { ...look, isByProgram: true })]
    if (isUnseen(one, rules) || isUnseen(two, rules)) return refuses([], true)
    // it comes with each message, and stands in the record once
    for (const { keys, ...rest } of [...one.found, ...two.found]) found.push({ ...rest, id: hitIdOf(orgId, userId, 'history', rest.rule, ...keys.map((value) => nameOf('history', value))) })
    turns.push({ ...turn, question: one.text, answer: two.text })
  }

  const refusing = checked.found.filter(({ did }) => did === 'refuse')
  const asking = checked.found.filter(({ did }) => did === 'ask')
  const isAsked = refusing.length === 0 && asking.length > 0 && said?.goesOn !== false
  if (found.length > 0) await writeDown(deps, orgId, found, { place: 'quick_chat', userId })
  if (refusing.length > 0) return refuses(namesOf(refusing), refusing.every(({ unchecked }) => unchecked))
  if (isAsked) return { line: { ruled: 'asks', ...by(namesOf(asking)), of, asked: checked.asked.map((value) => nameOf('asked', value)), key } }
  const next = { turns, message: checked.text }
  const hasSigns = [next.message, ...turns.flatMap((turn) => [turn.question, turn.answer])].some((text) => signsIn(text).length > 0)
  const putBack = (text: string) => signs.putBack(text, () => true)
  const hidden = checked.found.filter(({ did }) => OUTCOMES[did] !== 'noted')
  if (hidden.length === 0 && passed.length === 0) return { question: next, hasSigns, putBack }
  const did = hidden.length > 0 ? 'hid' : 'let_through'
  return { question: next, hasSigns, putBack, line: { ruled: 'kept', did, ...by(namesOf(hidden.length > 0 ? hidden : passed)), message: checked.text, key, through: passed.flatMap(({ keys }) => keys.map((value) => nameOf('through', value))) } }
}
