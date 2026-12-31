/** `chat.public` of an agent: what people without an account may have of it, and what they read (docs/agents/public-agents.md). */
import type { PublicLanguage } from '@nexgile/agent-spec/public-agents'
import { type Compiler, DescriptionError, type Entry, isEntry, isGroup, only, type Ref, said } from './entry.ts'
import type { ReadEntry, RuleEntry } from './map.ts'
import type { WorkflowEntry } from './workflow.ts'

type InEachLanguage<Words> = Partial<Record<PublicLanguage, Words>>
type PublicTool = Ref<ReadEntry> | Ref<RuleEntry>

export interface PublicProofSpec {
  /** The field of the result with the address of the person: `'email'` or `'customer.email'`. A code goes to this address. */
  email?: string
  /** The field of the result with a number that only this person and the system know. The person types it in. */
  number?: string
  /** Only with `number`: what stands above the field in the window, such as `{ en: 'Your customer number' }`. */
  asks?: InEachLanguage<string>
}
export interface PublicWordsSpec {
  /** What stands on top of the window. */
  name: string
  /** The first words of the window. */
  greeting: string
  /** What becomes of the data, before the first word is written. */
  data: string
  /** Up to four questions with which somebody can begin. */
  questions?: readonly string[]
  /** What the window says when the budget of the day is used up. */
  closed?: string
  /** How people reach the company when the agent does not answer. */
  otherWay?: string
}
export interface PublicSpec {
  /** Every tool of the agent, each with the word that everybody may have it: `[searchHelp, { use: getOrder, proof: { email: 'email' } }]`. */
  tools: readonly (PublicTool | { use: PublicTool; proof?: PublicProofSpec })[]
  /** What a visitor reads, in each language. */
  texts: InEachLanguage<PublicWordsSpec>
  /** The colour of the top of the window, and what stands on the button that opens it: a sign or a word. */
  look?: { color?: string; sign?: string }
  /** The page of the company about data. */
  privacy?: string
  /** How somebody reaches a person: one case of this workflow begins with their message and their way to answer. */
  handOver?: { workflow: Ref<WorkflowEntry>; contact: string; message: string; talk?: string }
}

type Named = (refs: readonly Ref<Entry>[], list: string, ...parts: ('reads' | 'rules')[]) => string[]

export function publicOf(spec: PublicSpec, compiler: Compiler, named: Named) {
  if (!isGroup(spec)) throw new DescriptionError(`"chat.public" says what people without an account may have: { tools: [searchHelp, { use: getOrder, proof: { email: 'email' } }], texts: { en: { name: 'Help', greeting: 'Hello.', data: 'We keep it for 30 days.' } } }.`)
  only(spec, '"chat.public"', ['tools', 'texts', 'look', 'privacy', 'handOver'])
  if (!Array.isArray(spec.tools)) throw new DescriptionError(`"chat.public.tools" is a list of the tools of the agent: [searchHelp, { use: getOrder, proof: { email: 'email' } }].`)
  if (!isGroup(spec.texts)) throw new DescriptionError(`"chat.public.texts" has the words of each language: { en: { name: 'Help', greeting: 'Hello.', data: 'We keep it for 30 days.' } }.`)
  const tools = spec.tools.map((one: PublicSpec['tools'][number], index: number) => {
    const isPlain = isEntry(one) || typeof one === 'function'
    if (!isPlain && !isGroup(one)) throw new DescriptionError(`"chat.public.tools[${index}]" is a tool, or { use: getOrder, proof: { email: 'email' } }.`)
    if (!isPlain) only(one, `"chat.public.tools[${index}]"`, ['use', 'proof'])
    const { use, proof } = isPlain ? { use: one as PublicTool, proof: undefined } : (one as { use: PublicTool; proof?: PublicProofSpec })
    if (proof !== undefined && !isGroup(proof)) throw new DescriptionError(`"chat.public.tools[${index}].proof" says how somebody proves who they are: { email: 'email' }, or { number: 'customerNumber', asks: { en: 'Your customer number' } }.`)
    if (proof) only(proof, `"chat.public.tools[${index}].proof"`, ['email', 'number', 'asks'])
    return said({ use: named([use as Ref<Entry>], `chat.public.tools[${index}]`, 'reads', 'rules')[0]!, proof: proof && said({ email: proof.email, number: proof.number, asks: proof.asks && { ...proof.asks } }) })
  })
  const texts = Object.fromEntries(Object.entries(spec.texts).map(([language, words]) => {
    if (!isGroup(words)) throw new DescriptionError(`"chat.public.texts.${language}" has the words of one language: { name: 'Help', greeting: 'Hello.', data: 'We keep it for 30 days.' }.`)
    only(words, `"chat.public.texts.${language}"`, ['name', 'greeting', 'data', 'questions', 'closed', 'otherWay'])
    const { name, greeting, data, questions, closed, otherWay } = words as unknown as PublicWordsSpec
    return [language, said({ name, greeting, data, questions, closed, other_way: otherWay })]
  }))
  if (spec.look !== undefined) {
    if (!isGroup(spec.look)) throw new DescriptionError(`"chat.public.look" says how the window looks: { color: '#0f3a66', sign: '?' }.`)
    only(spec.look, '"chat.public.look"', ['color', 'sign'])
  }
  const over = spec.handOver
  if (over !== undefined) {
    if (!isGroup(over)) throw new DescriptionError(`"chat.public.handOver" names a workflow and the fields of its input: { workflow: service, contact: 'contact', message: 'message' }.`)
    only(over, '"chat.public.handOver"', ['workflow', 'contact', 'message', 'talk'])
  }
  return said({
    tools, texts, look: spec.look && said({ color: spec.look.color, sign: spec.look.sign }), privacy: spec.privacy,
    hand_over: over && said({ workflow: compiler.use(over.workflow, 'chat.public.handOver.workflow', 'workflows').id, contact: over.contact, message: over.message, talk: over.talk }),
  })
}
