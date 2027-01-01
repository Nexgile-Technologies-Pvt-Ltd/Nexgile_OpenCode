/**
 * BIG-3: **Create all** at the end of an answer with several pages. It is one press as in the list (`page-takes`): the server makes the pages
 * with their text and goes on when nobody looks any more, the bar says how far it is, and **Undo** takes them back for a day. Their flags come
 * along, as they do with **Create** on each card.
 */
import type { MutableRefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentChatMessage } from '@nexgile/platform-client'
import { PrimaryButton } from '../../pages/page-parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { PagePlace } from './parts'
import { TakeBar } from './TakeBar'
import { isAtWork, useTake } from './use-take'

/** The cards say themselves what waits. The bar of a press before this visit stands in the list of the pages. */
const NOTHING_READ = { take: null, items: [] }
const nothing = () => undefined

interface CreateAllPagesProps {
  client: SpecsClient
  orgId: string
  projectId: string
  place: PagePlace
  message: Pick<AgentChatMessage, 'id' | 'chatId'>
  /** The cards that are pages and wait; what else **Create all** makes, such as folders, comes before them. */
  pages: readonly string[]
  others: number
  isBusy: boolean
  /** Makes the others; false when one of them was refused, for then the pages wait too. */
  onOthers(): Promise<boolean>
  /** For the same button at another place of the answer. */
  pressRef: MutableRefObject<(() => void) | null>
}

export function CreateAllPages({ client, orgId, projectId, place, message, pages, others, isBusy, onOthers, pressRef }: CreateAllPagesProps) {
  const { t } = useTranslation()
  const many = useTake(client, orgId, projectId, { chat: message.chatId, answer: message.id }, NOTHING_READ, nothing)
  const press = async () => {
    if (others > 0 && !(await onOthers())) return
    await many.begin(pages.map((proposalId) => ({ messageId: message.id, proposalId })), { withFlags: true })
  }
  pressRef.current = () => void press()
  const isWorking = many.busy === 'begin' || isAtWork(many.take)
  return (
    <>
      {(many.take || many.problem) && <div className="min-w-0 basis-full" data-create-all-said=""><TakeBar many={many} place={place} /></div>}
      {pages.length > 0 && !isAtWork(many.take) && (
        <PrimaryButton className="h-7 px-2 text-label-sm" disabled={isBusy || isWorking} onClick={() => void press()} data-proposals-create-all="">
          {t('specs.agent.chat.proposal.createAll', { count: pages.length + others })}
        </PrimaryButton>
      )}
    </>
  )
}
