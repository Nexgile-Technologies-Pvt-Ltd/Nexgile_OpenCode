/** UIK-3: a small card that explains one word of the product, and the (i) that opens it again after it was closed. */
import { useId } from 'react'
import { Info, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ShellLink } from './parts'
import { PieceText, SENTENCE_LIMIT, TITLE_LIMIT } from './piece-text'
import type { WordTipState } from './word-tips'

/** The words of a tip. Each rule goes on after its first words, which stand in the card: "Make a new one" + "when people would name it by itself." */
export interface WordTipWords {
  /** "What is a requirement page?" */
  question: string
  /** What it is, in one sentence. */
  answer: string
  makeNew?: string
  putUnder?: string
  doNot?: string
  /** The page with a good example. */
  example?: string
}

const RULES = [
  { of: 'makeNew', lead: 'specs.pieces.tip.makeNew' },
  { of: 'putUnder', lead: 'specs.pieces.tip.putUnder' },
  { of: 'doNot', lead: 'specs.pieces.tip.doNot' },
] as const

export function WordTip({ tip, words }: { tip: WordTipState; words: WordTipWords }) {
  const { t } = useTranslation()
  const questionId = useId()
  if (!tip.isOpen) return null
  return (
    <div id={tip.cardId} role="note" aria-labelledby={questionId} data-word-tip={tip.word} className="relative flex min-w-0 flex-col gap-1.5 rounded-lg border border-accent/30 bg-raised px-4 py-3 text-label-sm text-foreground wrap-anywhere">
      <p id={questionId} className="pe-6 font-semibold max-sm:pe-9"><PieceText limit={TITLE_LIMIT}>{words.question}</PieceText></p>
      <p><PieceText limit={SENTENCE_LIMIT}>{words.answer}</PieceText></p>
      {RULES.map(({ of, lead }) => words[of] && (
        <p key={of} data-word-tip-rule={of}>
          <b className="font-semibold">{t(lead)}</b> <PieceText limit={SENTENCE_LIMIT}>{words[of]}</PieceText>
        </p>
      ))}
      {words.example && <ShellLink href={words.example} className="w-fit font-medium text-accent underline-offset-2 hover:underline max-sm:py-3">{t('specs.pieces.tip.example')}</ShellLink>}
      <button type="button" onClick={tip.close} aria-label={t('specs.pieces.tip.close')} title={t('specs.pieces.tip.close')} data-word-tip-close="" className="absolute end-1.5 top-1.5 grid size-7 place-items-center rounded-md text-tertiary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:size-11 pointer-coarse:size-11">
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  )
}

/** The small (i) beside a heading. It is called as the question that it answers. */
export function WordTipButton({ tip, question }: { tip: WordTipState; question: string }) {
  return (
    <button ref={tip.button} type="button" onClick={tip.isOpen ? tip.close : tip.open} aria-expanded={tip.isOpen} aria-controls={tip.isOpen ? tip.cardId : undefined} aria-label={question} title={question} data-word-tip-open={tip.word} className="grid size-7 shrink-0 place-items-center rounded-md text-tertiary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:size-11 pointer-coarse:size-11">
      <Info aria-hidden="true" className="size-4" />
    </button>
  )
}
