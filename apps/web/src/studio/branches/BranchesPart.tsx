/** The part of the page about Git that is about the branches (BLD-8): the head of the page with its buttons, the list, and the dialogs. */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioGitConnection, StudioProject } from '@nexgile/platform-client'
import { LoadingRows } from '../../shell/LoadingState'
import { navigateShell } from '../../shell/router'
import { LINK, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD } from '../layout'
import { studioProjectPath } from '../paths'
import { useKept } from '../tests/use-kept'
import { Branches, NewBranchButton } from './Branches'
import { BranchDialog, type BranchAction } from './dialogs'

/** How long the list waits before it asks again whether somebody changed another branch. */
const LOOK_MS = 15_000

/** What was done, for the page that comes after it: a branch that somebody made, or the main one after a branch went. It is said there once. */
let saidFor: { id: string; words: string } | null = null
function takeSaid(id: string): string {
  const words = saidFor?.id === id ? saidFor.words : ''
  saidFor = null
  return words
}

export interface BranchesPartProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  project: StudioProject
  connection: StudioGitConnection | null
  /** Reads the project again: how many branches it has stands in its bar. */
  onReload(): Promise<void>
  /** The connection with a repository, beside the list. */
  children: ReactNode
}

export default function BranchesPart({ client, orgId, orgSlug, project: { id: projectId, version }, connection, onReload, children }: BranchesPartProps) {
  const { t } = useTranslation()
  const params = useMemo(() => ({ orgId, projectId }), [orgId, projectId])
  // `version`: with a newer one the list says something else about this branch
  const read = useCallback((signal: AbortSignal) => client.call('studio.branches.list', { params }, { signal }), [client, params, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const { value: list, error, again, reading } = useKept(read)
  useEffect(() => {
    if (reading) return
    const timer = setTimeout(() => {
      if (document.visibilityState === 'visible') again()
    }, LOOK_MS)
    return () => clearTimeout(timer)
  }, [reading, again, list])
  const [action, setAction] = useState<BranchAction | null>(null)
  const [said, setSaid] = useState('')
  useEffect(() => {
    const words = takeSaid(projectId)
    if (words !== '') setSaid(words)
  }, [projectId])
  const done = (words: string) => {
    setSaid(words)
    setAction(null)
    again()
    void onReload()
  }
  const here = list?.branches.find(({ id }) => id === projectId)
  const { repository } = connection ?? {}
  return (
    <div className="flex min-w-0 flex-col gap-4" data-branches-part="" data-ready={list ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span role="heading" aria-level={2} tabIndex={-1} className="text-title font-semibold outline-none">{t('studio.branches.title')}</span>
          {repository && (repository.url && !repository.removed ? <a href={repository.url} target="_blank" rel="noreferrer" className={`${LINK} wrap-anywhere`} data-branches-repository="">{repository.fullName}</a> : <span className="text-label-sm text-secondary wrap-anywhere">{repository.fullName}</span>)}
        </p>
        {list?.may.change && <NewBranchButton onAction={setAction} isFull={list.branches.length >= list.limit} limit={list.limit} />}
      </div>
      <SaidHere>{said !== '' && <p className="rounded-md bg-fill-selected px-3 py-2 text-label-sm" data-branches-said="">{said}</p>}</SaidHere>
      <div className="grid min-w-0 items-start gap-4 min-[70rem]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          {error !== null && <Problem error={error} onRetry={again} reading={reading} />}
          {list ? <Branches client={client} params={params} orgSlug={orgSlug} list={list} onAction={(next) => { setSaid(''); setAction(next) }} onDone={done} /> : error === null && <div className={CARD}><LoadingRows label={t('studio.branches.reading')} /></div>}
        </div>
        {children}
      </div>
      {action && list && here && (
        <BranchDialog
          client={client} params={params} action={action} list={list} here={here} isInGit={connection !== null} onClose={() => setAction(null)}
          onDone={(words, branch) => {
            done(words)
            // whoever makes one wants to work on it, and the one that is gone has no page any more
            const next = action.do === 'make' ? branch?.id : action.do === 'delete' && action.id === projectId ? list.branches[0]!.id : undefined
            if (!next) return
            saidFor = { id: next, words }
            navigateShell(studioProjectPath(orgSlug, next, 'git'))
          }}
        />
      )}
    </div>
  )
}
