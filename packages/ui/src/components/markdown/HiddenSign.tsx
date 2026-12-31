import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { SIGN_KINDS, signPieces } from '@nexgile/shared/message-rules/signs'

const KINDS: ReadonlySet<string> = new Set(Object.values(SIGN_KINDS))

/** What stands in the place of a value that a rule keeps from models (CTL-13). The first of its kind has no number; two values never look like one. */
export function HiddenSign({ kind, number }: { kind: string; number: string }) {
  const { t } = useTranslation()
  if (!KINDS.has(kind)) return null
  const what = t(`chat.hidden.kind.${kind}`)
  return (
    <mark className="whitespace-nowrap rounded-full bg-accent-tint px-2 py-0.5 font-medium text-accent" data-hidden={kind} title={t('chat.hidden.title')}>
      {number === '1' ? t('chat.hidden.one', { what }) : t('chat.hidden.numbered', { what, number })}
    </mark>
  )
}

/** Plain text with its signs as a person reads them. */
export function TextWithSigns({ text }: { text: string }) {
  return signPieces(text).map((piece, i) => (typeof piece === 'string' ? <Fragment key={i}>{piece}</Fragment> : <HiddenSign key={i} kind={piece.kind} number={piece.number} />))
}
