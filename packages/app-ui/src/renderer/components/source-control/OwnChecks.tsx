/**
 * #2305: what the repository does by itself around a commit, a push, a pull or a change of branch (its Git hooks). It may take minutes, of
 * which Git says nothing: after a few seconds the pane says what happens, with a way to stop it. What a check said stays in the pane until the
 * next try, because it is often longer than a notice can hold.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import type { HookEnd, HookStop } from '@nexgile/shared/git/hook-words'
import { Button } from '@/components/ui/button'
import { Spinner } from '@nexgile/ui'
import type { SourceControlOperation } from './use-source-control'

/** What runs such checks, and can be stopped. */
const WITH_CHECKS: ReadonlySet<SourceControlOperation> = new Set(['commit', 'branch', 'pull', 'push', 'sync'])
/** Most are over before; a line that comes and goes in between would only be in the way. */
export const SAY_AFTER_MS = 4_000

const ENDED: Record<HookEnd, string> = {
  refused: 'sourceControl.checks.refused',
  time: 'sourceControl.checks.tookTooLong',
  stopped: 'sourceControl.checks.stopped',
  after: 'sourceControl.checks.failedAfterwards',
}

export function OwnChecks({ busy, said, onStop, onClose }: { busy: SourceControlOperation | null; said: HookStop | null; onStop: () => Promise<unknown>; onClose: () => void }) {
  const { t } = useTranslation()
  const isStoppable = busy !== null && WITH_CHECKS.has(busy)
  const [isLong, setIsLong] = React.useState(false)
  const [isStopping, setIsStopping] = React.useState(false)
  React.useEffect(() => {
    setIsLong(false)
    setIsStopping(false)
    if (!isStoppable) return
    const timer = window.setTimeout(() => setIsLong(true), SAY_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [isStoppable, busy])

  if (isStoppable && isLong) {
    return (
      <div className="flex shrink-0 items-center gap-2 border-b border-subtle px-3 py-2" data-testid="own-checks-running">
        <Spinner className="text-label-sm" />
        <p role="status" className="min-w-0 flex-1 text-label-sm text-secondary">{t('sourceControl.checks.running')}</p>
        <Button variant="secondary" size="sm" disabled={isStopping} onClick={() => { setIsStopping(true); void onStop().catch(() => setIsStopping(false)) }}>
          {t('sourceControl.checks.stop')}
        </Button>
      </div>
    )
  }
  if (!said || busy) return null
  return (
    <div className="shrink-0 border-b border-subtle px-3 py-2" data-testid="own-checks-said">
      <div className="flex items-start gap-2">
        <p role="alert" className="min-w-0 flex-1 text-label-sm text-foreground">{t(ENDED[said.end], { check: said.hook ?? t('sourceControl.checks.gitHook') })}</p>
        <Button variant="ghost" size="icon-sm" className="-mr-1 -mt-1" aria-label={t('common.close')} onClick={onClose}><X /></Button>
      </div>
      {said.output && (
        <pre tabIndex={0} aria-label={t('sourceControl.checks.output')} className="mt-1.5 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md bg-fill-hover px-2.5 py-2 font-mono text-label-sm focus:outline-none focus-visible:ring-1 focus-visible:ring-accent">{said.output}</pre>
      )}
    </div>
  )
}
