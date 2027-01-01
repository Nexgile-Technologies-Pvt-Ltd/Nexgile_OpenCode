/**
 * What a build printed (MCH-3), while it runs and after it: read page by page behind the last line that is there, every two seconds while the build
 * goes on. The machine masks every secret before a line leaves it. Whoever reads further up stays there; at its end the log follows what comes.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { EnvironmentBuildView, EnvironmentBuildDetails } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import { LoadFailed } from '../components/LoadFailed'
import { firstLine, logText, type LogLine } from './environments-model'

export const LOG_WAIT_MS = 2_000
/** Lines one answer has, and how many of them are read without asking: a build may have printed very much. */
export const LOG_PAGE = 2_000
export const LOG_PAGES_AT_ONCE = 5

export function BuildLog({ orgId, environmentId, build, steps, step, onStep }: {
  orgId: string
  environmentId: string
  build: EnvironmentBuildView
  steps: EnvironmentBuildDetails['steps']
  /** Only the lines of this step; null: all of them. */
  step: number | null
  onStep(step: number | null): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [lines, setLines] = useState<readonly LogLine[]>([])
  const [state, setState] = useState<'reading' | 'waits' | 'ended' | 'paused'>('reading')
  const [error, setError] = useState<unknown>(null)
  const [round, setRound] = useState(0)
  const after = useRef(0)

  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let pages = 0
    const read = async () => {
      try {
        const answer = await platform.call('environments.builds.log', { params: { orgId, environmentId, number: build.number }, query: { after: after.current, limit: LOG_PAGE } })
        if (!live) return
        after.current = answer.after
        if (answer.lines.length > 0) setLines(before => [...before, ...answer.lines])
        if (answer.more) {
          pages += 1
          if (pages >= LOG_PAGES_AT_ONCE) return setState('paused')
          return void read()
        }
        if (answer.ended) return setState('ended')
        pages = 0
        setState('waits')
        timer = setTimeout(() => void read(), LOG_WAIT_MS)
      } catch (failed) {
        if (live) setError(failed)
      }
    }
    void read()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [orgId, environmentId, build.number, round])
  const again = () => {
    setError(null)
    setState('reading')
    setRound(n => n + 1)
  }

  const text = useMemo(() => logText(lines, steps, step), [lines, steps, step])
  const box = useRef<HTMLPreElement>(null)
  const atEnd = useRef(true)
  useEffect(() => {
    if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight
  }, [text])

  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2" data-build-log={state}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${id}-title`} className="text-label font-semibold">{t('web.settings.environments.log')}</h3>
        <label className="flex min-w-0 items-center gap-2 text-label-sm">
          <span className="text-secondary">{t('web.settings.environments.logOf')}</span>
          <select
            value={step === null ? '' : String(step)}
            onChange={(event) => {
              atEnd.current = true
              onStep(event.target.value === '' ? null : Number(event.target.value))
            }}
            className="h-8 min-w-0 max-w-64 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm"
          >
            <option value="">{t('web.settings.environments.logAll')}</option>
            {steps.map((s, index) => <option key={index} value={index}>{firstLine(s.label)}</option>)}
          </select>
        </label>
      </div>
      <pre
        ref={box}
        role="log"
        aria-live="off"
        tabIndex={0}
        aria-labelledby={`${id}-title`}
        onScroll={(event) => {
          const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
          atEnd.current = scrollHeight - scrollTop - clientHeight < 24
        }}
        className="max-h-[28rem] min-h-24 overflow-auto rounded-md border border-border bg-sunken p-3 font-mono text-caption whitespace-pre-wrap [overflow-wrap:anywhere]"
      >
        {text || t(state === 'ended' ? 'web.settings.environments.logNothing' : 'web.settings.environments.logWaits')}
      </pre>
      {error !== null && <LoadFailed error={error} onRetry={again} name="environment-log" />}
      {state === 'paused' && error === null && <div><SecondaryButton className="!text-label-sm" onClick={again}>{t('web.settings.environments.logMore')}</SecondaryButton></div>}
    </section>
  )
}
