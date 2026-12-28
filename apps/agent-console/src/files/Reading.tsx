/** What an agent got of a file: whether it has the text, how much is in it, and what of it is missing (FIL-3). The text itself is not here: whoever may open the file opens it. */
import { useTexts } from '../state/console.tsx'
import type { FileOfCase } from './recognised.ts'
import { holdsText, noticedTexts, whyText } from './words.ts'

export function Reading({ read }: { read: NonNullable<FileOfCase['read']> }) {
  const texts = useTexts()
  const { t } = texts
  const [holds, noticed] = [holdsText(texts, read.holds), noticedTexts(texts, read.noticed)]
  return (
    <section aria-labelledby="file-reading" className="rounded-lg border bg-paper p-3 text-label">
      <h3 id="file-reading" className="mb-1 font-semibold">
        {t('paper.reading.title')}
      </h3>
      <p>{read.why === null ? t('paper.reading.gets') : t('paper.reading.gets.not', { why: whyText(texts, read.why) })}</p>
      {holds !== '' && <p>{t('paper.reading.holds', { holds })}</p>}
      {noticed.length > 0 && (
        <>
          <p className="mt-2">{t('paper.reading.noticed')}</p>
          <ul className="list-disc ps-5">
            {noticed.map((one) => (
              <li key={one}>{one}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
