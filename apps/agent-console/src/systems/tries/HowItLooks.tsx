import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import type { Message } from './message.ts'

/** A message as the people over there see it: who wrote it, whom it names, and its files. Everything in it is text, as in each box of values from outside. */
export function HowItLooks({ message: { by, at, isAnswer, isDeleted, subject, pieces, files }, times }: { message: Message; times: Times }) {
  const { t } = useTexts()
  const name = by === null ? null : visible(by)
  return (
    <div className="rounded-lg border bg-paper px-3 py-3" data-looks="message">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-fill-selected font-semibold">
          {[...(name ?? '?')][0]!.toUpperCase()}
        </span>
        {name !== null && <bdi className="min-w-0 font-semibold break-words">{name}</bdi>}
        <span className="text-secondary">
          {isAnswer && `${t('connections.try.looks.reply')} · `}
          <time dateTime={at}>{times.moment(at)}</time>
        </span>
      </p>
      {isDeleted ? (
        <p className="mt-2 text-secondary">{t('connections.try.looks.deleted')}</p>
      ) : (
        <>
          {subject !== null && <p className="mt-2 font-semibold wrap-anywhere">{visible(subject)}</p>}
          <p className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap wrap-anywhere" tabIndex={0}>
            {pieces.map(({ text, isName }, index) => (isName ? <strong key={index} className="font-semibold text-accent">{visible(text)}</strong> : <span key={index}>{visible(text)}</span>))}
          </p>
        </>
      )}
      {files.length > 0 && (
        <ul aria-label={t('connections.try.looks.files')} className="mt-2 flex flex-wrap gap-2">
          {files.map((file, index) => (
            <li key={index} className="max-w-full rounded-2xl border px-3 py-1 wrap-anywhere">
              {visible(file)}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
