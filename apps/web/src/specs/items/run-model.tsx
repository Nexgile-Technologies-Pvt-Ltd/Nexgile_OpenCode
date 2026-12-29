/**
 * QAL-1: a run in the cloud needs an AI model. Without one the workspace was made, the repository confirmed and the item taken to In
 * progress, and only then the run said that a key is invalid. Here the dialog says so before the press, and who may connect a provider
 * does it right there.
 *
 * A workspace that is there may have a key of its own, which nobody can see from here: then it is a note, and the button works. A
 * workspace that is made for the run has none, so the button waits.
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { modelConnected, NoModelNote, useMissingModel, type MissingModel } from '../../cloud/agents/NoModelNote'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import AgentMissesAi from '../agent/AgentMissesAi'
import { mayConnect } from '../agent/missing-ai'

export interface RunModel {
  /** Null while there is a model, and until that is known. */
  missing: MissingModel | null
  isConnected: boolean
  onConnected(): void
}

export function useRunModel(orgId: string, isAsked: boolean): RunModel {
  const missing = useMissingModel(orgId, isAsked)
  const [isConnected, setConnected] = useState(false)
  const onConnected = useCallback(() => {
    modelConnected(orgId)
    setConnected(true)
  }, [orgId])
  return { missing, isConnected, onConnected }
}

/** The run would find no model: the workspace is made for it. */
export const mustConnectFirst = ({ missing, isConnected }: Pick<RunModel, 'missing' | 'isConnected'>, workspaceId: string | undefined): boolean => missing !== null && !isConnected && workspaceId === ''

export function RunNeedsModel({ model: { missing, isConnected, onConnected }, workspaceId }: { model: RunModel; workspaceId: string }) {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  if (!missing || !org) return null
  const ownKey = workspaceId === '' ? undefined : t('specs.cloudRun.dialog.ownKey')
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-run-model={isConnected ? 'connected' : 'missing'}>
      {mayConnect(org)
        ? <AgentMissesAi org={org} missing="none" onDone={onConnected} />
        : <NoModelNote orgSlug={org.slug} mayConnect={false} helper={missing.helper}>{ownKey}</NoModelNote>}
      {mayConnect(org) && !isConnected && ownKey && <p className="text-label-sm text-foreground/70">{ownKey}</p>}
    </div>
  )
}
