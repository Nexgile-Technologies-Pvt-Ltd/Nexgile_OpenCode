/**
 * CWK-7: which model the sub-tasks of a chat work with, by their mode, where that is another than the chat's own: the agents that read for
 * a cloud run, and the one that tries its change out. The thread runner says it for the chats of its threads, and hears when a model did
 * not answer and the next one took over.
 */
import type { GivenRunModel } from '@nexgile/shared/threads/run-models'

export interface SubtaskModels {
  /** The model of a sub-task that starts now; undefined: the chat's own. */
  of(modeSlug: string): GivenRunModel | undefined
  /** `next` works from now on in place of the one that `of` named. */
  switched(modeSlug: string, next: GivenRunModel): void
}

const byChat = new Map<string, SubtaskModels>()

export function setSubtaskModels(sessionId: string, models: SubtaskModels | undefined): void {
  if (models) byChat.set(sessionId, models)
  else byChat.delete(sessionId)
}

export const subtaskModelsOf = (sessionId: string): SubtaskModels | undefined => byChat.get(sessionId)
