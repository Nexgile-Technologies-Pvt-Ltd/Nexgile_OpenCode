/**
 * A project and its folder in the customer's own repository (STU-11, docs/agents/git.md): connecting it, how far the two are, and the
 * decision where a program cannot decide. The page looks again by itself, and has a version that somebody pushed as soon as it is there.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioGitConnect, StudioGitDecide } from '@nexgile/platform-client'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { LoadingRows } from '../../shell/LoadingState'
import { useReadAgain } from '../changes/use-read'
import { CARD } from '../layout'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { mayInProject } from '../access/access-words'
import { Findings } from '../canvas/Findings'
import { Problem, SCROLLS } from '../changes/parts'
import type { ProjectViewProps } from '../project/views'
import { useGap } from '../gaps'
import { usePress } from '../meanwhile'
import { studioProblem } from '../studio-errors'
import { goAndSay } from '../branches/said'
import { BranchConnect } from './BranchConnect'
import { ConnectForm } from './ConnectForm'
import { Connected } from './Connected'
import { OutOfStep } from './Decision'
import { GitStore, lookAgainMs, newestOf } from './git-store'

const BranchesPart = lazyPart(() => import('../branches/BranchesPart'))

export default function GitView({ project, version, read, files, findings, mayEdit, onReload }: ProjectViewProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const store = useMemo(() => new GitStore(platform, org.orgId, project.id), [org.orgId, project.id])
  const { git, error } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const again = useReadAgain(useCallback(() => void store.read(), [store]), error)
  const [isChanging, setChanging] = useState(false)
  const press = usePress()
  const [isDisconnecting, setDisconnecting] = useState(false)
  const connection = git?.connection ?? null
  const hasBranches = useGap('lib', org.orgId)
  const mayManage = mayInProject(org, project, 'studio.git.manage')
  // the main one says where all are
  const branch = project.branch?.isMain === false ? project.branch : null

  useEffect(() => {
    void store.read()
    const again = () => {
      if (document.visibilityState === 'visible') void store.read()
    }
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [store])
  // After each answer, as long as somebody sees the page
  const wait = lookAgainMs(connection)
  useEffect(() => {
    if (wait === null) return
    const timer = setTimeout(() => {
      if (document.visibilityState === 'visible') void store.read()
    }, wait)
    return () => clearTimeout(timer)
  }, [store, git, error, wait])

  // Once after each answer, so that a version that could not be read is asked for again
  const reload = useRef(onReload)
  reload.current = onReload
  useEffect(() => {
    if (newestOf(git?.connection ?? null) > version) void reload.current()
  }, [git, version])

  const change = async (body: StudioGitConnect) => {
    await store.connect(body)
    setChanging(false)
  }
  const decide = async (body: StudioGitDecide) => {
    const isGone = connection?.problem?.code === 'branch_gone' && body.take === 'git'
    await store.decide(body)
    // this branch went with the one over there, and has no page any more
    if (isGone && branch) goAndSay(org.slug, branch.main, t('studio.branches.done.deleted', { name: branch.name }))
  }

  const card = (
    <div className={CARD}>
      <h2 tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('studio.git.title')}</h2>
      {error !== null && <Problem error={error} onRetry={again} />}
      {!git && error === null && <LoadingRows label={t('studio.git.reading')} />}
      {git && !connection && (
        <>
          <p className="text-label">{t('studio.git.intro')}</p>
          {branch
            ? <BranchConnect client={platform} orgId={org.orgId} orgSlug={org.slug} branch={branch} connection={null} mayManage={mayManage} onConnect={store.connect} />
            : mayManage
              ? <ConnectForm client={platform} orgId={org.orgId} orgSlug={org.slug} project={project} connection={null} onConnect={store.connect} />
              : <p className="text-label" data-git-not-connected="">{t('studio.git.notConnected')}</p>}
        </>
      )}
      {connection?.problem && <OutOfStep problem={connection.problem} connection={connection} orgSlug={org.slug} projectId={project.id} isMain={branch === null} mayEdit={mayEdit} onDecide={decide} />}
      {connection && findings.length > 0 && <div className="overflow-hidden rounded-lg border border-border" data-git-findings=""><Findings findings={findings} /></div>}
      {connection && isChanging && (branch
        ? <BranchConnect client={platform} orgId={org.orgId} orgSlug={org.slug} branch={branch} connection={connection} mayManage={mayManage} onConnect={change} onCancel={() => setChanging(false)} />
        : <ConnectForm client={platform} orgId={org.orgId} orgSlug={org.slug} project={project} connection={connection} onConnect={change} onCancel={() => setChanging(false)} />)}
      {connection && !isChanging && <Connected connection={connection} orgSlug={org.slug} mayEdit={mayEdit} mayManage={mayManage} onLook={store.look} onChange={() => setChanging(true)} onDisconnect={() => setDisconnecting(true)} />}
    </div>
  )
  return (
    <div className={SCROLLS} data-keeps-place="page" data-git-view="" data-ready={git ? '' : undefined}>
      {hasBranches ? <Suspense fallback={card}><BranchesPart key={project.id} client={platform} orgId={org.orgId} orgSlug={org.slug} project={project} git={git} model={read.package.model} files={files} mayManage={mayManage} onMake={store.make} onReload={onReload}>{card}</BranchesPart></Suspense> : card}
      {connection && isDisconnecting && (
        <ConfirmDialog
          name="disconnect-git"
          danger
          title={t('studio.git.disconnect.title', { repository: connection.repository.fullName })}
          description={<p>{t(branch ? 'studio.git.disconnect.textBranch' : 'studio.git.disconnect.text')}{project.branch && !branch && ` ${t('studio.git.disconnect.others')}`}</p>}
          confirmLabel={t('studio.git.where.disconnect')}
          busyLabel={t('studio.git.disconnect.busy')}
          describe={studioProblem}
          onClose={() => setDisconnecting(false)}
          onConfirm={async () => {
            await press().watch(store.disconnect())
            setDisconnecting(false)
          }}
        />
      )}
    </div>
  )
}
