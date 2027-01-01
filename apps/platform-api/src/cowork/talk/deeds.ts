/**
 * What the person said a clear yes to (EVR-4). The page heard the yes; what counts is looked at here once more, as it is now: what is asked, who may do it, and
 * whether a spoken yes is enough for it. It goes the same ways as a tap in the app: the answer of the list of all work, a message of the person in the chat, and a
 * thread from outside with its rights, limits and record. The same `id` again is the same deed.
 */
import type { AllWorkEntry, TalkDoBody, TalkDone } from '@nexgile/platform-client'
import { needsTap } from '@nexgile/shared/talk'
import type { z } from 'zod'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { Mover } from '../../modules/chat-moves/service.ts'
import { ALL_WORK_FLAG, answerWork, tellWork } from '../all-work/service.ts'
import { startThread } from '../threads/service.ts'
import { tappedOf } from './desk.ts'

export async function doDeed(deps: AppDeps, orgId: string, by: Mover, { id, deed, yes }: z.output<typeof TalkDoBody>): Promise<TalkDone> {
  const { userId } = by
  if (deed.do === 'start') {
    if (yes === 'voice' && needsTap(tappedOf({ deed }, null))) throw tapIt()
    const { thread } = await startThread(
      { orgId, userId, door: 'voice', request: { requestId: by.requestId ?? null, ip: by.ip ?? null, userAgent: by.userAgent ?? null } },
      { key: id, task: deed.task, repository: deed.repositoryId },
    )
    return { result: 'taken', thread: { id: thread.id, workspaceId: thread.workspace.id, title: thread.title, link: thread.link } }
  }
  // The switch of the list of all work, without which the app has no place to answer or to write from either
  if (!deps.flags.isEnabled(ALL_WORK_FLAG, { orgId, userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: ALL_WORK_FLAG } })
  const at = { orgId, workspaceId: deed.workspaceId }
  if (deed.do === 'tell') {
    if (yes === 'voice' && needsTap(tappedOf({ deed }, null))) throw tapIt()
    return { ...(await tellWork(deps, at, by, { kind: deed.kind, id: deed.id, key: id, text: deed.text }, yes)), thread: null }
  }
  const look = (entry: AllWorkEntry | null) => {
    if (yes === 'voice' && (entry?.ask?.id !== deed.askId || needsTap(tappedOf({ deed }, entry)))) throw tapIt()
  }
  return { ...(await answerWork(deps, at, by, { kind: deed.kind, id: deed.id, askId: deed.askId, answer: deed.answer }, yes, look)), thread: null }
}

const tapIt = () => new ApiError('conflict', 'This cannot be undone, or nobody can tell. A spoken yes is not enough for it: tap the button.', { details: { reason: 'needs_tap' } })
