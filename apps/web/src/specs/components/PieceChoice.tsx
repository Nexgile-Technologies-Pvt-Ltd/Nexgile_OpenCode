/** A quiet button of a shared piece (UIK-3) that asks which: "Not now" with its reasons (PGE-6). A press on one of them is a press like any other. */
import * as Menu from '@radix-ui/react-dropdown-menu'
import { ChevronDown, LoaderCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { PIECE_LOOK, PIECE_SIZE, type PieceAction, type PiecePresses } from './piece-actions'
import { menuRow } from './SpecMenu'

export interface PieceChoices {
  label: string
  /** What a screen reader says of the button: the label, then what it is for. */
  says?: string
  /** The question over the list. */
  question: string
  choices: ReadonlyArray<PieceAction & { id: string; hint?: string }>
}

export function PieceChoice({ label, says, question, choices, presses }: PieceChoices & { presses: PiecePresses }) {
  const { t } = useTranslation()
  const isWaiting = choices.some((choice) => choice.label === presses.waiting)
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className={`${SECONDARY_BUTTON_CLASS} ${PIECE_SIZE} ${PIECE_LOOK.small}`} disabled={presses.waiting !== null} aria-busy={isWaiting || undefined} aria-label={says} data-piece-action="quiet">
        {isWaiting && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
        {label}
        {isWaiting ? <span role="status" className="sr-only">{t('specs.pieces.waiting')}</span> : <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-dropdown max-h-(--radix-dropdown-menu-content-available-height) w-72 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border border-border bg-background py-1 shadow-elev-3"
          data-piece-choices=""
          onCloseAutoFocus={(event) => {
            // the press can have put the focus elsewhere already
            if (!isFocusLost() && event.currentTarget instanceof HTMLElement && !event.currentTarget.contains(document.activeElement)) event.preventDefault()
          }}
        >
          <Menu.Label className="px-3 py-2 text-label-sm font-medium">{question}</Menu.Label>
          {choices.map(({ id, hint, ...choice }) => (
            <Menu.Item key={id} className={`${menuRow} pointer-coarse:min-h-11`} onSelect={() => void presses.press(choice)} data-piece-choice={id}>
              <span className="flex min-w-0 flex-col">
                <span>{choice.label}</span>
                {hint && <span className="text-label-sm text-muted-foreground">{hint}</span>}
              </span>
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
