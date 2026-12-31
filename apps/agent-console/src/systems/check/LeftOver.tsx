/** What a check has made and could not take away: how it is called and where it is, so that somebody finds it over there. Only here, and in no report. */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { useTexts } from '../../state/console.tsx'
import type { Act } from '../../ui/act.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { isWeb } from '../../ui/web.ts'
import { isAtWork, type LastCheck, type Look, nameOf } from './words.ts'

export function LeftOver({ app, last, act, onAgain }: { app: AppDescription; last: LastCheck; act: Act<Look>; onAgain(): void }) {
  const texts = useTexts()
  const { t } = texts
  const { left } = last
  return (
    <section aria-labelledby="left" className="space-y-3 rounded-lg border border-destructive/40 bg-destructive-tint px-4 py-4 text-label">
      <h2 id="left" className="text-label-lg font-semibold">
        {t('connections.check.left', { count: left.length })}
      </h2>
      <ul className="divide-y divide-subtle">
        {left.map(({ action, name, at, isForGood, account }, index) => (
          <li key={index} className="space-y-1 py-2 wrap-anywhere">
            <p className="font-medium">{visible(name)}</p>
            <p>
              {t('connections.check.left.of', { action: nameOf(texts, app, { kind: 'action', name: action }), account: visible(account) })}{' '}
              {at === null ? (
                t('connections.check.left.nowhere')
              ) : isWeb(at) ? (
                <a href={at} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                  {visible(at)}
                </a>
              ) : (
                t('connections.check.left.at', { at: visible(at) })
              )}
            </p>
            {isForGood && <p>{t('connections.check.left.forGood')}</p>}
          </li>
        ))}
      </ul>
      {left.some(({ isForGood }) => !isForGood) && !isAtWork(last) && (
        <div className="space-y-3">
          <p>{t('connections.check.left.what')}</p>
          <Button disabled={act.isBusy} onClick={onAgain}>
            {t('connections.check.left.again')}
          </Button>
          {act.trouble}
        </div>
      )}
    </section>
  )
}
