/** "Go on on my computer" in the title row of a chat of a cloud workspace (CLI-6). */
import { useTranslation } from 'react-i18next'
import { ArrowDownToLine } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import type { SessionMeta } from '@/atoms/sessions'
import { Button } from '@/components/ui/button'
import { useAskedToComputer, useAskToComputer } from '@/hooks/useChatsToComputer'

export function ChatToComputerButton({ item }: { item: SessionMeta }) {
  const { t } = useTranslation()
  const asked = useAskedToComputer(item)
  const ask = useAskToComputer()
  if (!asked) return null
  const words = t('chat.toComputer.title')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" size="sm" variant="secondary" aria-label={words} aria-haspopup="dialog" onClick={() => ask(asked)} data-testid="chat-to-computer-button" className="titlebar-no-drag">
          <ArrowDownToLine aria-hidden className="size-3.5" />
          {/* In a header under 1000px the words are in the hint and in the menu: the chat's name needs the room */}
          <span aria-hidden className="hidden @min-[1000px]/chatpage:inline">{words}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{words}</TooltipContent>
    </Tooltip>
  )
}
