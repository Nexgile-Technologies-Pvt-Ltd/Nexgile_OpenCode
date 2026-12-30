/** What the picture of a workflow says about a step that works on a computer (SBX-4) or on a workbench (TOL-4): what stands there in the newest try, while the try runs too, with the ways to watch it and to stop it. */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Square } from 'lucide-react'
import type { TryStep } from '@nexgile/agent-spec/studio-link'
import type { StepMarks } from '@nexgile/agent-picture'
import { formatDateTime } from '../../format'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { useRead } from '../changes/use-read'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { studioProjectPath } from '../paths'
import { firstRoundOf, newestTry } from '../reshape/last-values'
import { ComputerBox } from '../try/Computer'
import { WorkbenchBox } from '../try/Workbench'
import { queryOf } from '../try/place'
import { TryStore, type TrySnapshot } from '../try/try-store'
import type { ScoredHere } from './ScoreMarks'

const NOTHING: TrySnapshot = { seen: null, error: null }

/** For `WorkflowCanvas`. Undefined: nothing. `mayStop`: this person may stop a try. */
export function useComputerMarks({ client, projectId, workflow, picture, mayStop }: Omit<ScoredHere, 'model'> & { mayStop: boolean }): StepMarks | undefined {
  const { t } = useTranslation()
  const { slug, orgId } = useCurrentOrg()
  const isOn = useGap('sbx', orgId)
  const wanted = isOn && workflow !== undefined && picture.steps.some(({ known }) => known === 'computer' || known === 'workbench') ? workflow : null
  const read = useCallback((signal: AbortSignal) => newestTry(client, { orgId, projectId }, wanted!, signal, { alsoRunning: true }), [client, orgId, projectId, wanted])
  const { value: last } = useRead(wanted === null ? null : read)
  const tryId = last?.id ?? null
  // it asks for what is new until the try is over, as the page of the try does
  const store = useMemo(() => (tryId === null ? null : new TryStore({ client, params: { orgId, projectId } }, tryId)), [client, orgId, projectId, tryId])
  const [{ seen }, setSnapshot] = useState(NOTHING)
  useEffect(() => {
    if (store === null) return setSnapshot(NOTHING)
    const leave = store.subscribe(() => setSnapshot(store.getSnapshot()))
    const stop = store.start()
    return () => {
      leave()
      stop()
    }
  }, [store])
  return useMemo(() => {
    if (wanted === null) return undefined
    const steps = new Map<string, TryStep>()
    for (const step of seen?.steps ?? []) {
      const id = firstRoundOf(step.key)
      if (id !== undefined && (step.computer || step.workbench)) steps.set(id, step)
    }
    return {
      wordOf: () => null,
      about: (step) => {
        const done = step.known === 'computer' || step.known === 'workbench' ? steps.get(step.id) : undefined
        if (!done || !seen) return null
        const isRunning = seen.try.state === 'running'
        const watch = studioProjectPath(slug, projectId, 'try', queryOf({ open: seen.try.id }))
        const Box = step.known === 'computer' ? ComputerBox : WorkbenchBox
        return (
          <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-last-computer={isRunning ? 'running' : 'over'}>
            <Box step={done} title={step.title || step.id}>
              {isRunning && <ShellLink href={watch} className={SECONDARY_BUTTON_CLASS} data-watch-computer="">{t('studio.computer.watch')}</ShellLink>}
              {isRunning && mayStop && <StopTry client={client} params={{ orgId, projectId, tryId: seen.try.id }} onDone={() => store?.now()} />}
            </Box>
            <p className="text-label-sm text-secondary">
              {t(isRunning ? 'studio.computer.since' : 'studio.classes.last.from', { time: formatDateTime(seen.try.startedAt) })}{' '}
              {!isRunning && <ShellLink href={watch} className={LINK}>{t('studio.reshape.openTry')}</ShellLink>}
            </p>
          </div>
        )
      },
    }
  }, [wanted, seen, store, slug, projectId, orgId, client, mayStop, t])
}

function StopTry({ client, params, onDone }: { client: StudioClient; params: { orgId: string; projectId: string; tryId: string }; onDone(): void }) {
  const { t } = useTranslation()
  const [is, setIs] = useState<'ready' | 'busy' | 'failed'>('ready')
  const stop = async () => {
    setIs('busy')
    const isDone = await client.call('studio.tries.stop', { params }).then(() => true, () => false)
    setIs(isDone ? 'ready' : 'failed')
    onDone()
  }
  return (
    <>
      <SecondaryButton type="button" onClick={() => void stop()} disabled={is === 'busy'} data-stop-computer=""><Square aria-hidden="true" className="me-1.5 inline size-3.5" />{t('studio.computer.stop')}</SecondaryButton>
      <span role="alert" className="text-label-sm text-destructive empty:hidden">{is === 'failed' && t('studio.computer.notStopped')}</span>
    </>
  )
}
