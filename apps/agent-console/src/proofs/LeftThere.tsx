/** What a check has made and could not take away. The names are made up by the check, and somebody finds them there by hand. */
import { useTexts } from '../state/console.tsx'
import { isAtWork } from '../systems/check/words.ts'
import type { Act } from '../ui/act.tsx'
import { Button } from '../ui/Button.tsx'
import { visible } from '../ui/outside.ts'
import type { LastProof, Look } from './words.ts'

export function LeftThere({ last, act, onAgain }: { last: LastProof; act: Act<Look>; onAgain(): void }) {
  const { t } = useTexts()
  const { left } = last
  return (
    <section aria-labelledby="left" className="space-y-3 rounded-lg border border-destructive/40 bg-destructive-tint px-4 py-4 text-label">
      <h2 id="left" className="text-label-lg font-semibold">
        {t('connections.check.left', { count: left.length })}
      </h2>
      <ul className="space-y-1">
        {left.map((name) => (
          <li key={name} className="font-mono text-mono-ui wrap-anywhere">
            {visible(name)}
          </li>
        ))}
      </ul>
      {!isAtWork(last) && (
        <div className="space-y-3">
          <p>{t('proofs.left.what')}</p>
          <Button disabled={act.isBusy} onClick={onAgain}>
            {t('connections.check.left.again')}
          </Button>
          {act.trouble}
        </div>
      )}
    </section>
  )
}
