/**
 * QAL-1: **Ask again** under an answer that failed, or that wrote nothing: the same question once more, with what it carried (its skill,
 * its items, and the task that a button asked it for), sent with the one press. Whoever began another question meanwhile gets both in
 * the box, and sends them.
 */
import type { AgentChatMessage } from '@nexgile/platform-client'
import { draftToAskAgain } from './model'
import { refOfSent } from './references'
import { skillOfSent, type ChatSkill } from './skill-menu'
import type { ChatStore, SendOptions } from './store'

interface AskAgainWith {
  /** The skills of the menu; null: no skill can be chosen here. */
  skills: readonly ChatSkill[] | null
  hasReferences: boolean
  options?: SendOptions | undefined
}

type BoxStore = Pick<ChatStore, 'snapshot' | 'setDraft' | 'setTask' | 'chooseSkill' | 'addReferences' | 'send'>

/** Whether it was sent, once that is known; false at once when it waits in the box with the person's own words. */
export function askAgain(store: BoxStore, asked: AgentChatMessage, { skills, hasReferences, options }: AskAgainWith): Promise<boolean> {
  const { draft } = store.snapshot()
  const hasOwnWords = draft.trim() !== '' && draft !== asked.text
  store.setDraft(draftToAskAgain(asked.text, draft))
  store.setTask(asked.task ? { task: asked.task, request: asked.text } : null)
  if (skills) store.chooseSkill(skillOfSent(asked.skills?.[0], skills))
  if (hasReferences) store.addReferences((asked.references ?? []).map(refOfSent))
  return hasOwnWords ? Promise.resolve(false) : store.send(options)
}
