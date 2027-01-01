/** Who is told of findings, and how (EVA-8): what reaches this person, what the organisation has fixed for everybody, and the chats that hear of it too. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Users } from 'lucide-react'
import { STUDIO_FINDING_NEWS, type StudioFindingsTold } from '@nexgile/platform-client'
import { LoadingRows } from '../../../shell/LoadingState'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, Problem } from '../../changes/parts'
import { BADGE } from '../../judges/parts'
import { CARD, SECTION_TITLE } from '../../layout'
import { studioFindingsMessagesPath } from '../../paths'
import { digestWhen, NEWS_WORDS, toldOf, waysWords } from './words'

const COLUMNS = ['studio.findings.told.column.what', 'studio.findings.told.column.when', 'studio.findings.told.column.how'] as const

export function ForEverybody() {
  const { t } = useTranslation()
  return <span className={`${BADGE} gap-1 bg-sunken text-secondary`} data-for-everybody=""><Users aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.findings.told.forEverybody')}</span>
}

export function ToldCard({ told, orgSlug, error, reading, onRetry }: { told: StudioFindingsTold | null; orgSlug: string; error: unknown; reading: boolean; onRetry(): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-findings-card="told">
      <h2 id={id} className={SECTION_TITLE}>{t('studio.findings.told.title')}</h2>
      {!told && (error !== null ? <Problem error={error} reading={reading} onRetry={onRetry} /> : <LoadingRows label={t('studio.findings.told.reading')} />)}
      {told && (
        <>
          <table aria-labelledby={id} className="w-full table-fixed border-collapse text-label-sm">
            <thead>
              <tr className="border-b border-border text-secondary">{COLUMNS.map((one) => <th key={one} scope="col" className="py-1.5 pe-3 text-start font-medium last:pe-0">{t(one)}</th>)}</tr>
            </thead>
            <tbody>
              {STUDIO_FINDING_NEWS.map((news) => {
                const one = toldOf(told, news)
                return (
                  <tr key={news} className="border-b border-border align-top last:border-0" data-told={news}>
                    <th scope="row" className="py-2.5 pe-3 text-start font-normal wrap-anywhere">{t(NEWS_WORDS[news].what)}</th>
                    <td className="py-2.5 pe-3 wrap-anywhere">
                      <span className="flex min-w-0 flex-col items-start gap-1">{news === 'digest' ? digestWhen(t, told.mine.digest) : t('studio.findings.told.atOnce')}{one.isFixed && <ForEverybody />}</span>
                    </td>
                    <td dir="auto" className="py-2.5 wrap-anywhere" data-told-ways="">{waysWords(t, one)}{news === 'digest' && (one.inApp || one.email) && <span className="block text-secondary">{t('studio.findings.told.oneMessage')}</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="text-label-sm text-secondary">{t('studio.findings.told.eachChooses')} <ShellLink href={studioFindingsMessagesPath(orgSlug)} className={`${LINK} inline-flex min-h-6 items-center`} data-to-messages="">{t(told.maySet ? 'studio.findings.told.changeAll' : 'studio.findings.told.change')}</ShellLink></p>
        </>
      )}
    </section>
  )
}
