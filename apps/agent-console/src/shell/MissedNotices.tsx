/** What somebody sent on a page that they have left since, and that was not done, or of which nobody knows it: the page itself cannot say it any more. */
import { useSyncExternalStore } from 'react'
import { ApiError } from '../api/client.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import type { Missed } from '../state/missed.ts'
import { isSame, toSay } from '../state/quiet.ts'
import { Button } from '../ui/Button.tsx'
import { useWasSignedOut, wordsOfError } from '../ui/ErrorNotice.tsx'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'

function Line({ one }: { one: Missed }) {
  const { page, to, why } = one
  const { missed } = useConsole()
  const { t } = useTexts()
  const refused = why instanceof ApiError ? why : null
  const wasSignedOut = useWasSignedOut(refused)
  const close = (): void => {
    // the button goes with it, and the keyboard begins at the page again
    document.querySelector<HTMLElement>('main h1')?.focus()
    missed.set(missed.get().filter((other) => !isSame(one, other)))
  }
  return (
    <Notice kind="bad" title={t(refused ? 'missed.refused' : 'missed.unsure', { page })} data-missed="">
      <p>{t(refused === null ? 'missed.look' : wasSignedOut ? 'shell.error.wasSignedOut' : wordsOfError(refused))}</p>
      {refused?.requestId && !wasSignedOut && <p className="wrap-anywhere text-secondary">{t('shell.error.number', { number: refused.requestId })}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-4">
        <Link to={to} className="underline underline-offset-2">
          {t('missed.back')}
        </Link>
        <Button onClick={close}>{t('missed.close')}</Button>
      </div>
    </Notice>
  )
}

export function MissedNotices() {
  const { missed } = useConsole()
  const all = useSyncExternalStore(missed.subscribe, missed.get, missed.get)
  return (
    <div role="alert" className="flex flex-col gap-2 empty:hidden">
      {toSay(all).map((one) => (
        <Line key={`${one.to} ${one.what} ${one.why.message}`} one={one} />
      ))}
    </div>
  )
}
