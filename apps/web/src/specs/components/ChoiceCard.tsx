/**
 * One answer to a question with what speaks for it and against it, as a card that is a radio button (RVW-5's walk through the findings of a
 * document, and EAS-2's questions in the chat). The number of the card is the key that chooses it.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Minus, Plus } from 'lucide-react'

export interface ChoiceCardProps {
  id: string
  /** The name of the group of radio buttons. */
  name: string
  n: number
  title: string
  pro?: string | undefined
  con?: string | undefined
  /** What stands beside the answer that somebody would take. */
  recommended: string | null
  /** The source that says it, at the end of the first line. */
  from?: string | undefined
  /** The recommendation stands beside the title, not at the end of the line. */
  isBeside?: boolean
  isChosen: boolean
  isLocked: boolean
  onChoose(): void
  /** For the tests: the attributes are `data-<of>-choice`, `-recommended`, `-pro` and `-con`. */
  of: string
  /** Which answer of which question it is (`q1:a`), as in the form with several questions: `data-question-option`. */
  option?: string
  tip?: string
  /** What stands below, which describes the answer too. */
  children?: ReactNode
  /** The id of what is in `children`. */
  describedBy?: string
}

export function ChoiceCard({ id, name, n, title, pro, con, recommended, from, isBeside = false, isChosen, isLocked, onChoose, of, option, tip, children, describedBy }: ChoiceCardProps) {
  const { t } = useTranslation()
  return (
    <label
      className={`relative flex cursor-pointer flex-col gap-1 rounded-lg border px-3 py-2.5 has-focus-visible:ring-2 has-focus-visible:ring-accent has-focus-visible:ring-offset-1 has-disabled:cursor-default ${isChosen ? 'border-accent-solid ring-1 ring-accent-solid' : 'border-border hover:bg-fill-hover'}`}
      title={tip}
      data-question-option={option}
      {...{ [`data-${of}-choice`]: n }}
    >
      {/* a child of the label itself: the rule for thumbs (thumb.css) then knows that the whole card is its area */}
      <input
        type="radio"
        name={name}
        className="absolute inset-0 size-full cursor-[inherit] opacity-0"
        checked={isChosen}
        disabled={isLocked}
        onChange={onChoose}
        aria-labelledby={`${id}-title`}
        aria-describedby={[recommended !== null && `${id}-recommended`, `${id}-sides`, from !== undefined && `${id}-from`, describedBy].filter(Boolean).join(' ')}
      />
      <span className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1">
        <span aria-hidden="true" className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full text-label-sm font-medium ${isChosen ? 'bg-accent-solid text-on-accent' : 'bg-foreground/[0.07]'}`}>
          {n}
        </span>
        <span id={`${id}-title`} className={`min-w-0 text-label-sm font-semibold wrap-anywhere ${isBeside ? 'max-w-[calc(100%-1.75rem)]' : 'flex-1 basis-40'}`}>
          {title}
        </span>
        {recommended !== null && (
          <span id={`${id}-recommended`} className={`${isBeside ? '' : 'ms-7'} shrink-0 rounded-md border border-transparent bg-accent-solid/10 px-1.5 py-0.5 text-label-sm font-medium text-accent`} {...{ [`data-${of}-recommended`]: '' }}>
            {recommended}
          </span>
        )}
        {from !== undefined && (
          <span id={`${id}-from`} className="min-w-0 text-label-sm text-muted-foreground wrap-anywhere @md:ms-auto" {...{ [`data-${of}-from`]: '' }}>
            <span className="sr-only">{t('specs.agent.chat.course.from')} </span>
            {from}
          </span>
        )}
      </span>
      <span id={`${id}-sides`} className={`flex flex-col gap-0.5 text-label-sm empty:hidden ${isBeside && pro && con ? '@lg:grid @lg:grid-cols-2 @lg:gap-x-3' : ''}`}>
        {pro && (
          <span className="flex items-start gap-1 text-success" {...{ [`data-${of}-pro`]: '' }}>
            <Plus aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 wrap-anywhere">
              <span className="sr-only">{t('specs.comments.walk.pro')} </span>
              {pro}
            </span>
          </span>
        )}
        {con && (
          <span className="flex items-start gap-1 text-destructive" {...{ [`data-${of}-con`]: '' }}>
            <Minus aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 wrap-anywhere">
              <span className="sr-only">{t('specs.comments.walk.con')} </span>
              {con}
            </span>
          </span>
        )}
      </span>
      {children}
    </label>
  )
}
