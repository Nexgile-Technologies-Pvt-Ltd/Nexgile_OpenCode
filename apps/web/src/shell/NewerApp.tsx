/** "The app was updated", over a page that was opened before the update and cannot read what the server answers now (`newer-app.ts`). */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hasWordsToLose, loadAgain } from './new-build'
import { answerNotRead, closeNewerApp, useNewerApp } from './newer-app'
import { onUnreadAnswer } from './unread-answers'

export function NewerApp({ onReload = loadAgain }: { onReload?: () => void }) {
  const { t } = useTranslation()
  const isShown = useNewerApp()
  useEffect(() => {
    onUnreadAnswer(() => void answerNotRead())
    return () => onUnreadAnswer(null)
  }, [])
  const [hasWords, setHasWords] = useState(false)
  useEffect(() => {
    if (!isShown) return
    const look = () => setHasWords(hasWordsToLose())
    look()
    document.addEventListener('input', look)
    return () => document.removeEventListener('input', look)
  }, [isShown])
  if (!isShown) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 top-14 z-50 flex justify-center px-4" data-newer-app="">
      <div role="alert" className="pointer-events-auto flex max-w-md flex-col items-center gap-2 rounded-lg border border-border bg-background px-4 py-3 text-center shadow-elev-2">
        <p className="text-label font-semibold text-foreground">{t('web.shell.crash.newBuildTitle')}</p>
        <p className="text-label-sm text-foreground/75">{t(hasWords ? 'web.shell.newer.words' : 'web.shell.newer.text')}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button type="button" onClick={onReload} className="rounded-md bg-accent-solid px-3 py-1 text-label font-medium text-on-accent">{t('web.shell.crash.reload')}</button>
          <button type="button" onClick={closeNewerApp} className="rounded-md border border-border px-3 py-1 text-label font-medium text-foreground">{t('common.close')}</button>
        </div>
      </div>
    </div>
  )
}
