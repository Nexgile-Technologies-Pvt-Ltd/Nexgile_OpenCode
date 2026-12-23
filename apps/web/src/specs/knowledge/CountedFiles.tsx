/**
 * What a source would copy (SRC-4.2, #902; SRC-3.2, #899): the files by type, the ones that are left out by reason, what is
 * not found at all, and who will be able to read the copies. Nothing is copied yet. In SharePoint, which says the size of
 * every file, the total comes first: "4,000 files, 3.1 GB, 120 left out".
 */
import { useTranslation } from 'react-i18next'
import type { KnowledgeSourcePreview } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { countedOf, overKey, systemKey } from './choose-model'
import { copiedByGroup, leftOutWords, saysNoSize, totalWords } from './counted-model'
import { groupKey } from './filters-model'
import { sizeWords } from './model'
import { deleteAfterKey } from './removal-model'

/** `deleteAfter`: the rule of the source, when it has one (SRC-19): what is left out now counts as gone there. */
export function CountedFiles({ preview, locale, deleteAfter = null }: { preview: KnowledgeSourcePreview; locale: string; deleteAfter?: number | null }) {
  const { t } = useTranslation()
  const counted = countedOf(preview)
  const number = (n: number) => formatNumber(n, { locale })
  const { over } = preview.limits
  const inSharePoint = 'place' in preview.choice
  const noSize = saysNoSize(preview)
  return (
    <div className="flex min-w-0 flex-col gap-4 text-label-sm" data-counted-files={counted.files}>
      {inSharePoint && (
        <p className="text-label-lg font-semibold wrap-anywhere" data-counted-total="">
          {totalWords(preview, t, locale)}
        </p>
      )}
      <div className="flex min-w-0 flex-col gap-2">
        <h3 className="text-label font-semibold">{t('specs.knowledge.choose.willCopy', { count: counted.files, number: number(counted.files) })}</h3>
        {counted.files === 0 ? (
          <p>{t(preview.first ? 'specs.knowledge.choose.nothing' : 'specs.knowledge.choose.nothingChange')}</p>
        ) : (
          <table className="w-full border-collapse text-start">
            <thead>
              <tr className="border-b border-border text-foreground/70">
                <th scope="col" className="py-1.5 pe-3 text-start font-medium">{t('specs.knowledge.choose.column.what')}</th>
                <th scope="col" className="py-1.5 pe-3 text-end font-medium">{t('specs.knowledge.choose.column.files')}</th>
                <th scope="col" className="py-1.5 text-end font-medium">{t('specs.knowledge.choose.column.size')}</th>
              </tr>
            </thead>
            <tbody>
              {inSharePoint &&
                copiedByGroup(preview).map((row) => (
                  <tr key={row.id} className="border-b border-border" data-counted={row.id}>
                    <th scope="row" className="py-1.5 pe-3 text-start font-normal wrap-anywhere">{t(groupKey(row.id))}</th>
                    <td className="py-1.5 pe-3 text-end tabular-nums">{number(row.files)}</td>
                    <td className="py-1.5 text-end tabular-nums">{noSize ? '–' : sizeWords(row.bytes, locale)}</td>
                  </tr>
                ))}
              {!inSharePoint && counted.pages > 0 && (
                <tr className="border-b border-border" data-counted="pages">
                  <th scope="row" className="py-1.5 pe-3 text-start font-normal">{t('specs.knowledge.choose.pages')}</th>
                  <td className="py-1.5 pe-3 text-end tabular-nums">{number(counted.pages)}</td>
                  {/* Confluence says no size of a page */}
                  <td className="py-1.5 text-end">–</td>
                </tr>
              )}
              {counted.attached.map((row) => (
                <tr key={row.type} className="border-b border-border" data-counted={row.type}>
                  <th scope="row" className="py-1.5 pe-3 text-start font-normal wrap-anywhere">{t('specs.knowledge.choose.attached', { type: row.type })}</th>
                  <td className="py-1.5 pe-3 text-end tabular-nums">{number(row.files)}</td>
                  <td className="py-1.5 text-end tabular-nums">{sizeWords(row.bytes, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {inSharePoint && preview.sizeUnknown > 0 && (
          <p className="text-foreground/70">{noSize ? t('specs.knowledge.places.count.noSize') : t('specs.knowledge.places.count.sizeUnknown', { count: preview.sizeUnknown, number: number(preview.sizeUnknown) })}</p>
        )}
        {over && (
          <p className="text-destructive" data-counted-over={over}>
            {t(overKey(over, preview.choice), { files: number(preview.limits.files), size: sizeWords(preview.limits.bytes, locale), found: over === 'bytes' ? sizeWords(preview.wouldHold.bytes, locale) : number(preview.wouldHold.files) })}
          </p>
        )}
      </div>
      {counted.leftOut > 0 && (
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-label font-semibold">{t('specs.knowledge.choose.leftOut', { count: counted.leftOut, number: number(counted.leftOut) })}</h3>
          <ul className="flex flex-col gap-1">
            {preview.leftOut.map((row) => (
              <li key={`${row.reason}:${row.kind}:${row.maxBytes}`} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5" data-left-out={row.reason} data-left-out-files={row.files}>
                <span className="min-w-0 wrap-anywhere">{leftOutWords(row, t, locale)}</span>
                {row.bytes > 0 && <span className="shrink-0 tabular-nums text-foreground/70">{sizeWords(row.bytes, locale)}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {preview.gone > 0 && <p data-counted-gone={preview.gone}>{t(deleteAfter === null ? 'specs.knowledge.places.count.gone' : 'specs.knowledge.removal.countGone', { count: preview.gone, number: number(preview.gone) })}{deleteAfter !== null && ` ${t(deleteAfterKey(deleteAfter, 'line'), { count: deleteAfter })}`}</p>}
      {!inSharePoint && <p className="text-foreground/70">{t('specs.knowledge.choose.notFound')}</p>}
      {!preview.first && <p>{t('specs.knowledge.choose.beforeChange')}</p>}
      <p className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2" data-counted-readers="">
        {t(preview.projectId === null ? 'specs.knowledge.choose.readersOrg' : 'specs.knowledge.choose.readersProject', { system: t(systemKey(preview.choice)) })}
      </p>
    </div>
  )
}
