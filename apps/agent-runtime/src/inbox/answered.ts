import { APPS } from '@nexgile/agent-connectors/all'
import type { AnsweredMeanwhile } from '@nexgile/agent-runtime/contracts'
import type { Action, AgentPackage } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { Time } from '../http/fields.ts'

/** What somebody of the company has written to the customer, by hand or with another program, after the work of this run began. */
export const Answered = z.object({
  /** As the system calls them. Null: it does not say who, or it stands in the mailbox of a person. */
  by: z.string().nullable(),
  at: Time,
  /** How it begins. Empty: it stands in the mailbox of a person, so only they read it. */
  text: z.string(),
})

export const answeredView = (answered: readonly AnsweredMeanwhile[] = []): z.input<typeof Answered>[] => answered.map(({ by, at, text }) => ({ by, at: new Date(at), text }))

/** Whether this action answers a customer, and its system can say who else has: then `approvals.now` says it. */
export function answersCustomer(pack: AgentPackage, { connection, call }: Action): boolean {
  const way = pack.connections?.connections[connection]
  const name = 'action' in call ? call.action : undefined
  if (way?.kind !== 'app' || way.app === undefined || name === undefined || !Object.hasOwn(APPS, way.app)) return false
  const { actions } = APPS[way.app]!
  return Object.hasOwn(actions, name) && actions[name]!.answered !== undefined
}
