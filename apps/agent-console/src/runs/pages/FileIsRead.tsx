import { useTexts } from '../../state/console.tsx'

export interface FileIsReadProps {
  /** Null: whoever looks may not see it. */
  name: string | null
  pages: { read: number; of: number }
  then: 'run' | 'answer'
}

/** A long scan of which the pages are read behind the run: how far it is. The page asks for it again and again. `then`: what comes of it. */
export function FileIsRead({ name, pages: { read, of }, then }: FileIsReadProps) {
  const { t, language } = useTexts()
  const title = name === null ? t('runs.reads.unnamed') : t('runs.reads.file', { file: t('runs.quoted', { text: name }) })
  const far = t('runs.reads.far', { read, of })
  return (
    <div data-file-is-read className="space-y-2 rounded-lg border border-subtle px-3 py-2 text-label">
      <p className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="min-w-0 font-medium break-words">{title}</span>
        <span className="text-secondary">{new Intl.NumberFormat(language, { style: 'percent' }).format(read / of)}</span>
      </p>
      <div role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={of} aria-valuenow={read} aria-valuetext={far} className="h-1.5 overflow-hidden rounded-full bg-fill-selected">
        <div className="h-full bg-accent-solid motion-safe:transition-[width]" style={{ width: `${(100 * read) / of}%` }} />
      </div>
      <p>
        {far} <span className="text-secondary">{t(then === 'run' ? 'runs.reads.waits' : 'runs.reads.answer')}</span>
      </p>
    </div>
  )
}
