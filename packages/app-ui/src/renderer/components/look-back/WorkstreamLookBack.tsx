/** The proposals of the chats and threads of a workstream together (WIS-6), the most frequent first, and whether every chat is looked back at when it ended. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { LookBackState, Place, WorkstreamLookBack as View } from '@nexgile/shared/look-back/types'
import { useMoreLines } from '@nexgile/ui/page-search'
import { Info_Alert } from '@/components/info'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useFeatureOn, useRoleAllows } from '@/host'
import { useKeptRead } from '@/hooks/useKeptRead'
import { useShowStep } from '@/hooks/useLookBackPane'
import { ipcErrorMessage } from '@/lib/ipc-error'
import { navigate, routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import { ProposalRows, TakenRows } from './Proposals'
import { isOlderWorkspace, useAnswers } from './use-look-back'

const ROWS_AT_A_TIME = 10
const CHATS_SHOWN = 3

export function WorkstreamLookBack({ workspaceId, projectId, onLeave }: { workspaceId: string; projectId: string; /** A chat is opened: what lies over it closes. */ onLeave?: () => void }) {
  const isOn = useFeatureOn('cloud.look_back')
  return isOn ? <Section key={`${workspaceId}:${projectId}`} workspaceId={workspaceId} projectId={projectId} onLeave={onLeave} /> : null
}

function Section({ workspaceId, projectId, onLeave }: { workspaceId: string; projectId: string; onLeave?: () => void }) {
  const { t } = useTranslation()
  const [seen, setSeen] = useState<{ view: View; state: LookBackState } | null | undefined>()
  const [error, setError] = useState<unknown>(null)
  const [most, setMost] = useMoreLines(ROWS_AT_A_TIME)
  const [isSetting, setIsSetting] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const show = useShowStep()
  const maySet = useRoleAllows(RPC_CHANNELS.lookBack.SET)
  const read = useCallback(async (id: string, isCurrent: () => boolean) => {
    const [view, state] = await Promise.all([window.electronAPI.getWorkstreamLookBack(id, projectId), window.electronAPI.getLookBackState(id)])
    if (!isCurrent()) return
    setSeen(view && state ? { view, state } : null)
    setError(null)
  }, [projectId])
  const onNothing = useCallback((problem: unknown) => (isOlderWorkspace(problem) ? setSeen(null) : setError(problem)), [])
  const refresh = useKeptRead(workspaceId, read, onNothing)
  useEffect(() => window.electronAPI.onLookBackChanged(id => { if (id === workspaceId) void refresh() }), [workspaceId, refresh])
  const answers = useAnswers(workspaceId, refresh)
  if (seen === null || (seen === undefined && error === null)) return null

  const openChat = (sessionId: string, at: Place) => {
    onLeave?.()
    show(sessionId, at)
    navigate(routes.view.allSessions(sessionId))
  }
  const set = async (isForAll: boolean) => {
    if (isSetting) return
    setIsSetting(true)
    try {
      await window.electronAPI.setLookBackForAll(workspaceId, isForAll)
    } catch (problem) {
      toast.error(t('lookBack.notDone'), { description: ipcErrorMessage(problem) })
    }
    await refresh()
    setIsSetting(false)
  }
  const { view, state } = seen ?? {}
  return (
    <section aria-label={t('lookBack.workstream.title')} className="space-y-3" data-testid="workstream-look-back">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 ref={heading} tabIndex={-1} className="text-label-sm font-semibold text-secondary outline-none">{t('lookBack.workstream.title')}</h3>
        {view && <span className="text-label-sm text-secondary" data-testid="look-back-chats">{t('lookBack.workstream.chats', { count: view.chats })}</span>}
      </div>
      {error !== null && (
        <Info_Alert variant="error" role="alert">
          <Info_Alert.Description>{t('lookBack.notRead', { reason: ipcErrorMessage(error) })}</Info_Alert.Description>
          <Button size="sm" variant="secondary" className="mt-2" onClick={() => void refresh()}>{t('common.retry')}</Button>
        </Info_Alert>
      )}
      {view && (
        <div className="rounded-lg bg-raised px-4 py-1 shadow-elev-1">
          {view.proposals.length === 0 ? <p role="status" className="py-3 text-label text-secondary">{t(view.chats === 0 ? 'lookBack.workstream.first' : 'lookBack.workstream.nothing')}</p> : (
            <ProposalRows
              proposals={view.proposals.slice(0, most)} isWorkstream sessionOf={({ from }) => from[0]!.sessionId} workspaceId={workspaceId} answers={answers}
              onAnswered={() => requestAnimationFrame(() => heading.current?.focus())}
              foot={({ times, from, names }) => (
                <>
                  <span className="font-medium" data-testid="look-back-times">{t('lookBack.workstream.times', { count: times })}</span>
                  {from.slice(0, CHATS_SHOWN).map(({ sessionId, at }) => <Button key={sessionId} variant="link" size="sm" className="h-auto min-h-6 max-w-56 p-0" onClick={() => openChat(sessionId, at)}><span className="truncate">{names[sessionId] || t('lookBack.workstream.aChat')}</span></Button>)}
                </>
              )}
            />
          )}
          {view.proposals.length > most && <div className="border-t border-separator py-2.5"><Button variant="secondary" size="md" onClick={() => setMost(before => before + ROWS_AT_A_TIME)}>{t('lookBack.workstream.more', { count: view.proposals.length - most })}</Button></div>}
          <TakenRows taken={view.taken} workspaceId={workspaceId} answers={answers} />
        </div>
      )}
      {state && (
        <label className={cn('flex min-h-11 items-start gap-3 rounded-lg bg-raised px-4 py-3 shadow-elev-1', maySet && 'cursor-pointer')} data-testid="look-back-for-all">
          <span className="min-w-0 flex-1">
            <span className="block text-label font-medium text-foreground">{t('lookBack.forAll')}</span>
            <span className="mt-0.5 block text-label-sm text-secondary">{t('lookBack.forAllText')}</span>
          </span>
          <Switch aria-label={t('lookBack.forAll')} checked={state.isForAll} disabled={!maySet || isSetting} onCheckedChange={isForAll => void set(isForAll)} />
        </label>
      )}
    </section>
  )
}
