/**
 * The buttons of the shared pieces (UIK-3): a press that needs an answer from the server locks every button of its piece
 * until the answer is there, so that pressing twice does it once.
 */
import { useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from './parts'

/** What a button of a piece does: it leads to a page, or does something. A promise is waited for; its error is the page's to show. */
export type PieceAction = { label: string } & ({ href: string; onPress?: never } | { href?: never; onPress: () => unknown })

export interface PiecePresses {
  /** The action whose answer is awaited. */
  waiting: PieceAction['label'] | null
  press: (action: PieceAction) => Promise<void>
}

export function usePiecePresses(): PiecePresses {
  const [waiting, setWaiting] = useState<string | null>(null)
  const press = async (action: PieceAction) => {
    const answer = action.onPress?.()
    if (!(answer instanceof Promise)) return
    setWaiting(action.label)
    try {
      await answer
    } finally {
      setWaiting(null)
    }
  }
  return { waiting, press }
}

/** Small beside a text, and as high as a thumb needs it on a phone. */
const SIZE = 'min-w-0 max-w-full gap-2 text-center wrap-anywhere max-sm:min-h-11 pointer-coarse:min-h-11'
const LOOK = {
  small: 'min-h-8 px-3 py-1 text-label-sm',
  usual: 'min-h-9',
}

export function PieceButton({ action, presses, main = false, size = 'small' }: { action: PieceAction; presses: PiecePresses; main?: boolean; size?: keyof typeof LOOK }) {
  const { t } = useTranslation()
  const look = `${SIZE} ${LOOK[size]}`
  const marks = { 'data-piece-action': main ? 'main' : 'quiet' }
  if (action.href !== undefined) return <ShellLink href={action.href} className={`${main ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} ${look}`} {...marks}>{action.label}</ShellLink>
  const Button = main ? PrimaryButton : SecondaryButton
  const isWaiting = presses.waiting === action.label
  return (
    <Button className={look} disabled={presses.waiting !== null} aria-busy={isWaiting || undefined} onClick={() => void presses.press(action)} {...marks}>
      {isWaiting && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
      {action.label}
      {isWaiting && <span role="status" className="sr-only">{t('specs.pieces.waiting')}</span>}
    </Button>
  )
}
