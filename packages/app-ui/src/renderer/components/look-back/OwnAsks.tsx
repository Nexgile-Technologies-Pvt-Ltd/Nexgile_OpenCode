/** Beside the box of a first message: the better ways to ask that this person took over from look backs (WIS-6). Nobody else sees them. */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Footprints, X } from 'lucide-react'
import { toast } from 'sonner'
import type { LookBackState } from '@nexgile/shared/look-back/types'
import { TextWithCode } from '@/components/projects/threads/TextWithCode'
import { useFeatureOn } from '@/host'
import { useKeptRead } from '@/hooks/useKeptRead'
import { ipcErrorMessage } from '@/lib/ipc-error'
import { cn } from '@/lib/utils'
import { proposalWords } from './look-back-words'

/** The last ones: more would be read by nobody. */
const SHOWN = 2

export function OwnAsks({ workspaceId, isWanted, className }: { workspaceId: string | null | undefined; /** The box takes a first message now. */ isWanted: boolean; className?: string }) {
  const isOn = useFeatureOn('cloud.look_back')
  return isOn && isWanted && workspaceId ? <Lines workspaceId={workspaceId} className={className} /> : null
}

function Lines({ workspaceId, className }: { workspaceId: string; className?: string }) {
  const { t } = useTranslation()
  const [asks, setAsks] = useState<LookBackState['asks']>([])
  const read = useCallback(async (id: string, isCurrent: () => boolean) => {
    const state = await window.electronAPI.getLookBackState(id)
    if (isCurrent()) setAsks(state?.asks ?? [])
  }, [])
  // A line that helps is never worth an error
  const refresh = useKeptRead(workspaceId, read, useCallback(() => setAsks([]), []))
  useEffect(() => window.electronAPI.onLookBackChanged(id => { if (id === workspaceId) void refresh() }), [workspaceId, refresh])
  const remove = async (id: string) => {
    try {
      await window.electronAPI.undoLookBack(workspaceId, 'ask', id)
    } catch (problem) {
      toast.error(t('lookBack.notDone'), { description: ipcErrorMessage(problem) })
    }
    await refresh()
  }
  if (asks.length === 0) return null
  return (
    <ul aria-label={t('lookBack.asks.title')} className={cn('space-y-0.5 pb-1.5 text-label-sm text-secondary', className)} data-testid="look-back-asks">
      {asks.slice(-SHOWN).reverse().map(ask => (
        <li key={ask.id} className="flex items-start gap-1.5">
          <Footprints className="mt-0.5 size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
          <span dir="auto" className="min-w-0 wrap-anywhere"><TextWithCode text={proposalWords(ask, t)} /></span>
          <button type="button" aria-label={t('lookBack.asks.remove')} title={t('lookBack.asks.remove')} onClick={() => void remove(ask.id)} className="-my-0.5 flex size-6 shrink-0 items-center justify-center rounded-sm text-tertiary hover:bg-fill-hover hover:text-foreground"><X className="size-3.5" aria-hidden="true" /></button>
        </li>
      ))}
    </ul>
  )
}
