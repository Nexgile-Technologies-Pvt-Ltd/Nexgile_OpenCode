/**
 * The branch of the project that gets a ready skill (BLD-6, BLD-8). A project with one branch asks nothing. The one from which the person came stands there first, and otherwise the main one, or, when that
 * one is protected, the first that they may change. When they may change none of them, it says where they make one.
 */
import { useCallback, useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioBranch } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import ProtectedNote from '../../branches/ProtectedNote'
import { Problem, Reading } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { FIELD, LABEL } from '../../release/parts'
import { branchToStart } from './ready-words'

interface BranchFieldProps {
  client: StudioClient
  projectId: string
  /** The branch from which the person came. */
  from: string | null
  chosen: StudioBranch | null
  onChoose(branch: StudioBranch | null): void
  disabled: boolean
}

export function BranchField({ client, projectId, from, chosen, onChoose, disabled }: BranchFieldProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const { value, error, reading, again } = useRead(useCallback((signal: AbortSignal) => client.call('studio.branches.list', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId]))
  const start = useRef(from)
  useEffect(() => {
    if (value) onChoose(branchToStart(value.branches, start.current))
  }, [value, onChoose])
  if (error !== null) return <Problem error={error} reading={reading} onRetry={again} />
  if (!value) return <Reading text={t('studio.branches.reading')} />
  const { branches } = value
  if (!branches.some((branch) => branch.mayChange)) return <ProtectedNote name={branches.find((branch) => branch.isMain)?.name ?? ''} orgSlug={slug} projectId={projectId} isOnGit={false} />
  if (branches.length === 1) return null
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-branch`} className={LABEL}>{t('studio.improve.into.branch')}</label>
      <select id={`${id}-branch`} value={chosen?.id ?? ''} disabled={disabled} onChange={({ target }) => onChoose(branches.find((branch) => branch.id === target.value) ?? null)} className={`${FIELD} select-long-label h-10 truncate max-sm:h-11`} data-take-branch="">
        {branches.map((branch) => <option key={branch.id} value={branch.id} disabled={!branch.mayChange}>{t(branch.mayChange ? 'studio.improve.into.there' : 'studio.skills.ready.take.branchProtected', { name: branch.name, version: formatNumber(branch.version) })}</option>)}
      </select>
    </div>
  )
}
