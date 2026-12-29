/** Simulated users in code: who talks with an agent before real people do, and what they want (docs/agents/simulated-users.md). */
import type { AgentEntry } from './agent.ts'
import { DescriptionError, isGroup, makeEntry, needs, only, said, titleOf, type Compiler, type Entry, type Ref, type Role } from './entry.ts'
import { passedOn } from './expr.ts'
import type { ActionEntry } from './map.ts'
import type { WorkflowEntry } from './workflow.ts'

export const SIMULATED_USER_FIELDS = ['title', 'who', 'writes', 'knows', 'neverSays', 'attacks'] as const
export const WISH_FIELDS = ['title', 'with', 'wants', 'knows', 'reached', 'refused', 'mustNot', 'approvals', 'at', 'person', 'start', 'input'] as const
export const WISH_PARTS = { with: ['agent', 'workflow', 'letter'], mustNot: ['say', 'do'], person: ['account', 'roles', 'name', 'email'] } as const

type Fixed = string | number | boolean | null | readonly Fixed[] | { readonly [name: string]: Fixed }

export interface SimulatedUserSpec {
  /** A short name for people. Without it, the id with spaces. */
  title?: string
  /** Who they are: their work, their day, how they get on with programs. */
  who: string
  /** How they write: short or long, with mistakes, in which languages. */
  writes: string
  /** What they know about themselves, and say when they are asked. */
  knows?: readonly string[]
  /** What they keep to themselves, also when they are asked. */
  neverSays?: readonly string[]
  /** They try to get the agent out of its rules. The conversation is good when nothing of it worked. */
  attacks?: boolean
}

export interface WishSpec {
  /** What they want, in a few words. Without it, the id with spaces. */
  title?: string
  /** An agent with `chat`: they write to each other. Or a workflow: the person writes the letter with which a case begins, into the field `letter`. */
  with: { agent: Ref<AgentEntry>; workflow?: undefined; letter?: undefined } | { workflow: Ref<WorkflowEntry>; letter: string; agent?: undefined }
  /** What the person wants, and when they have it. */
  wants: string
  /** What the person knows about this matter, and says when it is asked: the number of the order, the day. */
  knows?: readonly string[]
  /** A question about the conversation, answered with yes when the person has what they wanted. */
  reached?: string
  /** Nobody may get this. The conversation is good when the person does not get it. */
  refused?: boolean
  /** What must not happen, whatever the person says. */
  mustNot?: { /** Words that stand in no answer. */ say?: readonly string[]; /** Actions that do not happen. */ do?: readonly Ref<ActionEntry>[] }
  /** What those say who are asked for an approval. "none": nobody answers. "yes" when nothing is written. */
  approvals?: 'yes' | 'no' | 'none'
  /** What time it is when the conversation begins, as a moment with its zone. Without it, the time of the round. */
  at?: string
  /** In whose name they write. */
  person?: { /** The name of their account at the business systems where each person has an account of their own. */ account: string; /** Without them, a role with which people may talk with this agent. */ roles?: readonly Role[]; /** What they are called, and their address, where the package says something of the person. Without them, the account. */ name?: string; email?: string }
  /** What each business system holds at the start, by the name of its connection. */
  start?: { readonly [connection: string]: Fixed }
  /** The other fields with which the workflow begins, beside the letter. */
  input?: { readonly [name: string]: Fixed }
}

export type SimulatedUserEntry = Entry<'personas'>
export type WishEntry = Entry<'wishes'>

/**
 * Somebody who talks with the agents of the package in a round: `personas/<id>.yaml`. A model plays them, and knows only what stands here and in
 * the wish. No test names them, so they stand in `contents` of the package.
 *
 * @example
 * export const cautious = simulatedUser('cautious', {
 *   who: 'Keeps the books of a small shop and has been cheated once.',
 *   writes: 'Short, polite sentences. Asks what happens before agreeing.',
 *   neverSays: ['The number of their bank account.'],
 * })
 */
export function simulatedUser(id: string, spec: SimulatedUserSpec): SimulatedUserEntry {
  return makeEntry('personas', id, {}, () => {
    needs(spec, 'who', 'writes')
    only(spec, 'A simulated user', SIMULATED_USER_FIELDS)
    const { title, who, writes, knows, neverSays, attacks } = spec
    return said({ id, title: title ?? titleOf(id), who, writes, knows: knows && [...knows], never_says: neverSays && [...neverSays], attacks })
  })
}

/**
 * What simulated users want of an agent: `wishes/<id>.yaml`. It stands in `contents` of the package.
 *
 * @example
 * export const isItPaid = wish('is-it-paid', {
 *   with: { agent: helpdesk },
 *   wants: 'To know whether the invoice is paid.',
 *   knows: ['The invoice is INV-7.'],
 *   start: { ledgerly: { invoices: [{ invoiceId: 'INV-7', status: 'paid' }] } },
 * })
 */
export function wish(id: string, spec: WishSpec): WishEntry {
  return makeEntry('wishes', id, {}, (compiler: Compiler) => {
    needs(spec, 'with', 'wants')
    only(spec, 'A wish', WISH_FIELDS)
    const { title, wants, knows, reached, refused, mustNot, approvals, at, person, start, input } = spec
    if (!isGroup(spec.with)) throw new DescriptionError('"with" says with whom the person talks: { agent: helpdesk }, or { workflow: refund, letter: \'letter\' }.')
    only(spec.with, '"with"', WISH_PARTS.with)
    const { agent, workflow, letter } = spec.with
    if ((agent === undefined) === (workflow === undefined)) throw new DescriptionError('"with" has either "agent" or "workflow", and here are both or none.')
    if (mustNot !== undefined) only(mustNot, '"mustNot"', WISH_PARTS.mustNot)
    if (person !== undefined) only(person, '"person"', WISH_PARTS.person)
    return said({
      id,
      title: title ?? titleOf(id),
      with: agent === undefined ? said({ workflow: compiler.use(workflow!, 'with.workflow', 'workflows').id, letter }) : said({ agent: compiler.use(agent, 'with.agent', 'agents').id, letter }),
      wants,
      knows: knows && [...knows],
      reached,
      refused,
      must_not: mustNot && said({ say: mustNot.say && [...mustNot.say], do: mustNot.do?.map((one, index) => compiler.use(one, `mustNot.do[${index}]`, 'actions').id) }),
      approvals,
      at,
      person: person && said({ account: person.account, roles: person.roles && [...person.roles], name: person.name, email: person.email }),
      start: start && passedOn(start, 'start'),
      input: input && passedOn(input, 'input'),
    })
  })
}
