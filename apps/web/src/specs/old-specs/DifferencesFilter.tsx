/** OLD-4: to find some of many differences: by words of the question, of both sides and of the files, and by the document of today they are about. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { OLD_SPEC_DIFFERENCE_LIMITS, type OldSpecDifferences, type OldSpecDifferenceState } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useTypedSearch } from '../../shell/use-typed-search'
import { LineSearch } from '../components/ListSearch'
import { SPECS_FILTER_SELECT, SPECS_LINK_ACTION } from '../components/specs-styles'

export interface DifferencesFilterState {
  words: string | null
  /** Of today: its id, or `none`. */
  document: string | null
  set(next: { words?: string | null; document?: string | null }): void
  /** Another state of the same kind, with the same words. */
  hrefOf(state: OldSpecDifferenceState): string
}

export function DifferencesFilter({ filter, documents, found }: { filter: DifferencesFilterState; documents: OldSpecDifferences['documents']; /** Null: nothing is looked for, or it is read. */ found: number | null }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  const [words, setWords] = useTypedSearch(filter.words ?? '', (typed) => filter.set({ words: typed || null }))
  const isKnown = filter.document === null || documents.some((d) => (d.document?.id ?? 'none') === filter.document)
  const nameOf = ({ document: d }: OldSpecDifferences['documents'][number]) => (d === null ? t('specs.oldSpecs.difference.filter.noDocument') : [d.specTitle, d.title].filter(Boolean).join(', '))
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2" data-old-differences-filter="">
      <LineSearch
        id={`${id}-words`}
        label={t('specs.oldSpecs.difference.filter.search')}
        placeholder={t('specs.oldSpecs.difference.filter.search')}
        value={words}
        maxLength={OLD_SPEC_DIFFERENCE_LIMITS.search}
        autoComplete="off"
        onChange={(event) => setWords(event.target.value)}
        data-old-differences-search=""
      />
      {(documents.length > 1 || filter.document !== null) && (
        <select
          aria-label={t('specs.oldSpecs.difference.filter.document')}
          className={`${SPECS_FILTER_SELECT} max-w-full sm:max-w-72 max-sm:h-11 pointer-coarse:h-11`}
          value={filter.document ?? ''}
          onChange={(event) => filter.set({ document: event.target.value || null })}
          data-old-differences-document=""
        >
          <option value="">{t('specs.oldSpecs.difference.filter.allDocuments')}</option>
          {!isKnown && <option value={filter.document!}>{t('specs.oldSpecs.difference.filter.otherDocument')}</option>}
          {documents.map((d) => (
            <option key={d.document?.id ?? 'none'} value={d.document?.id ?? 'none'}>{t('specs.oldSpecs.verdict.count', { verdict: nameOf(d), number: formatNumber(d.count, { locale }) })}</option>
          ))}
        </select>
      )}
      <p role="status" className="min-w-0 text-label-sm text-foreground/70 empty:hidden" data-old-differences-found={found ?? ''}>{found === null ? '' : t('specs.oldSpecs.difference.filter.found', { count: found, number: formatNumber(found, { locale }) })}</p>
      {(filter.words !== null || filter.document !== null) && (
        <button type="button" className={`${SPECS_LINK_ACTION} min-h-9 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11`} onClick={() => { setWords(''); filter.set({ words: null, document: null }) }} data-old-differences-clear="">{t('specs.oldSpecs.difference.filter.clear')}</button>
      )}
    </div>
  )
}
