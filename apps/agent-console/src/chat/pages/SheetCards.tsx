/** What an answer has put beside the conversation: a card for each sheet, which opens it. */
import { SheetCard } from '@nexgile/agent-picture/sheets/card'
import { useMemo } from 'react'
import type { Answer } from '../../api/client.ts'
import { useTexts } from '../../state/console.tsx'
import { sheetWords } from '../sheet-words.ts'
import type { ShownSheet } from '../sheets.ts'

export interface SheetCardsProps {
  shown: readonly ShownSheet[]
  /** What the Runtime says of all sheets of the conversation. Undefined: nothing yet. */
  about: Answer<'conversations.sheets'>['sheets'] | undefined
  /** Null: none stands beside the conversation. */
  open: { sheet: number; version: number } | null
  onOpen(sheet: { sheet: number; version: number }, button: HTMLElement): void
}

export function SheetCards({ shown, about, open, onOpen }: SheetCardsProps) {
  const texts = useTexts()
  const words = useMemo(() => sheetWords(texts, (at) => at), [texts])
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {shown.map(({ sheet, title }) => {
        const known = about?.find((one) => one.sheet === sheet.sheet)
        return <SheetCard key={sheet.sheet} title={title === 'show-sheet' ? null : title} kind={known?.kind ?? null} version={sheet.version} all={Math.max(known?.version ?? 0, sheet.version)} isOpen={open?.sheet === sheet.sheet && open.version === sheet.version} onOpen={(button) => onOpen(sheet, button)} words={words} />
      })}
    </div>
  )
}
