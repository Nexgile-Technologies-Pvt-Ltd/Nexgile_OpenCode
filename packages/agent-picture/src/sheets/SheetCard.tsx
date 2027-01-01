/** A sheet as it stands in the answer that has made it: its name, which version, and a press opens it beside the chat. */
import type { SheetContent } from '@nexgile/agent-spec/sheets'
import { Sign } from './parts.tsx'
import { type SheetWords, titleOrKind } from './words.ts'

export interface SheetCardProps {
  title: string | null
  /** Null: nobody knows it yet. */
  kind: SheetContent['kind'] | null
  version: number
  /** The newest of that sheet. */
  all: number
  isOpen: boolean
  onOpen(button: HTMLElement): void
  words: SheetWords
}

export function SheetCard({ title, kind, version, all, isOpen, onOpen, words }: SheetCardProps) {
  return (
    <button type="button" aria-pressed={isOpen} onClick={(event) => onOpen(event.currentTarget)} data-sheet-card={version} className="flex min-h-12 w-full max-w-md min-w-0 cursor-pointer items-center gap-3 rounded-xl border border-border bg-paper px-3 py-2 text-start hover:bg-fill-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] aria-pressed:border-accent aria-pressed:not-focus-visible:outline-1 aria-pressed:not-focus-visible:outline-[var(--accent)]">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sunken text-secondary"><Sign name={kind ?? 'document'} /></span>
      <span className="flex min-w-0 flex-col">
        <span dir="auto" className="line-clamp-2 text-label font-medium break-words">{titleOrKind(title, kind ?? 'document', words)}</span>
        <span className="text-label-sm text-secondary">{kind !== null && title !== null && `${words.say(`kind.${kind}`)} \u00b7 `}{words.say('version', { version, all })}</span>
      </span>
    </button>
  )
}
