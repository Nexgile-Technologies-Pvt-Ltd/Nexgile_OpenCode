/** What is wrong in files of the map, one mistake below the other (USE-9): in files that somebody brings in, and in the home of the map in a repository. */
import { written } from '@nexgile/agent-spec/signs'
import type { CompanyMapFileMistake } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { MoreButton } from '../../studio/changes/parts'
import { useMapText } from '../../studio/ontology/map-text'

export const LIST = 'flex min-w-0 flex-col'
export const LINE = 'flex min-w-0 flex-col gap-1 border-t border-border py-2.5 first:border-t-0'
export const File = ({ name }: { name: string }) => <bdi className="font-mono text-label-sm wrap-anywhere">{written(name)}</bdi>

export function Mistakes({ mistakes, total, first = 30 }: { mistakes: readonly CompanyMapFileMistake[]; /** There can be more than the service told. */ total: number; /** So many are shown before somebody wants more. */ first?: number }) {
  const t = useMapText()
  const [rows, setRows] = useMoreLines(first)
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-destructive p-3 sm:p-4">
      <ul role="list" className={LIST}>
        {mistakes.slice(0, rows).map(({ file, line, field, message }, at) => (
          <li key={at} className={LINE} data-files-mistake={file}>
            <span className="text-secondary wrap-anywhere"><File name={file} />{line !== null && <> · {t('companyMap.files.line', { line: formatNumber(line) })}</>}{field !== '' && <> · <bdi className="font-mono text-label-sm">{written(field)}</bdi></>}</span>
            <span lang="en" dir="auto" className="wrap-anywhere">{written(message)}</span>
          </li>
        ))}
      </ul>
      {mistakes.length > rows && <MoreButton reading={false} onMore={() => setRows(rows + first)} className="self-start" data-files-more="mistakes">{t('companyMap.model.showMore', { count: mistakes.length - rows, number: formatNumber(mistakes.length - rows) })}</MoreButton>}
      {total > mistakes.length && rows >= mistakes.length && <p className="text-label-sm text-secondary">{t('companyMap.files.moreMistakes', { count: total - mistakes.length, number: formatNumber(total - mistakes.length) })}</p>}
    </div>
  )
}
