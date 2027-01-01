/** What was not done of what somebody sent before they went on to another page, over the page that they see now. It comes with a start: when the line is gone, nothing else could be loaded. */
import { useEffect, useSyncExternalStore } from 'react'
import { useConsole, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { errorText } from '../ui/ErrorNotice.tsx'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'

export function LeftBehind() {
  const { left, address } = useConsole()
  const { t } = useTexts()
  const all = useSyncExternalStore(left.subscribe, () => left.all, () => left.all)
  const place = useSyncExternalStore(address.subscribe, address.get, address.get)
  // there the page itself shows what holds now
  useEffect(() => {
    for (const one of left.all) if (`/${one.to}` === address.here()) left.drop(one.id)
  }, [place])
  return (
    <div role="alert" className="empty:hidden">
      {all.length > 0 && (
        <ul className="grid gap-2">
          {all.map(({ id, title, to, error }) => (
            <li key={id}>
              <Notice kind="bad" titleId={`left-${id}`} title={t(error ? 'shell.left.refused' : 'shell.left.unsure', { page: title })} data-left-behind="">
                {error && <p>{t(errorText(error))}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <Link to={to} aria-describedby={`left-${id}`} className="font-medium underline underline-offset-2">
                    {t('shell.left.back')}
                  </Link>
                  <Button
                    aria-describedby={`left-${id}`}
                    onClick={() => {
                      left.drop(id)
                      // the button that had the focus is gone
                      document.querySelector<HTMLElement>('main')?.focus()
                    }}
                  >
                    {t('shell.left.close')}
                  </Button>
                </div>
              </Notice>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
