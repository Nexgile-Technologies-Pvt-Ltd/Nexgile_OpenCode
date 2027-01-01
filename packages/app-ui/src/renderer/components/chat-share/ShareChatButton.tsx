/** **Share** in the title row of a chat of a cloud workspace (SHW-4). */
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { UserPlus } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import { chatSharePaneAtom } from '@/atoms/chat-share'
import type { SessionMeta } from '@/atoms/sessions'
import { Button } from '@/components/ui/button'
import { useCanShareChat } from '@/hooks/useChatShare'

export function ShareChatButton({ item, onToggle }: { item: SessionMeta; onToggle: () => void }) {
  const { t } = useTranslation()
  const isOpen = useAtomValue(chatSharePaneAtom) === item.id
  if (!useCanShareChat(item)) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" size="sm" aria-label={t('chat.share.title')} aria-pressed={isOpen} onClick={onToggle} data-testid="share-chat" className="titlebar-no-drag">
          <UserPlus aria-hidden className="size-3.5 @min-[560px]/chatpage:hidden" />
          <span aria-hidden className="hidden @min-[560px]/chatpage:inline">{t('chat.share.button')}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t('chat.share.title')}</TooltipContent>
    </Tooltip>
  )
}
