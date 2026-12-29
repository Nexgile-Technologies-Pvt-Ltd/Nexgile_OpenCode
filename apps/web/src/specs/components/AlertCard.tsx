/** UIK-3: a card that says what is wrong, or what is asked, with one button that does something about it. */
import { useId } from 'react'
import { CircleCheck, Info, MessageCircleQuestionMark, TriangleAlert, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PieceButton, usePiecePresses, type PieceAction } from './piece-actions'
import { PieceChoice, type PieceChoices } from './PieceChoice'
import { PieceText, SENTENCE_LIMIT, TITLE_LIMIT } from './piece-text'

export type AlertKind = 'warning' | 'question' | 'info' | 'done'

const LOOK: Record<AlertKind, { icon: LucideIcon; box: string; mark: string; word: string }> = {
  warning: { icon: TriangleAlert, box: 'border-info/50 bg-info-tint', mark: 'text-info', word: 'specs.pieces.alert.warning' },
  question: { icon: MessageCircleQuestionMark, box: 'border-accent/30 bg-accent-tint', mark: 'text-accent', word: 'specs.pieces.alert.question' },
  info: { icon: Info, box: 'border-border bg-sunken', mark: 'text-secondary', word: 'specs.pieces.alert.info' },
  done: { icon: CircleCheck, box: 'border-success/40 bg-success-tint', mark: 'text-success', word: 'specs.pieces.alert.done' },
}

export interface AlertCardProps {
  kind: AlertKind
  title: string
  /** One or two sentences. */
  text: string
  /** The one thing to do about it. */
  main: PieceAction
  /** The way past it, such as "Not now", or a short list of ways. */
  quiet?: PieceAction | PieceChoices
  /** Why the last press did nothing. */
  problem?: string
  /** The card came by itself while the page was open: it is read out, once and politely. */
  appeared?: boolean
  /** Another card comes first: the button of this one is not filled. */
  isSecond?: boolean
}

export function AlertCard({ kind, title, text, main, quiet, problem, appeared = false, isSecond = false }: AlertCardProps) {
  const { t } = useTranslation()
  const titleId = useId()
  const presses = usePiecePresses()
  const { icon: Icon, box, mark, word } = LOOK[kind]
  return (
    <div role="group" aria-labelledby={titleId} data-alert-card={kind} className={`flex min-w-0 flex-col gap-2 rounded-lg border px-3 py-2.5 text-foreground ${box}`}>
      <div role={appeared ? 'status' : undefined} className="flex min-w-0 flex-col gap-0.5 text-label-sm wrap-anywhere">
        <p id={titleId} className="flex min-w-0 items-start gap-2 font-semibold">
          <Icon aria-hidden="true" className={`mt-px size-4 shrink-0 ${mark}`} />
          <span className="min-w-0">
            <span className="sr-only">{t(word)} </span>
            <PieceText limit={TITLE_LIMIT}>{title}</PieceText>
          </span>
        </p>
        <p><PieceText limit={SENTENCE_LIMIT}>{text}</PieceText></p>
      </div>
      <div className="flex min-w-0 flex-wrap gap-2">
        <PieceButton action={main} presses={presses} main isPlain={isSecond} />
        {quiet && ('choices' in quiet ? <PieceChoice {...quiet} presses={presses} /> : <PieceButton action={quiet} presses={presses} />)}
      </div>
      {problem && <p role="alert" className="text-label-sm text-destructive wrap-anywhere" data-alert-problem="">{problem}</p>}
    </div>
  )
}
