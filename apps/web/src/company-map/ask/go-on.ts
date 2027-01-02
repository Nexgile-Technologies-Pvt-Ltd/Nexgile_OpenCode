/** Go on in Cowork (USE-10): the question, its answer and how it was counted become a chat there, and the person goes on from it, also in a workspace. */
import type { TFunction } from 'i18next'
import type { MapAnswer } from '@nexgile/platform-client'
import { coworkPath } from '../../cloud/agents/agents-model'
import { wayFromHere } from '../../shell/router'
import { answerText } from './ask-words'

/** A question that no source answers goes to the agent of Cowork, as if it was asked on the first page. */
export async function askInCowork(slug: string, question: string): Promise<void> {
  const { startProduct } = await import('../../home/start-product')
  startProduct(slug, 'agents', { text: question })
}

export async function goOnInCowork({ userId, orgId, slug, answer }: { userId: string; orgId: string; slug: string; answer: MapAnswer }, t: TFunction): Promise<void> {
  const leadOn = wayFromHere()
  const { chatBookFor } = await import('../../cloud/agents/chat-books')
  // kept in the browser first: where a workspace owns the document, the way to Cowork loads it again
  await chatBookFor(userId, orgId).begin({ question: answer.question, answer: answerText(answer, t), asked: { id: answer.id, follows: null } })
  leadOn(coworkPath(slug))
}
