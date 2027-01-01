/** **Talk** in the title row of a chat of a cloud workspace: a talk with the agent about this chat (EVR-4). */
import { useTranslation } from 'react-i18next'
import { AudioLines } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import { Button } from '@/components/ui/button'
import { useTalkOfHost } from '@/host'

export function TalkButton({ chatId }: { chatId: string }) {
  const { t } = useTranslation()
  const talk = useTalkOfHost()
  if (!talk) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="sm" aria-label={t('talk.button')} onClick={() => talk.open({ kind: 'chat', id: chatId })} data-testid="talk-about-chat" className="titlebar-no-drag">
          <AudioLines aria-hidden className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t('talk.button')}</TooltipContent>
    </Tooltip>
  )
}
