import { useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { holdsFiles } from './holds.ts'
import type { FileOfCase } from './recognised.ts'

/** With more of them nobody goes through a line of pages. */
const MOST = 12

/** Several papers lie in one scan, and actions took their values out of some of them: the pages of the others, so that nobody has to look for the invoice that was not paid. */
export function PapersLeft({ file: { papersLeft: left, read }, goTo }: { file: Pick<FileOfCase, 'papersLeft' | 'read'>; goTo(page: number): void }) {
  const { t } = useTexts()
  if (!left || left.length === 0) return null
  // the scan that is attached to an email counts its own pages, and the pages shown here are those of all that is in the email
  const isInside = holdsFiles(read)
  return (
    <div className="flex flex-wrap items-center gap-2 text-label">
      <span className="text-secondary">{t('inside.papers.without', { count: left.length })}</span>
      {left.slice(0, MOST).map(({ from, to }) => {
        const pages = from === to ? t('shell.place.page', { number: from }) : t('shell.place.pages', { from, to })
        return isInside ? <span key={from}>{pages}</span> : <Button key={from} onClick={() => goTo(from)}>{pages}</Button>
      })}
      {left.length > MOST && <span>{t('inside.papers.more', { count: left.length - MOST })}</span>}
    </div>
  )
}
