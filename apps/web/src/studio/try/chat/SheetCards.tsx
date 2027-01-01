/** The sheets that an answer has put beside the conversation: a card for each, which opens it (TLK-1). */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { SheetCard } from '@nexgile/agent-picture/sheets/card'
import { written } from '@nexgile/agent-spec/signs'
import type { TrySheetAbout } from '@nexgile/agent-spec/studio-link'
import { activeLanguage } from '../../../format'
import { sheetWords } from './sheet-words'
import type { VersionHere } from './sheets'

export interface SheetsOfColumn {
  /** All that this model and the person have made, by their sheets. */
  versions: ReadonlyMap<number, readonly VersionHere[]>
  /** Null: none of this model stands beside the conversation. */
  open: { sheet: number; version: number } | null
  onOpen(sheet: { sheet: number; version: number }, button: HTMLElement): void
}

export function SheetCards({ made, sheets: { versions, open, onOpen } }: { made: readonly TrySheetAbout[]; sheets: SheetsOfColumn }) {
  const { t } = useTranslation()
  const language = activeLanguage()
  const words = useMemo(() => sheetWords(t, language), [t, language])
  // when an answer has made several versions of one sheet, the last one is what it means
  const last = [...new Map(made.filter(({ by }) => by === 'agent').map((one) => [one.sheet, one])).values()]
  if (last.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-2" data-chat-sheets={last.length}>
      {last.map(({ sheet, version, title }) => {
        const all = versions.get(sheet) ?? []
        return (
          <SheetCard
            key={sheet} title={title === null ? null : written(title)} kind={all.find((one) => one.version === version)?.kind ?? null} version={version} all={Math.max(version, all.at(-1)?.version ?? 0)}
            isOpen={open?.sheet === sheet && open.version === version} onOpen={(button) => onOpen({ sheet, version }, button)} words={words}
          />
        )
      })}
    </div>
  )
}
