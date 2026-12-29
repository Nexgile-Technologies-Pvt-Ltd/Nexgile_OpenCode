/**
 * Two people have the same form open, and it is sent whole. Whoever saves second is refused (409 `version_conflict`): the page
 * behind the form reads again, and the form says what the other one saved. The next save replaces it, by somebody who knows.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice } from '../../pages/page-parts'
import { codeOf } from '../../shell/errors'

/** What such a form says, before the page has read what is there now. */
export const CHANGED_MEANWHILE = { key: 'specs.meanwhile.changed', stale: true } as const

/**
 * What a form says it was opened with, so that the server can tell that somebody was faster. `live` is what the page shows now:
 * the form goes on from there once its person was told.
 */
export function useOpenedWith<T>(live: T) {
  const [opened] = useState(live)
  const [isTold, setIsTold] = useState(false)
  const send = async <R,>(call: (seen: T) => Promise<R>): Promise<R> => {
    try {
      return await call(isTold ? live : opened)
    } catch (error) {
      if (codeOf(error) === 'version_conflict') setIsTold(true)
      throw error
    }
  }
  return { send, isTold }
}

/** What stands there now, as the other person saved it; without `children` they took back what was there. */
export function SavedMeanwhile({ by, children }: { by?: string | null; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div data-saved-meanwhile="">
      <Notice tone="info">
        {children ? (
          <>
            <p>{by ? t('specs.meanwhile.nowBy', { name: by }) : t('specs.meanwhile.now')}</p>
            <div dir="auto" className="my-1 max-h-40 overflow-y-auto whitespace-pre-wrap font-medium wrap-anywhere">{children}</div>
            <p>{t('specs.meanwhile.replace')}</p>
          </>
        ) : (
          <p>{t('specs.meanwhile.takenBack')}</p>
        )}
      </Notice>
    </div>
  )
}
