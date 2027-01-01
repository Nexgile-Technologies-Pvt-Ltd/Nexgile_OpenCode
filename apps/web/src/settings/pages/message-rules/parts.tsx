/** Small parts of the page "Message rules" (CTL-13): what follows from a rule, and a text with signs in the place of what was hidden. */
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import type { MessageRuleAction, TriedMessage } from '@nexgile/platform-client'
import { foundWords, THEN_TONES, thenWords } from './model'

const PILL = 'inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-caption font-medium'

export function ThenPill({ then, isOff = false }: { then: MessageRuleAction | null; isOff?: boolean }) {
  const { t } = useTranslation()
  return isOff
    ? <span className={`${PILL} bg-fill-selected text-secondary`} data-rule-then="off">{t('web.settings.messages.then.off')}</span>
    : <span className={`${PILL} ${THEN_TONES[then ?? 'decides']}`} data-rule-then={then ?? 'decides'}>{thenWords(then, t)}</span>
}

type Pieces = TriedMessage['text']
/** A text as a model gets it. Two names have two numbers, so that nobody takes them for the same one; one alone needs none. */
export function HiddenText({ pieces }: { pieces: Pieces }) {
  const { t } = useTranslation()
  const numbers = new Map<string, Set<string>>()
  for (const piece of pieces) if (typeof piece !== 'string') numbers.set(piece.kind, (numbers.get(piece.kind) ?? new Set()).add(piece.number))
  return (
    <>
      {pieces.map((piece, i) => {
        if (typeof piece === 'string') return <Fragment key={i}>{piece}</Fragment>
        const what = foundWords(piece.kind, t)
        return (
          <mark key={i} className="whitespace-nowrap rounded-full bg-accent-tint px-2 py-0.5 font-medium text-accent" data-hidden={piece.kind}>
            {(numbers.get(piece.kind)?.size ?? 0) > 1 ? t('chat.hidden.numbered', { what, number: piece.number }) : t('chat.hidden.one', { what })}
          </mark>
        )
      })}
    </>
  )
}
