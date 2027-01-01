/** What is different between two versions of a written file (FIL-4): the lines that went and those that came, with the words in them that are others. */
import type { Answer } from '../api/client.ts'
import { useAnswer, useTexts } from '../state/console.tsx'
import { visible } from '../ui/outside.ts'
import { Waiting } from '../ui/Page.tsx'
import { useHeard } from '../ui/Voice.tsx'
import { changedInLines } from './compared.ts'
import { EVERY_LONG_MS, MOST_WAITED_MS } from './waits.ts'

type Compared = Answer<'files.compare'>
type Part = Compared['parts'][number]

export function Comparison({ area, file, other, level: Title }: { area: string; file: string; other: string; level: 'h2' | 'h3' }) {
  const { t } = useTexts()
  const { data, error, isLost } = useAnswer('files.compare', { params: { area, file }, query: { with: other } }, { every: EVERY_LONG_MS, timeoutMs: MOST_WAITED_MS })
  const result = data && summaryOf(t, data)
  // somebody has pressed a button for it, and looks elsewhere
  useHeard(() => result ?? null, { isAnswer: true })
  if (error && !data) return <p className="text-label text-secondary">{t('written.compare.lost')}</p>
  if (!data) return <Waiting isLost={isLost} />
  const { before, after, parts, more, isWhole } = data
  return (
    <section aria-labelledby="compared" className="min-w-0 rounded-lg border bg-paper p-4 text-label">
      <Title id="compared" className="font-semibold">
        {t('written.compare.title', { before: before.version, after: after.version })}
      </Title>
      <p className="mt-1 text-secondary">{result}</p>
      {parts.length > 0 && (
        <ol className="mt-3 space-y-1">
          {parts.map((part, at) => (
            <li key={at}>
              <PartOfComparison part={part} />
            </li>
          ))}
        </ol>
      )}
      {more > 0 && <p className="mt-3 text-secondary">{t('written.compare.more', { count: more })}</p>}
      {!isWhole && <p className="mt-3 text-secondary">{t('written.compare.cut')}</p>}
    </section>
  )
}

const summaryOf = (t: ReturnType<typeof useTexts>['t'], { isOther, changes }: Compared): string =>
  isOther ? t('written.compare.other') : changes === 0 ? t('written.compare.same') : t('written.compare.count', { count: changes })

function PartOfComparison({ part }: { part: Part }) {
  const { t } = useTexts()
  if (part.kind === 'left_out') return <p className="py-1 text-secondary">{t('written.compare.leftOut', { count: part.count })}</p>
  if (part.kind === 'same') return <Lines>{part.lines.map(visible).join('\n')}</Lines>
  const pieces = changedInLines(part.before.map(visible).join('\n'), part.after.map(visible).join('\n'))
  return (
    <div className="border-s-4 border-accent ps-3">
      <Lines>
        {pieces.map(({ kind, text }, at) =>
          kind === 'same' ? (
            text
          ) : kind === 'removed' ? (
            <del key={at} className="bg-destructive-tint px-0.5">
              <span className="sr-only">{t('written.compare.went')} </span>
              {text}
            </del>
          ) : (
            <ins key={at} className="bg-success-tint px-0.5 font-semibold">
              <span className="sr-only">{t('written.compare.came')} </span>
              {text}
            </ins>
          ),
        )}
      </Lines>
      {part.leftOut > 0 && <p className="mt-1 text-secondary">{t('written.compare.moreLines', { count: part.leftOut })}</p>}
    </div>
  )
}

const Lines = ({ children }: { children: React.ReactNode }) => (
  <p dir="auto" className="break-words whitespace-pre-wrap">
    {children}
  </p>
)
