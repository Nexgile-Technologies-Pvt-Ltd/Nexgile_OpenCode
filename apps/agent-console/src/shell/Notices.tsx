/** What is said over every page: the Runtime does not answer, or there is a new version. That the session is over says `SignedOutDialog.tsx`. */
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react'
import { withLateTexts } from '../i18n/index.ts'
import { useConnection, useConsole, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { Notice } from '../ui/Notice.tsx'
import { clockIn } from '../ui/time.ts'
import { Said, useHeard } from '../ui/Voice.tsx'

/** `children`: what went wrong in the frame itself. */
export function Notices({ children }: { children?: ReactNode }) {
  const { t, language } = useTexts()
  const { awaySince, isOldPage } = useConnection()
  /** Whoever sees the page sees that the first sentence is gone. */
  const wasAway = useRef(false)
  wasAway.current ||= awaySince !== null
  useHeard(() => (awaySince === null && wasAway.current ? t('shell.back') : ''), { isAside: true })
  return (
    <div className="flex flex-col gap-2 px-4 has-[>*>*]:pt-3">
      <Said when="away" isAside className="empty:hidden">
        {awaySince !== null && (
          <Notice kind="bad" title={t('shell.away', { time: clockIn(language, awaySince) })}>
            <p>{t('shell.away.more')}</p>
          </Notice>
        )}
      </Said>
      <Said isAside className="empty:hidden">
        {isOldPage && (
          <Notice title={t('shell.newVersion')}>
            <p className="mb-2">{t('shell.newVersion.more')}</p>
            <Button onClick={() => location.reload()}>{t('shell.reload')}</Button>
          </Notice>
        )}
      </Said>
      <div role="alert" className="empty:hidden">
        {children}
      </div>
      <Missed />
    </div>
  )
}

/** What was refused after its person had left the page. It hardly ever happens, so its words come when there is something to say, or when the Runtime is back. */
function Missed() {
  const { missed, connection } = useConsole()
  const isWanted = useSyncExternalStore(missed.subscribe, missed.get, missed.get).length > 0
  const [Lines, setLines] = useState<ComponentType | null>(null)
  const isMissing = isWanted && Lines === null
  useEffect(() => {
    if (!isMissing) return
    const load = (): void => void withLateTexts(import('./MissedNotices.tsx'), 'connections.check', 'guard', 'missed').then(({ MissedNotices }) => setLines(() => MissedNotices), () => undefined)
    load()
    return connection.onBack(load)
  }, [isMissing, connection])
  return Lines && <Lines />
}
