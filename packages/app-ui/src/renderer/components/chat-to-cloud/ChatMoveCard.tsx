/** The place in a chat at which it went on elsewhere, or came from elsewhere (CLI-5): both sides have what stands above it. */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDownToLine, ArrowUpToLine } from 'lucide-react'
import type { ChatMoveMark } from '@nexgile/core/types'
import { Button } from '@/components/ui/button'
import { TypedTextTrans } from '@/components/ui/typed-text-trans'

function when(at: number, language: string | undefined): string {
  const date = new Date(at)
  const isToday = date.toDateString() === new Date().toDateString()
  return new Intl.DateTimeFormat(language, isToday ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

export function ChatMoveCard({ move }: { move: ChatMoveMark }) {
  const { t, i18n } = useTranslation()
  const Icon = move.way === 'out' ? ArrowUpToLine : ArrowDownToLine
  const time = when(move.at, i18n.resolvedLanguage)
  const { side, address, name, organization } = move.other
  return (
    <div role="group" aria-label={t(`chat.toCloud.card.${move.way}.${side}`, { time })} data-testid="chat-move" data-way={move.way} className="my-1 flex items-start gap-2 rounded-lg bg-raised p-3 shadow-elev-1">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
      <div className="min-w-0 flex-1 break-words">
        <p className="text-copy text-foreground">{t(`chat.toCloud.card.${move.way}.${side}`, { time })}</p>
        {move.way === 'out' && name && <p className="text-label-sm text-secondary">{organization ? t('chat.toCloud.place', { workspace: name, organisation: organization }) : name}</p>}
        {move.way === 'in' && move.branch && (
          <p className="text-label-sm text-secondary"><TypedTextTrans i18nKey="chat.toCloud.card.branch" values={{ branch: move.branch }} components={{ code: <code className="break-all font-mono text-caption" /> }} /></p>
        )}
      </div>
      {move.way === 'out' && address && <Button type="button" variant="link" size="md" className="shrink-0" onClick={() => void window.electronAPI.openUrl(address)}>{t('chat.toCloud.openThere')}</Button>}
    </div>
  )
}

/** The turns of a chat with the cards of its moves between them. */
export function withMoveCards(turns: React.ReactNode[], places: ReadonlyMap<number, readonly ChatMoveMark[]>): React.ReactNode[] {
  if (places.size === 0) return turns
  const cards = (index: number) => (places.get(index) ?? []).map(move => <ChatMoveCard key={`move-${move.id}`} move={move} />)
  return [...cards(-1), ...turns.flatMap((turn, index) => [turn, ...cards(index)])]
}
