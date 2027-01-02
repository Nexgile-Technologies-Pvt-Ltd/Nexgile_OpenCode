/**
 * The part of the page about Git that is about the branches: the head of the page with its buttons, the list and the dialogs (BLD-8), and what goes from one branch to
 * another one: the panel beside the list, the way of the organisation and what came before (BLD-9).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import type { SpecsRepositoryProvider, StudioGit, StudioGitMake, StudioProject } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { hostNameKey } from '../../shell/git-host-name'
import { LoadingRows } from '../../shell/LoadingState'
import { useShellSearch, useWayFromHere } from '../../shell/router'
import { stepTitles } from '../changes/comparison'
import { LINK, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD } from '../layout'
import { focusLater } from '../meanwhile'
import type { Around } from '../promotions/decide'
import { History } from '../promotions/History'
import { Panel } from '../promotions/Panel'
import { Way } from '../promotions/Way'
import { bringPath } from '../promotions/words'
import { useKept, useKeptFresh } from '../tests/use-kept'
import { Branches, NewBranchButton } from './Branches'
import { BranchDialog, type BranchAction } from './dialogs'
import { MakeRepository } from './MakeRepository'
import { goAndSay, takeSaid } from './said'

/** How long the list waits before it asks again whether somebody changed another branch. */
const LOOK_MS = 15_000

export interface BranchesPartProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  project: StudioProject
  /** Null before the first answer about the repository. */
  git: StudioGit | null
  /** The package of this branch, for the names of its places and its picture. */
  model: PackageModel
  files: PackageFiles
  /** May connect the project with a repository: `studio.git.manage`. */
  mayManage: boolean
  /** Makes a repository, and connects the project with it. */
  onMake(body: StudioGitMake): Promise<void>
  /** Reads the project again: how many branches it has stands in its bar. */
  onReload(): Promise<void>
  /** The connection with a repository, beside the list. */
  children: ReactNode
}

export default function BranchesPart({ client, orgId, orgSlug, project, git, model, files, mayManage, onMake, onReload, children }: BranchesPartProps) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const { id: projectId, version } = project
  const connection = git?.connection ?? null
  const params = useMemo(() => ({ orgId, projectId }), [orgId, projectId])
  // `version` and what is wrong over there: with another one the list says something else about this branch
  const wrong = connection?.problem?.code
  const read = useCallback((signal: AbortSignal) => client.call('studio.branches.list', { params }, { signal }), [client, params, version, wrong]) // eslint-disable-line react-hooks/exhaustive-deps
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
  const search = useShellSearch()
  const query = useMemo(() => new URLSearchParams(search), [search])
  const around = useMemo<Around>(() => ({ t, model, titles: stepTitles(model) }), [t, model])
  const open = query.get('bring')
  const isBringing = open !== null || query.has('into')
  const [below, setBelow] = useState<HTMLElement | null>(null)
  // every version of every branch, and every press: what is read about them is another thing then
  const [presses, setPresses] = useState(0)
  const news = `${presses} ${list?.branches.map((branch) => `${branch.id} ${branch.version}`).join(' ') ?? ''}`
  const isMany = (list?.branches.length ?? 1) > 1
  const { value: came } = useKeptFresh(useMemo(() => (isMany ? (signal: AbortSignal) => client.call('studio.promotions.list', { params, query: { state: 'done', limit: 1 } }, { signal }) : null), [client, params, isMany, news])) // eslint-disable-line react-hooks/exhaustive-deps
  const last = came?.promotions[0]
  const brought = (words: string, promotion: string | null) => {
    done(words)
    setPresses((count) => count + 1)
    leadOn(bringPath(orgSlug, projectId, { bring: promotion }), { replace: true })
  }
  const { repository } = connection ?? {}
  const host = t(hostNameKey(repository?.provider as SpecsRepositoryProvider | undefined))
  // the main one says where all are, and a project has one repository
  const mayMake = mayManage && git !== null && connection === null && project.branch?.isMain !== false
  const [isMaking, setMaking] = useState(false)
  const makeButton = useRef<HTMLButtonElement>(null)
  const fullId = useId()
  const isFull = list !== null && list !== undefined && list.branches.length >= list.limit
  const title = useRef<HTMLSpanElement>(null)
  const make = async (body: StudioGitMake) => {
    const focus = focusLater()
    await onMake(body)
    setMaking(false)
    done(t('studio.repository.done', { repository: `${body.owner}/${body.name}` }))
    focus(title.current)
  }
  return (
    <div className="flex min-w-0 flex-col gap-4" data-branches-part="" data-ready={list ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span ref={title} role="heading" aria-level={2} tabIndex={-1} className="text-title font-semibold outline-none">{t('studio.branches.title')}</span>
          {repository && (repository.url && !repository.removed ? <a href={repository.url} target="_blank" rel="noreferrer" className={`${LINK} wrap-anywhere`} data-branches-repository="">{repository.fullName}</a> : <span className="text-label-sm text-secondary wrap-anywhere">{repository.fullName}</span>)}
        </p>
        <div className="flex flex-wrap gap-2">
          {mayMake && <SecondaryButton ref={makeButton} onClick={() => setMaking(!isMaking)} aria-expanded={isMaking} data-open-make-repository="">{t('studio.repository.title')}</SecondaryButton>}
          {list?.may.change && <NewBranchButton onAction={setAction} why={isFull ? fullId : undefined} />}
        </div>
      </div>
      {isFull && list.may.change && <p id={fullId} className="text-label-sm text-secondary" data-branches-full="">{t('studio.branches.errors.limit', { max: formatNumber(list.limit) })}</p>}
      <SaidHere isResult>{said !== '' && <p className="rounded-md bg-fill-selected px-3 py-2 text-label-sm" data-branches-said="">{said}</p>}</SaidHere>
      <div className="grid min-w-0 items-start gap-4 min-[70rem]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          {error !== null && <Problem error={error} onRetry={again} reading={reading} />}
          {list ? <Branches client={client} params={params} orgSlug={orgSlug} list={list} onAction={(next) => { setSaid(''); setAction(next) }} onDone={done}>
            {mayMake && isMaking && <MakeRepository client={client} orgId={orgId} orgSlug={orgSlug} project={project} onMake={make} onClose={() => { setMaking(false); makeButton.current?.focus() }} />}
          </Branches> : error === null && <div className={CARD}><LoadingRows label={t('studio.branches.reading')} /></div>}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {isBringing && list && here && <Panel model={model} below={below} client={client} params={params} orgSlug={orgSlug} list={list} here={here} query={query} files={files} host={host} onDone={brought} />}
          {children}
        </div>
      </div>
      <div ref={setBelow} className="min-w-0 empty:hidden" data-bring-below="" />
      {list && <Way client={client} params={params} orgSlug={orgSlug} around={around} news={news} last={last && list.may.change ? { id: last.id, target: last.target.name } : null} onChanged={() => { again(); void onReload() }} />}
      {list && (isMany || (came?.total ?? 0) > 0) && <History client={client} params={params} orgSlug={orgSlug} host={host} open={open} news={news} />}
      {action && list && here && (
        <BranchDialog
          client={client} params={params} action={action} list={list} here={here} isInGit={connection !== null} onClose={() => setAction(null)}
          onDone={(words, branch) => {
            // whoever makes one wants to work on it, and the one that is gone has no page any more
            const next = action.do === 'make' || action.do === 'takeIn' ? branch?.id : action.do === 'delete' && action.id === projectId ? list.branches[0]!.id : undefined
            if (!next) return done(words)
            setAction(null)
            goAndSay(orgSlug, next, words)
          }}
        />
      )}
    </div>
  )
}
