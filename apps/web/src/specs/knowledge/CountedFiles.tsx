/**
 * What a new source would copy (SRC-4.2, #902): the files by type, the ones that are left out by reason, what is not found
 * at all, and who will be able to read the copies. Nothing is copied yet.
 */
import { useTranslation } from 'react-i18next'
import type { KnowledgeSourcePreview } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { countedOf, overKey } from './choose-model'
import { sizeWords } from './model'
import { notCopiedKey } from './sources-model'

export function CountedFiles({ preview, locale }: { preview: KnowledgeSourcePreview; locale: string }) {
  const { t } = useTranslation()
  const counted = countedOf(preview)
  const number = (n: number) => formatNumber(n, { locale })
  const { over } = preview.limits
  return (
    <div className="flex min-w-0 flex-col gap-4 text-label-sm" data-counted-files={counted.files}>
      <div className="flex min-w-0 flex-col gap-2">
        <h3 className="text-label font-semibold">{t('specs.knowledge.choose.willCopy', { count: counted.files, number: number(counted.files) })}</h3>
        {counted.files === 0 ? (
          <p>{t('specs.knowledge.choose.nothing')}</p>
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
              {counted.pages > 0 && (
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
        {over && (
          <p className="text-destructive" data-counted-over={over}>
            {t(overKey(over), { files: number(preview.limits.files), size: sizeWords(preview.limits.bytes, locale) })}
          </p>
        )}
      </div>
      {counted.leftOut > 0 && (
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-label font-semibold">{t('specs.knowledge.choose.leftOut', { count: counted.leftOut, number: number(counted.leftOut) })}</h3>
          <ul className="flex flex-col gap-1">
            {preview.leftOut.map((row) => (
              <li key={row.reason} className="flex min-w-0 items-baseline gap-3" data-left-out={row.reason}>
                <span className="min-w-6 shrink-0 font-medium tabular-nums">{number(row.files)}</span>
                <span className="min-w-0">{t(notCopiedKey(row.reason))}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-foreground/70">{t('specs.knowledge.choose.notFound')}</p>
      <p className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2" data-counted-readers="">
        {t(preview.projectId === null ? 'specs.knowledge.choose.readersOrg' : 'specs.knowledge.choose.readersProject')}
      </p>
    </div>
  )
}
