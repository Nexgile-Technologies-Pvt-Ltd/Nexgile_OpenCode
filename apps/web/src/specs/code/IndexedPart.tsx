/**
 * RPO-6: how much of a large repository the code search holds, when there is not room for all of its files: "42,000 of
 * 90,000 files, chosen by area", with the folders that come first, each with its files. The Design page's Code coverage
 * panel and the workspaces' Code index dialog show the same list. Folder names come from the repository: they are React
 * text, never HTML.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeIndexArea, RepositoryCoverage } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useWhoCan } from '../components/only-read'
import { ShellLink } from '../components/parts'

/** Folders shown before **Show more folders**. */
export const AREA_ROWS = 6

/** What a row says of its files: a string's key with its values. */
export function areaPhrase({ files, indexed }: Pick<CodeIndexArea, 'files' | 'indexed'>): { key: string; values: Record<string, string | number> } {
  const values = { count: files, files: formatNumber(files), indexed: formatNumber(indexed) }
  if (files === 0) return { key: 'specs.codeAreas.noFiles', values }
  return { key: indexed < files ? 'specs.codeAreas.someIndexed' : 'specs.codeAreas.allIndexed', values }
}

/** The folders that come first, in their order; `labelledBy` is the sentence above them. */
export function AreaList({ areas, labelledBy }: { areas: readonly CodeIndexArea[]; labelledBy: string }) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  const more = areas.length - AREA_ROWS
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <ul aria-labelledby={labelledBy} className="flex w-full min-w-0 list-disc flex-col gap-1 pl-5 text-label-sm" data-indexed-areas={areas.length}>
        {(all ? areas : areas.slice(0, AREA_ROWS)).map(area => {
          const { key, values } = areaPhrase(area)
          return (
            <li key={`${area.open}:${area.folder}`} className="min-w-0 break-words" data-indexed-area={area.folder} data-indexed-area-files={`${area.indexed}/${area.files}`}>
              <span className="break-all font-mono">{area.folder}</span>: {t(key, values)}
              {area.open && ` ${t('specs.codeAreas.open')}`}
            </li>
          )
        })}
      </ul>
      {more > 0 && (
        <button type="button" aria-expanded={all} className="text-label-sm text-accent underline underline-offset-2 hover:no-underline" onClick={() => setAll(v => !v)} data-indexed-areas-more="">
          {all ? t('specs.codeAreas.less') : t('specs.codeAreas.more', { count: more, folders: formatNumber(more) })}
        </button>
      )}
    </div>
  )
}

/** The part of a repository's coverage that says so. `chooseHref`: the setting, for whoever may change it. */
export function PartlyIndexed({ part, chooseHref }: { part: NonNullable<RepositoryCoverage['partlyIndexed']>; chooseHref: string | null }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const byArea = part.areas.length > 0
  const values = { files: formatNumber(part.files), total: part.total === null ? '' : formatNumber(part.total) }
  const key = part.total === null ? (byArea ? 'specs.codeAreas.searchAreasOnly' : 'specs.codeAreas.searchRootOnly') : byArea ? 'specs.codeAreas.searchAreas' : 'specs.codeAreas.searchRoot'
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-sunken p-3 text-label-sm" data-coverage-partly-indexed={`${part.files}/${part.total ?? ''}`}>
      <p id={id}>{t(key, values)}</p>
      {byArea && <AreaList areas={part.areas} labelledBy={id} />}
      <p className="text-foreground/70">
        {t('specs.codeAreas.rest')}{!byArea && chooseHref === null ? ` ${who('specs.codeAreas.whoCan')}` : ''}
      </p>
      {chooseHref !== null && <ShellLink href={chooseHref} className="w-fit font-medium text-accent underline underline-offset-4">{t('specs.codeAreas.choose')}</ShellLink>}
    </div>
  )
}
