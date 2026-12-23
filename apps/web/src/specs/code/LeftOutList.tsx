/**
 * What the code index left out, as a list (CIX-1): a phrase for each reason and extension or folder, the most files
 * first, the first six until the person asks for all. `action` adds what a row offers after its phrase (the coverage
 * panel's **Show files**). The caller writes the sentence above it, which `labelledBy` names the list with.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { NAMES_ONLY_LABEL } from '@nexgile/shared/codebase-index/file-rules'
import { formatNumber } from '../../format'
import { asTextRows, leftOutKey, leftOutPhrase, LEFT_OUT_ROWS, type LeftOutRow } from './left-out'

const LINK_BUTTON = 'text-label-sm text-accent underline underline-offset-2 hover:no-underline'

export function LeftOutList({ groups, labelledBy, action }: { groups: readonly LeftOutRow[]; labelledBy: string; action?: (row: LeftOutRow, phrase: string) => ReactNode }) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  const shown = all ? groups : groups.slice(0, LEFT_OUT_ROWS)
  const more = groups.length - LEFT_OUT_ROWS
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <ul aria-labelledby={labelledBy} className="flex w-full min-w-0 list-disc flex-col gap-1 pl-5 text-label-sm" data-left-out={groups.length}>
        {shown.map(row => {
          const { key, values } = leftOutPhrase(row)
          const phrase = t(key, values)
          return (
            <li key={leftOutKey(row)} className="min-w-0 break-words" data-left-out-row={leftOutKey(row)} data-left-out-files={row.files}>
              {phrase}
              {action?.(row, phrase)}
            </li>
          )
        })}
      </ul>
      {more > 0 && (
        <button type="button" aria-expanded={all} className={LINK_BUTTON} onClick={() => setAll(v => !v)} data-left-out-more="">
          {all ? t('specs.leftOut.less') : t('specs.leftOut.more', { count: more, reasons: more })}
        </button>
      )}
    </div>
  )
}

/**
 * The files that are searched as plain text only, each kind under the sentence that says why: those that are damaged or
 * name other documents (CIX-8), and those of which only the names are read (assembler, CIX-6). Nothing without any.
 */
export function AsTextFiles({ asText, action }: { asText: ReadonlyArray<{ label: string; files: number }>; action?: (row: LeftOutRow, phrase: string) => ReactNode }) {
  return (
    <>
      <AsTextRows rows={asText.filter(r => r.label !== NAMES_ONLY_LABEL)} sentence="specs.leftOut.asText" action={action} />
      <AsTextRows rows={asText.filter(r => r.label === NAMES_ONLY_LABEL)} sentence="specs.leftOut.namesOnly" action={action} />
    </>
  )
}

function AsTextRows({ rows, sentence, action }: { rows: ReadonlyArray<{ label: string; files: number }>; sentence: 'specs.leftOut.asText' | 'specs.leftOut.namesOnly'; action?: (row: LeftOutRow, phrase: string) => ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  if (rows.length === 0) return null
  const files = rows.reduce((n, r) => n + r.files, 0)
  return (
    <div className="flex min-w-0 flex-col gap-1" data-read-as-text={files}>
      <p id={id} className="text-label-sm font-medium">
        {t(sentence, { count: files, files: formatNumber(files) })}
      </p>
      <LeftOutList groups={asTextRows(rows)} labelledBy={id} action={action} />
    </div>
  )
}
