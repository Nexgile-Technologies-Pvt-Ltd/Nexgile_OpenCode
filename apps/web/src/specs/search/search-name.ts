/**
 * What the search is called (EAS-5): with `specs.full_depth` it finds the text inside files, messages, comments and code too, so
 * its field and its button say so. "Search Specs" above a list of files made people doubt that it looks into these files.
 */
import { useTranslation } from 'react-i18next'
import { useSetFlag } from '../../shell/flags'

export function useSearchName(orgId: string): string {
  const { t } = useTranslation()
  return useSetFlag('specs.full_depth', orgId) ? t('specs.search.box.everything') : t('specs.search.box.label')
}
