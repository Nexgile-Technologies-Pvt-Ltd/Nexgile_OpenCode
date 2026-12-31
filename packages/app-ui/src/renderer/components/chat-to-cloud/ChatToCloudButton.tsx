/** "Go on in the cloud" in the title row of a chat of this computer (CLI-5); while it is on its way, how far it is. */
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { ArrowUpToLine } from 'lucide-react'
import { Spinner, Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import { chatsToCloudAtom, chatToCloudPaneAtom, isUnderWay, moveOfChat } from '@/atoms/chats-to-cloud'
import type { SessionMeta } from '@/atoms/sessions'
import { Button } from '@/components/ui/button'
import { useCanGoToCloud } from '@/hooks/useChatsToCloud'

export function ChatToCloudButton({ item, onToggle }: { item: SessionMeta; onToggle: () => void }) {
  const { t } = useTranslation()
  const canGo = useCanGoToCloud(item)
  const move = moveOfChat(useAtomValue(chatsToCloudAtom), item.id)
  const isOpen = useAtomValue(chatToCloudPaneAtom) === item.id
  if (!canGo) return null
  const goes = isUnderWay(move)
  const percent = move?.bytes ? Math.floor((move.sentBytes / move.bytes) * 100) : 0
  const words = goes ? (move.step === 'sending' ? t('chat.toCloud.goesPercent', { percent }) : t('chat.toCloud.goes')) : t('chat.toCloud.title')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button" size="sm" variant="secondary" aria-label={words} aria-pressed={isOpen} onClick={onToggle} data-testid="chat-to-cloud-button"
          className="titlebar-no-drag aria-pressed:bg-fill-hover"
        >
          {goes ? <Spinner className="text-caption" /> : <ArrowUpToLine aria-hidden className="size-3.5" />}
          {/* Under 760px the words are in the hint and in the menu */}
          <span aria-hidden className="hidden tabular-nums @min-[760px]/chatpage:inline">{words}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{words}</TooltipContent>
    </Tooltip>
  )
}
