/**
 * A project and its folder in the customer's own repository (STU-11, docs/agents/git.md): connecting it, how far the two are, and the
 * decision where a program cannot decide. The page looks again by itself, and has a version that somebody pushed as soon as it is there.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { LoadingRows } from '../../shell/LoadingState'
import { CARD } from '../layout'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { mayInProject } from '../access/access-words'
import { Findings } from '../canvas/Findings'
import { Problem, SCROLLS } from '../changes/parts'
import type { ProjectViewProps } from '../project/views'
import { usePress } from '../meanwhile'
import { studioProblem } from '../studio-errors'
import { ConnectForm } from './ConnectForm'
import { Connected } from './Connected'
import { OutOfStep } from './Decision'
import { GitStore, lookAgainMs, newestOf } from './git-store'

export default function GitView({ project, version, findings, mayEdit, onReload }: ProjectViewProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const store = useMemo(() => new GitStore(platform, org.orgId, project.id), [org.orgId, project.id])
  const { git, error } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [isChanging, setChanging] = useState(false)
  const press = usePress()
  const [isDisconnecting, setDisconnecting] = useState(false)
  const connection = git?.connection ?? null
  const mayManage = mayInProject(org, project, 'studio.git.manage')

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

  return (
    <div className={SCROLLS} data-keeps-place="page" data-git-view="" data-ready={git ? '' : undefined}>
      <div className={CARD}>
        <h2 tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('studio.git.title')}</h2>
        {error !== null && <Problem error={error} onRetry={() => void store.read()} />}
        {!git && error === null && <LoadingRows label={t('studio.git.reading')} />}
        {git && !connection && (
          <>
            <p className="text-label">{t('studio.git.intro')}</p>
            {mayManage
              ? <ConnectForm client={platform} orgId={org.orgId} orgSlug={org.slug} project={project} connection={null} onConnect={store.connect} />
              : <p className="text-label" data-git-not-connected="">{t('studio.git.notConnected')}</p>}
          </>
        )}
        {connection?.problem && <OutOfStep problem={connection.problem} connection={connection} orgSlug={org.slug} projectId={project.id} mayEdit={mayEdit} onDecide={store.decide} />}
        {connection && findings.length > 0 && <div className="overflow-hidden rounded-lg border border-border" data-git-findings=""><Findings findings={findings} /></div>}
        {connection && isChanging && (
          <ConnectForm
            client={platform}
            orgId={org.orgId}
            orgSlug={org.slug}
            project={project}
            connection={connection}
            onConnect={async (body) => {
              await store.connect(body)
              setChanging(false)
            }}
            onCancel={() => setChanging(false)}
          />
        )}
        {connection && !isChanging && <Connected connection={connection} orgSlug={org.slug} mayEdit={mayEdit} mayManage={mayManage} onLook={store.look} onChange={() => setChanging(true)} onDisconnect={() => setDisconnecting(true)} />}
      </div>
      {connection && isDisconnecting && (
        <ConfirmDialog
          name="disconnect-git"
          danger
          title={t('studio.git.disconnect.title', { repository: connection.repository.fullName })}
          description={<p>{t('studio.git.disconnect.text')}</p>}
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
