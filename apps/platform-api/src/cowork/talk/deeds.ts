/**
 * What the person said a clear yes to (EVR-4). The page heard the yes; what counts is looked at here once more, as it is now: what is asked, who may do it, and
 * whether a spoken yes is enough for it. It goes the same ways as a tap in the app: the answer of the list of all work, a message of the person in the chat, and a
 * thread from outside with its rights, limits and record. The same `id` again is the same deed.
 */
import type { TalkDoBody, TalkDone } from '@nexgile/platform-client'
import { needsTap } from '@nexgile/shared/talk'
import type { z } from 'zod'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { Mover } from '../../modules/chat-moves/service.ts'
import { answerWork, tellWork } from '../all-work/service.ts'
import { readEntry } from '../all-work/store.ts'
import { startThread } from '../threads/service.ts'
import { tappedOf } from './desk.ts'

export async function doDeed(deps: AppDeps, orgId: string, by: Mover, { id, deed, yes }: z.output<typeof TalkDoBody>): Promise<TalkDone> {
  const { userId } = by
  const entry = deed.do === 'answer' ? await deps.db.withOrg(orgId, (tx) => readEntry(tx, deed), { userId, name: 'talk.asked' }) : null
  const isOther = deed.do === 'answer' && entry?.ask?.id !== deed.askId
  if (yes === 'voice' && !isOther && needsTap(tappedOf({ deed }, entry))) {
    throw new ApiError('conflict', 'This cannot be undone, or nobody can tell. A spoken yes is not enough for it: tap the button.', { details: { reason: 'needs_tap' } })
  }
  if (deed.do === 'start') {
    const { thread } = await startThread(
      { orgId, userId, door: 'voice', request: { requestId: by.requestId ?? null, ip: by.ip ?? null, userAgent: by.userAgent ?? null } },
      { key: id, task: deed.task, repository: deed.repositoryId },
    )
    return { result: 'taken', thread: { id: thread.id, workspaceId: thread.workspace.id, title: thread.title, link: thread.link } }
  }
  const at = { orgId, workspaceId: deed.workspaceId }
  if (deed.do === 'tell') return { ...(await tellWork(deps, at, by, { kind: deed.kind, id: deed.id, key: id, text: deed.text }, yes)), thread: null }
  return { ...(await answerWork(deps, at, by, { kind: deed.kind, id: deed.id, askId: deed.askId, answer: deed.answer }, yes)), thread: null }
}
