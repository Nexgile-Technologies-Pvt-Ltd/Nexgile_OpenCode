/**
 * What the coverage of a repository does not count, under its bar (CIX-1): how many files, by reason and by extension
 * or folder (`leftOut` of `specs.designDocs.coverage`, the numbers the agent's `get_code_coverage` answers), each row with
 * **Show files**: the names of at most 200 of them (`specs.designDocs.coverageLeftOut`), read when the person asks. Below
 * it, in the same way, the files that count but are searched as plain text only (CIX-8). A note says when so many files are of unknown type that the share above says less than it seems.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CoverageLeftOut, CoverageLeftOutFiles } from '@nexgile/platform-client'
import { TriangleAlert } from 'lucide-react'
import { formatNumber } from '../../format'
import type { LeftOutRow } from '../code/left-out'
import { AsTextFiles, LeftOutList } from '../code/LeftOutList'
import { specsProblem } from '../specs-errors'

/** Reads the files of one row; the panel passes the route's call. */
export type ReadLeftOutFiles = (row: LeftOutRow) => Promise<CoverageLeftOutFiles>

type Files = { status: 'closed' } | { status: 'loading' } | { status: 'open'; found: CoverageLeftOutFiles } | { status: 'error'; message: string }

function RowFiles({ row, phrase, read }: { row: LeftOutRow; phrase: string; read: ReadLeftOutFiles }) {
  const { t } = useTranslation()
  const [files, setFiles] = useState<Files>({ status: 'closed' })
  const round = useRef(0)
  const id = useId()
  const open = files.status !== 'closed'

  async function toggle() {
    const mine = ++round.current
    if (open) return setFiles({ status: 'closed' })
    setFiles({ status: 'loading' })
    try {
      const found = await read(row)
      if (mine === round.current) setFiles({ status: 'open', found })
    } catch (error) {
      const problem = specsProblem(error)
      if (mine === round.current) setFiles({ status: 'error', message: t(problem.key, problem.values ?? {}) })
    }
  }

  return (
    <>
      {' '}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={t(open ? 'specs.leftOut.hideFilesOf' : 'specs.leftOut.showFilesOf', { row: phrase })}
        className="text-accent underline underline-offset-2 hover:no-underline"
        onClick={() => void toggle()}
        data-left-out-show=""
      >
        {open ? t('specs.leftOut.hideFiles') : t('specs.leftOut.showFiles')}
      </button>
      {open && (
        <div id={id} aria-live="polite" className="mt-1 min-w-0" data-left-out-names={files.status}>
          {files.status === 'loading' && <LoadingStatus>{t('specs.leftOut.loading')}</LoadingStatus>}
          {files.status === 'error' && <p className="text-destructive">{files.message}</p>}
          {files.status === 'open' && files.found.items.length === 0 && <p className="text-foreground/70">{t('specs.leftOut.noFiles')}</p>}
          {files.status === 'open' && files.found.items.length > 0 && (
            <>
              <ul tabIndex={0} aria-label={phrase} className="max-h-60 min-w-0 overflow-y-auto rounded-md border border-border bg-sunken p-2 font-mono">
                {files.found.items.map(f => (
                  <li key={f.path} className="break-all">
                    {f.path}
                  </li>
                ))}
              </ul>
              {files.found.files > files.found.items.length && (
                <p className="mt-1 text-foreground/70">{t('specs.leftOut.first', { shown: formatNumber(files.found.items.length), files: formatNumber(files.found.files) })}</p>
              )}
            </>
          )}
        </div>
      )}
    </>
  )
}

/** The note beside the figure. */
export function ManyUnknownNote() {
  const { t } = useTranslation()
  return (
    <p className="flex items-start gap-1.5 text-label-sm" data-coverage-many-unknown="">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
      <span className="min-w-0">{t('specs.designDocs.coverage.manyUnknown')}</span>
    </p>
  )
}

export function LeftOutFiles({ leftOut, read }: { leftOut: CoverageLeftOut; read: ReadLeftOutFiles }) {
  const { t } = useTranslation()
  const id = useId()
  const action = (row: LeftOutRow, phrase: string) => <RowFiles row={row} phrase={phrase} read={read} />
  return (
    <>
      {leftOut.files > 0 && (
        <div className="flex min-w-0 flex-col gap-1" data-coverage-left-out={leftOut.files}>
          <p id={id} className="text-label-sm font-medium">
            {t('specs.designDocs.coverage.notCounted', { count: leftOut.files, files: formatNumber(leftOut.files) })}
          </p>
          <LeftOutList groups={leftOut.groups} labelledBy={id} action={action} />
        </div>
      )}
      <AsTextFiles asText={leftOut.asText} action={action} />
    </>
  )
}
