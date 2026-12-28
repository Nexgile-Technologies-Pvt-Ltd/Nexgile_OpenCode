/** The words of an agent. They are text from outside of the Runtime: nothing in them is a link, a format or a picture. Only the signs of the sources become marks. */
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import type { Part } from '../talk.ts'

const SIGN = /\[source (\d+)\]/g

/** `isWritten`: more of it is coming. */
export function AnswerText({ text, sources, isWritten = false }: { text: string; sources: readonly Part<'source'>[]; isWritten?: boolean }) {
  // each second part is the number of a source
  const parts = text.split(SIGN)
  return (
    <p dir="auto" className="min-w-0 break-words whitespace-pre-wrap">
      {parts.map((part, index) => (index % 2 === 0 ? visible(part) : <SourceMark key={index} number={Number(part)} source={sources.find((one) => one.number === Number(part))} />))}
      {isWritten && <span aria-hidden className="ms-0.5 inline-block h-[1em] w-2 translate-y-0.5 bg-accent-solid motion-safe:animate-pulse" />}
    </p>
  )
}

/** The text without the signs of its sources, as it is read out. */
export const spoken = (text: string): string => text.replace(SIGN, '').replace(/ +([.,;:!?])/g, '$1').trim()

function SourceMark({ number, source }: { number: number; source: Part<'source'> | undefined }) {
  const { t } = useTexts()
  const title = visible(source?.title ?? '')
  return (
    <span title={title || undefined} className="mx-0.5 inline-flex max-w-60 items-baseline gap-1 rounded-full bg-accent-tint px-2 align-baseline text-label font-medium text-accent">
      <span className="sr-only">{t('chat.source')} </span>
      {number}
      {title !== '' && <bdi className="truncate">{title}</bdi>}
    </span>
  )
}
