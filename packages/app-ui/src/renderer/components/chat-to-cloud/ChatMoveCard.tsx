/** The place in a chat at which it went on elsewhere, or came from elsewhere (CLI-5, CLI-6): both sides have what stands above it. */
import * as React from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { ArrowDownToLine, ArrowUpToLine } from 'lucide-react'
import { useToday } from '@nexgile/ui/each-minute'
import { hostNow } from '@nexgile/ui/host-clock'
import type { ChatMoveMark } from '@nexgile/core/types'
import type { CloudChat } from '@nexgile/shared/chat-moves/to-computer'
import { chatsToComputerAtom } from '@/atoms/chats-to-computer'
import { Button } from '@/components/ui/button'
import { TypedTextTrans } from '@/components/ui/typed-text-trans'
import { useAskToComputer } from '@/hooks/useChatsToComputer'
import { useHomeFolder, withTilde } from '@/hooks/useHomeFolder'
import { navigate, routes } from '@/lib/navigate'

const CODE = { code: <code className="break-all font-mono text-caption" /> }

function when(at: number, language: string | undefined): string {
  const date = new Date(at)
  const isToday = date.toDateString() === new Date(hostNow()).toDateString()
  return new Intl.DateTimeFormat(language, isToday ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

/** What the desktop app calls the chat that this card went out to; null for a card that names none. */
export function cloudChatOfMark({ way, other }: ChatMoveMark): CloudChat | null {
  if (way !== 'out' || other.side !== 'cloud' || !other.address || !other.chatId || !other.workspaceId || !other.orgSlug || !URL.canParse(other.address)) return null
  return { address: new URL(other.address).origin, organisation: other.orgSlug, workspaceId: other.workspaceId, chatId: other.chatId }
}

/** `isBack`: the chat had gone out from here before. `isLast`: nothing moved after it, so that it can be brought back. */
export function ChatMoveCard({ move, isBack = false, isLast = false }: { move: ChatMoveMark; isBack?: boolean; isLast?: boolean }) {
  const { t, i18n } = useTranslation()
  useToday()
  const home = useHomeFolder()
  const ask = useAskToComputer()
  const canBring = useAtomValue(chatsToComputerAtom).offeredBy.length > 0
  // Up to the cloud and down to a computer, on whichever side it is read
  const Icon = (move.way === 'out') === (move.other.side === 'cloud') ? ArrowUpToLine : ArrowDownToLine
  const time = when(move.at, i18n.resolvedLanguage)
  const { side, address, name, organization } = move.other
  const back = isLast && canBring ? cloudChatOfMark(move) : null
  const beside = move.beside ?? move.cameAs
  const words = move.cameAs ? `chat.toCloud.card.cameAs.${side}` : `chat.toCloud.card.${move.way}.${side}${move.way === 'in' && (isBack || move.beside) ? 'Back' : ''}`
  // On this computer the folder is the person's own; in a workspace the app chose it
  const folder = move.way === 'in' && side === 'cloud' && !move.cameAs ? move.folder : undefined
  return (
    <div role="group" aria-label={t(words, { time })} data-testid="chat-move" data-way={move.way} className="my-1 flex flex-wrap items-start gap-2 rounded-lg bg-raised p-3 shadow-elev-1">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
      <div className="min-w-0 flex-1 basis-48 break-words">
        <p className="text-copy text-foreground">
          {t(words, { time })}
          {folder && <>{' · '}<TypedTextTrans i18nKey="chat.toCloud.card.into" values={{ folder: withTilde(folder, home) }} components={CODE} />{!move.inPlace && move.branch && `, ${t('chat.toCloud.card.untouched')}`}</>}
        </p>
        {move.way === 'out' && name && <p className="text-label-sm text-secondary">{organization ? t('chat.toCloud.place', { workspace: name, organisation: organization }) : name}</p>}
        {move.way === 'in' && move.branch && (
          <p className="text-label-sm text-secondary"><TypedTextTrans i18nKey="chat.toCloud.card.branch" values={{ branch: move.branch }} components={CODE} /></p>
        )}
        {move.beside && <p className="text-label-sm text-secondary">{t('chat.toCloud.card.besideOther')}</p>}
      </div>
      <span className="flex shrink-0 flex-wrap gap-x-3">
        {beside && <Button type="button" variant="link" size="md" onClick={() => navigate(routes.view.allSessions(beside))}>{t('chat.toCloud.card.openOther')}</Button>}
        {back && <Button type="button" variant="link" size="md" onClick={() => ask({ chat: back })}>{t('chat.toComputer.bringBack')}</Button>}
        {move.way === 'out' && address && <Button type="button" variant="link" size="md" onClick={() => void window.electronAPI.openUrl(address)}>{t('chat.toCloud.openThere')}</Button>}
      </span>
    </div>
  )
}

/** The turns of a chat with the cards of its moves between them. */
export function withMoveCards(turns: React.ReactNode[], places: ReadonlyMap<number, readonly ChatMoveMark[]>, all: readonly ChatMoveMark[] = []): React.ReactNode[] {
  if (places.size === 0) return turns
  const last = all.findLast(move => !move.cameAs)
  const isBack = (move: ChatMoveMark) => all.slice(0, all.indexOf(move)).some(one => one.way === 'out')
  const cards = (index: number) => (places.get(index) ?? []).map(move => <ChatMoveCard key={`move-${move.id}`} move={move} isBack={isBack(move)} isLast={move === last} />)
  return [...cards(-1), ...turns.flatMap((turn, index) => [turn, ...cards(index)])]
}
