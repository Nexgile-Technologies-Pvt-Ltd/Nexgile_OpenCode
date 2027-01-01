/** What a Runtime is doing for a page about tables (DAT-4), while it does it and when it did not work. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { LoadingStatus } from '../../../shell/LoadingState'
import { SaidHere } from '../../changes/parts'
import { CARD } from '../../layout'
import { Problem } from '../parts'
import { databaseProblem } from './database-words'
import { isOver, type WorkSnapshot, type WorkStore } from './work-store'

/** How far a work is, and what went wrong with it. Nothing about one that ended well. */
export function Working({ snapshot, store, isDraft = false, children }: { snapshot: WorkSnapshot | null; store: WorkStore; isDraft?: boolean; children?: ReactNode }) {
  const { t } = useTranslation()
  if (snapshot === null) return null
  const { work, asking, stopping, error } = snapshot
  const isGoing = work !== null && !isOver(work)
  return (
    <div className={isDraft && (isGoing || work?.state === 'failed') ? CARD : 'contents'} data-work={work?.state ?? (asking ? 'asking' : 'none')}>
      <SaidHere isResult>
        {asking && <LoadingStatus>{t('studio.map.questions.work.asking')}</LoadingStatus>}
        {isGoing && <LoadingStatus>{t(work.state === 'waiting' ? 'studio.map.questions.work.waiting' : `studio.map.questions.work.${work.do}`, { runtime: work.runtime })}</LoadingStatus>}
        {work?.state === 'stopped' && <p>{t('studio.map.questions.work.stopped')}</p>}
        {children}
      </SaidHere>
      {isGoing && <div><SecondaryButton disabled={stopping} onClick={() => void store.stop()} data-work-stop="">{t(stopping ? 'studio.map.questions.work.stopping' : 'studio.map.questions.work.stop')}</SecondaryButton></div>}
      {work?.state === 'failed' && <Notice><span className="wrap-anywhere" data-work-failed="">{t('studio.map.questions.work.failed')} {written(work.message ?? '')}</span></Notice>}
      {!isDraft && <Problem error={error} problemOf={databaseProblem} />}
      {isDraft && work !== null && <Problem error={error} problemOf={databaseProblem} onRetry={() => store.again(work.id)} />}
    </div>
  )
}
