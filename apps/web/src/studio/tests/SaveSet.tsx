/** Any test set as a file (EVA-6): a table for a spreadsheet, or one JSON object in each line. Both can be taken in again. */
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import type { StudioTestSet } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { platform } from '../../shell/platform'
import { spreadsheetSeparator } from '../../specs/spreadsheet'
import { fileNameOf } from '../../specs/demands/model'
import { useStep } from '../release/parts'
import { testsProblem } from './problems'

const FORMS = ['csv', 'lines'] as const

/** `error`: why the last one was not saved, for the page to show below. */
export function useSaveSet(params: { orgId: string; projectId: string }, set: Pick<StudioTestSet, 'id'>): { error: unknown; buttons: JSX.Element } {
  const { t } = useTranslation()
  const { busy, error, run } = useStep(undefined, testsProblem)
  const save = (as: (typeof FORMS)[number]) => void run(as, async () => {
    const query = as === 'csv' && spreadsheetSeparator() !== 'comma' ? { as, separator: ';' as const } : { as }
    const answer = await platform.download('studio.tests.saved', { params: { ...params, setId: set.id }, query })
    saveBlobAs(await answer.blob(), fileNameOf(answer.headers.get('content-disposition'), as === 'csv' ? 'test-set.csv' : 'test-set.jsonl'))
  })
  return {
    error,
    buttons: (
      <>
        {FORMS.map((as) => (
          <SecondaryButton key={as} onClick={() => save(as)} disabled={busy !== null} aria-busy={busy === as} data-save-as={as}>
            <Download aria-hidden="true" className="me-1 inline size-4" />
            {/* both in one place, so that no button moves while somebody presses the next one */}
            <span className="inline-grid">
              <span className={`col-start-1 row-start-1 ${busy === as ? 'invisible' : ''}`}>{t(`studio.tests.saved.as.${as}`)}</span>
              <span className={`col-start-1 row-start-1 ${busy === as ? '' : 'invisible'}`}>{t('studio.tests.saved.saving')}</span>
            </span>
          </SecondaryButton>
        ))}
      </>
    ),
  }
}
