/**
 * Who wrote a message, from the connection it came over: the cloud runner checks every connection's
 * token, so the name is the platform's and never one that a client gives itself. Undefined on the
 * desktop, where one person uses the app, and for the platform's own calls.
 */

import type { MessageAuthor } from '@nexgile/core'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import type { Principal } from '../transport/types'

/** The role each person had at their latest call. In memory only: after a restart it is known again with their next one. */
const roles = new Map<string, Principal['role']>()

export function authorOf(principal: Principal | undefined): MessageAuthor | undefined {
  if (principal?.kind !== 'person') return undefined
  roles.set(principal.sub, principal.role)
  return { id: principal.sub, name: principal.name.trim() || principal.sub }
}

/** The options of a message as a client sent them, with its real author in place of any it names. */
export function withAuthor(options: SendMessageOptions | undefined, principal: Principal | undefined): SendMessageOptions | undefined {
  const author = authorOf(principal)
  if (!author && !options?.author) return options
  const { author: _claimed, ...rest } = options ?? {}
  return author ? { ...rest, author } : rest
}

/** Whether a person is the owner of this workspace, by their latest call. False for somebody who made none. */
export function isWorkspaceOwner(personId: string): boolean {
  return roles.get(personId) === 'owner'
}
