/** "Your area" on the account page: the same four as on the first page, saved when one is picked, and taken back with "None". */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient, WorkArea } from '@nexgile/platform-client'
import { isHandledBySession } from '../shell/errors'
import { platform } from '../shell/platform'
import { sessionStore } from '../shell/session'
import { unexpected, type FirstRunProblem } from './first-run/first-run'
import { WorkAreaField } from './first-run/WorkAreaField'
import { Notice, SecondaryButton } from './page-parts'

export function WorkAreaForm({ initial, client = platform }: { initial: WorkArea | null; client?: Pick<PlatformClient, 'call'> }) {
  const { t } = useTranslation()
  const [area, setArea] = useState(initial)
  const [known, setKnown] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [problem, setProblem] = useState<FirstRunProblem | null>(null)
  if (initial !== known) {
    setKnown(initial)
    setArea(initial)
  }

  const save = async (next: WorkArea | null) => {
    if (busy || next === area) return
    const before = area
    setArea(next)
    setBusy(true)
    setSaved(false)
    setProblem(null)
    try {
      await client.call('me.update', { body: { workArea: next } })
      // Saved either way: a refresh that fails keeps the old session, and the next one has the area
      await sessionStore.refresh().catch(() => {})
      setSaved(true)
    } catch (error) {
      setArea(before)
      if (!isHandledBySession(error)) setProblem(unexpected(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2" data-work-area-form="">
      <WorkAreaField value={area} onChange={next => void save(next)} />
      <div className="flex min-h-9 flex-wrap items-center gap-3">
        {area !== null && <SecondaryButton disabled={busy} onClick={() => void save(null)}>{t('web.workArea.none')}</SecondaryButton>}
        <span role="status" data-press-result="" className="text-label-sm text-foreground/70">{saved ? t('web.workArea.saved') : ''}</span>
      </div>
      {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
    </div>
  )
}
