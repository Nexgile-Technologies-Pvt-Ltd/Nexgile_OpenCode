/**
 * AGT-4.3: **Add to chat** puts items in the agent drawer's question box as chips (the project's chat store, which the
 * drawer and the Agent page share) and opens the drawer with the focus in its question box: the passage selected in a
 * document (the editor's selection menu, `agent.add-to-chat`), the work items selected in the list (its selection bar),
 * and a feedback item (its row in the inbox). What the box cannot take (more than 30 items, passages over 64 KB in all,
 * one already there) it says in a sentence under the question. Shown while the references' kill switch is on.
 */
import { flagsStore } from '../../../shell/flags'
import { platform } from '../../../shell/platform'
import { openForQuestion } from '../setup-wanted'
import type { DraftReference } from './references'
import { chatStoreFor, type ChatClient } from './store'

export interface AddToChatScope {
  orgId: string
  projectId: string
}

/** Add to chat is offered in this organisation (`specs.agent_chat_references` is not off). */
export function addToChatShown(orgId: string): boolean {
  return flagsStore.isOn(orgId, 'specs.agent_chat_references')
}

/** Puts `refs` in the question box and opens the drawer; answers how many were added. */
export function addToChat(scope: AddToChatScope, refs: readonly DraftReference[], opts: { from?: Element | null; client?: ChatClient } = {}): number {
  const store = chatStoreFor(opts.client ?? platform, { orgId: scope.orgId, projectId: scope.projectId })
  const added = store.addReferences(refs)
  openForQuestion(opts.from !== undefined ? { from: opts.from } : {})
  return added
}
