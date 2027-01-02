/** The record of what was asked of a database (WIS-4): whoever looks after it sees all questions, everybody else their own. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollText } from 'lucide-react'
import { DATA_LIMITS, DATA_QUESTION_STATES, type DataConnection, type DataQuestion, type DataQuestionState } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { chatPath } from '../../home/waiting-words'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useSettled } from '../../settings/components/use-settled'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { FIELD } from '../looks'
import { useRows } from '../use-rows'
import { NotRead } from './parts'
import { Questions } from './Questions'

const REREAD_MS = 20_000
/** While one of them runs or waits for its turn. */
const REREAD_SOON_MS = 3_000

export function RecordCard({ connection }: { connection: DataConnection }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const { id: connectionId, may: { manage } } = connection
  const [text, setText] = useState('')
  const query = useSettled(text.trim(), 250)
  const [state, setState] = useState<DataQuestionState | ''>('')
  const rows = useRows<DataQuestion>(
    JSON.stringify([connectionId, query, state]), (page, signal) => platform.call('data.questions', { params: { orgId, connectionId }, query: { ...page, ...(query && { query }), ...(state && { state }) } }, { signal }), ({ id }) => id,
  )
  usePeriodicRefresh(() => { if (!rows.reading) rows.again() }, rows.items?.some((one) => one.state === 'running') ? REREAD_SOON_MS : REREAD_MS)
  const isFiltered = query !== '' || state !== ''
  const isEmpty = rows.items?.length === 0
  return (
    <SettingsCard id="data-record" title={t('web.data.record.title')} icon={ScrollText} subtitle={t(manage ? 'web.data.record.about' : 'web.data.record.aboutAsker', { days: DATA_LIMITS.questionsKeptDays })}>
      {(!isEmpty || isFiltered) && rows.items !== null && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ListSearch label={t('web.data.record.search')} value={text} onChange={setText} />
          <select aria-label={t('web.data.record.end')} value={state} onChange={({ target }) => setState(target.value as DataQuestionState | '')} className={`${FIELD} h-9 max-sm:h-11 max-w-full`} data-end-filter="">
            <option value="">{t('web.data.record.every')}</option>
            {DATA_QUESTION_STATES.map((one) => <option key={one} value={one}>{t(`web.data.record.state.${one}`)}</option>)}
          </select>
        </div>
      )}
      {rows.error !== null && <NotRead error={rows.error} reading={rows.reading} onRetry={rows.again} />}
      {rows.items === null && rows.error === null && <p role="status" className="text-label text-secondary">{t('web.data.reading')}</p>}
      {isEmpty && <ListEmpty icon={ScrollText} title={t(isFiltered ? 'web.data.record.noneFound' : 'web.data.record.none')}>{isFiltered ? null : t('web.data.record.noneAbout')}</ListEmpty>}
      {rows.items !== null && !isEmpty && (
        <div className={rows.isOther ? 'opacity-60' : ''} aria-busy={rows.isOther || undefined}>
          <Questions orgId={orgId} items={rows.items} isWithPeople={manage} chatPath={({ workspace, sessionId }) => (workspace === null ? null : chatPath(slug, { workspaceId: workspace.id, runnerProjectId: null, sessionId }))} />
        </div>
      )}
      {rows.moreError !== null && <NotRead error={rows.moreError} reading={rows.reading} onRetry={rows.more} />}
      {rows.isMore && <SecondaryButton className="self-start" disabled={rows.reading} onClick={rows.more} data-more-questions="">{t('web.data.record.more', { number: formatNumber(rows.items?.length ?? 0) })}</SecondaryButton>}
    </SettingsCard>
  )
}
